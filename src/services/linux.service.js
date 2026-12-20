const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Writable } = require('stream');
const Docker = require('dockerode');
const logger = require('../utils/logger');
const { getLab: getLinuxLab } = require('../labs/linux-labs');
const { getLab: getDockerLab } = require('../labs/docker-labs');
const { getLab: getGithubLab } = require('../labs/github-labs');
const { getLab: getBashLab } = require('../labs/bash-labs');

const getLab = (slug) => getLinuxLab(slug) || getDockerLab(slug) || getGithubLab(slug) || getBashLab(slug);

// Interactive Linux terminal for the tutorials and the dashboard Linux labs. One socket == one
// throwaway container, removed as soon as the socket disconnects.
//
// Client -> server: linux:start {cols,rows,lab?} | linux:input string | linux:resize {cols,rows}
//                   linux:check {userId?}   (lab sessions only)
// Server -> client: linux:ready | linux:output Buffer | linux:exit | linux:error {message}
//                   linux:check:result {lab, results: [{id, passed, message}], passedAll, proof}
//                                    | {error}
//
// With `lab`, the lab's setup script runs in the container before linux:ready. linux:check runs
// each task's check script in the same container. When every task passes and the client sent a
// userId, `proof` is {ts, sig}: sig = HMAC-SHA256(LINUX_LAB_SECRET, `${userId}|${lab}|${ts}`) in
// hex, which the frontend verifies before it saves the lab as solved.

const DOCKERFILE_DIR = path.resolve(__dirname, '..', '..', 'docker', 'linux');
// Tagged with a hash of the Dockerfile, so a server that already has an older image builds the
// new one instead of reusing it.
// The files the Dockerfile copies in are part of the hash too.
const IMAGE_FILES = ['Dockerfile', 'docker-sim.py', 'curl-wrapper.sh'];
const IMAGE = `compiler-linux:${IMAGE_FILES
  .reduce((h, f) => h.update(fs.readFileSync(path.join(DOCKERFILE_DIR, f))), crypto.createHash('sha256'))
  .digest('hex')
  .slice(0, 12)}`;
const LABEL = 'devora.linux-sandbox';
const MAX_SESSIONS = Number(process.env.LINUX_MAX_SESSIONS || 20);
const MAX_SESSIONS_PER_IP = Number(process.env.LINUX_MAX_SESSIONS_PER_IP || 3);
const IDLE_TIMEOUT_MS = Number(process.env.LINUX_IDLE_TIMEOUT_MS || 10 * 60 * 1000);
const MAX_LIFETIME_MS = Number(process.env.LINUX_MAX_LIFETIME_MS || 60 * 60 * 1000);
const LAB_SECRET = process.env.LINUX_LAB_SECRET || '';
// Optional hardening, set on the server:
//   LINUX_RUNTIME=runsc     run sandboxes under gVisor (recommended in production, since the
//                           student has root inside the container through sudo)
//   LINUX_DISK_LIMIT=512m   cap each container's writable layer (needs overlay2 on xfs with pquota)
const RUNTIME = process.env.LINUX_RUNTIME || '';
const DISK_LIMIT = process.env.LINUX_DISK_LIMIT || '';
const HOME = '/home/student';
const SETUP_TIMEOUT_S = 20;
const CHECK_TIMEOUT_S = 5;
const CHECK_COOLDOWN_MS = 1500;
const MAX_EXEC_OUTPUT = 4096;
// Prepended to every check script.
const CHECK_PRELUDE = `fail() { echo "$1"; exit 1; }\ncd ${HOME} || exit 1\n`;

const docker = new Docker(); // local socket, or DOCKER_HOST
const sessions = new Set();
const perIp = new Map();
let imageReady = null;

const ensureImage = () => {
  if (!imageReady) {
    imageReady = docker.getImage(IMAGE).inspect().catch(() => new Promise((resolve, reject) => {
      logger.info(`Building Docker image ${IMAGE}`);
      const build = spawn('docker', ['build', '-t', IMAGE, DOCKERFILE_DIR]);
      let stderr = '';
      build.stderr.on('data', (d) => { stderr += d.toString(); });
      build.on('error', reject);
      build.on('close', (code) => (code === 0
        ? resolve()
        : reject(new Error(`Failed to build ${IMAGE}: ${stderr.trim() || `exit code ${code}`}`))));
    })).catch((err) => { imageReady = null; throw err; });
  }
  return imageReady;
};

// Runs `script` with sh in the container, as the student (like a command they typed) or as root,
// and returns its exit code and the start of its stdout. Stderr is dropped.
const runScript = async (container, script, timeoutSec, user = 'student', maxOutput = MAX_EXEC_OUTPUT) => {
  const exec = await container.exec({
    Cmd: ['timeout', String(timeoutSec), 'sh', '-c', script],
    User: user,
    WorkingDir: HOME,
    Env: [`HOME=${HOME}`, 'LANG=C.UTF-8'],
    AttachStdout: true,
    AttachStderr: true,
    Tty: false,
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  let stdout = '';
  const out = new Writable({
    write(chunk, _enc, cb) {
      if (stdout.length < maxOutput) stdout += chunk.toString('utf8');
      cb();
    },
  });
  const err = new Writable({ write(_chunk, _enc, cb) { cb(); } });
  docker.modem.demuxStream(stream, out, err);
  await new Promise((resolve) => {
    // `timeout` normally ends it; this only guards against a stuck stream.
    const timer = setTimeout(() => { stream.destroy(); resolve(); }, (timeoutSec + 5) * 1000);
    const done = () => { clearTimeout(timer); resolve(); };
    stream.on('end', done);
    stream.on('close', done);
    stream.on('error', done);
  });
  const info = await exec.inspect();
  return { exitCode: typeof info.ExitCode === 'number' ? info.ExitCode : null, stdout };
};

const firstLine = (text) => (text.split(/\r?\n/).find((l) => l.trim()) || '').trim().slice(0, 300);

// Root abilities the container keeps, just enough for sudo and everyday admin commands (users and
// groups, chown and chmod on any file, kill any process, a web server on port 80). Everything else
// stays dropped, including mounts, raw network access, loading kernel modules and ptrace.
const CAPS = [
  'CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'FSETID', 'SETUID', 'SETGID', 'KILL', 'AUDIT_WRITE', 'NET_BIND_SERVICE',
];

// A new, not yet started sandbox container: no network, few capabilities, small limits.
// sudo is setuid, so the container cannot use no-new-privileges, and the image is writable so
// students can change /etc. The home directory and /tmp stay on size-limited tmpfs.
const createSandbox = () => docker.createContainer({
  Image: IMAGE,
  Labels: { [LABEL]: '1' },
  Hostname: 'devora',
  Tty: true,
  OpenStdin: true,
  NetworkDisabled: true,
  HostConfig: {
    AutoRemove: true,
    // A small init as PID 1 reaps killed processes, so they do not linger as zombies.
    Init: true,
    NetworkMode: 'none',
    Memory: 256 * 1024 * 1024,
    MemorySwap: 256 * 1024 * 1024,
    NanoCpus: 500_000_000,
    PidsLimit: 128,
    CapDrop: ['ALL'],
    CapAdd: CAPS,
    ReadonlyRootfs: false,
    Tmpfs: {
      [HOME]: 'rw,exec,nosuid,size=64m,uid=1000,gid=1000',
      '/tmp': 'rw,exec,nosuid,size=32m',
    },
    Ulimits: [{ Name: 'nofile', Soft: 256, Hard: 256 }],
    ...(RUNTIME ? { Runtime: RUNTIME } : {}),
    ...(DISK_LIMIT ? { StorageOpt: { size: DISK_LIMIT } } : {}),
  },
});

// Runs a lab's setup scripts in a started container: rootSetup as root, then setup as the
// student. Throws if either fails.
const runSetup = async (container, lab, slug) => {
  if (lab.rootSetup?.trim()) {
    const r = await runScript(container, `cd ${HOME} || exit 1\n${lab.rootSetup}`, SETUP_TIMEOUT_S, 'root');
    if (r.exitCode !== 0) throw new Error(`root setup for lab ${slug} exited with ${r.exitCode}`);
  }
  if (lab.setup?.trim()) {
    const r = await runScript(container, `cd ${HOME} || exit 1\n${lab.setup}`, SETUP_TIMEOUT_S);
    if (r.exitCode !== 0) throw new Error(`setup for lab ${slug} exited with ${r.exitCode}`);
  }
};

// Runs every task's check in the container, in order: [{id, passed, message}].
const checkLab = async (container, lab) => {
  const results = [];
  for (const task of lab.tasks) {
    // eslint-disable-next-line no-await-in-loop
    const r = await runScript(container, CHECK_PRELUDE + task.check, CHECK_TIMEOUT_S);
    const passed = r.exitCode === 0;
    let message = '';
    if (!passed) {
      message = r.exitCode === 124 || r.exitCode === 143 || r.exitCode === null
        ? 'The check took too long. Make sure your files and scripts finish quickly.'
        : firstLine(r.stdout) || 'Not done yet.';
    }
    results.push({ id: task.id, passed, message });
  }
  return results;
};

const sign = (userId, lab, ts) => crypto
  .createHmac('sha256', LAB_SECRET)
  .update(`${userId}|${lab}|${ts}`)
  .digest('hex');

const clientIp = (socket) => (
  socket.handshake.headers['x-forwarded-for']?.split(',')[0] || socket.handshake.address || '?'
).trim();

// ─── Editor files (GitHub labs) ──────────────────────────────────────────────────────────────────
// The GitHub labs show a code editor above the terminal. It reads and writes the same files the
// terminal sees, inside the student's own container, through these helpers.
const MAX_FILE_BYTES = 64 * 1024;
const MAX_TREE_ENTRIES = 400;
const FS_TIMEOUT_S = 5;

// A path inside the home directory: no leading slash, no "..", no .git, plain characters only.
const safeRelPath = (p) => {
  if (typeof p !== 'string' || !p || p.length > 200) return null;
  if (!/^[A-Za-z0-9._\-][A-Za-z0-9._\- /]*$/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part === '.git')) return null;
  return parts.join('/');
};
const shq = (v) => `'${v.replace(/'/g, `'\\''`)}'`;

// One line per entry: type|mtime|size|path, without .git and node_modules.
const FS_LIST_SCRIPT = `cd ${HOME} && find . -mindepth 1 \\( -name .git -o -name node_modules \\) -prune -o \\( -type f -o -type d \\) -exec stat -c '%F|%Y|%s|%n' {} + 2>/dev/null | head -n ${MAX_TREE_ENTRIES}`;

const parseTree = (stdout) => stdout.split('\n').filter(Boolean).map((line) => {
  const [kind, mtime, size, ...rest] = line.split('|');
  const path = rest.join('|').replace(/^\.\//, '');
  return { path, dir: kind.startsWith('directory'), mtime: Number(mtime) || 0, size: Number(size) || 0 };
}).filter((e) => e.path && !/^\.(cache|ash_history|docker-sim|viminfo)(\/|$)/.test(e.path));

const register = (socket) => {
  let started = false;
  let closed = false;
  let container = null;
  let stream = null;
  let idleTimer = null;
  let lifeTimer = null;
  let labSlug = null;
  let lab = null;
  let checking = false;
  let panelTimer = null;
  let panelBusy = false;
  let panelLast = '';
  let lastCheck = 0;
  const ip = clientIp(socket);

  const cleanup = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(idleTimer);
    clearTimeout(lifeTimer);
    clearTimeout(panelTimer);
    if (started) {
      sessions.delete(socket.id);
      const left = (perIp.get(ip) || 1) - 1;
      if (left <= 0) perIp.delete(ip); else perIp.set(ip, left);
    }
    if (container) await container.remove({ force: true }).catch(() => {});
  };

  const end = () => {
    socket.emit('linux:exit');
    cleanup();
  };

  const touch = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(end, IDLE_TIMEOUT_MS);
  };

  // Docker labs: send the simulated Docker state to the page's panel, only when it changed.
  const isDockerLab = () => Boolean(lab && getDockerLab(labSlug));
  // Git and Bash labs show a file editor above the terminal, so they share the file tree and file access.
  const isGithubLab = () => Boolean(lab && (getGithubLab(labSlug) || getBashLab(labSlug)));
  const sendTree = async () => {
    const { exitCode, stdout } = await runScript(container, FS_LIST_SCRIPT, FS_TIMEOUT_S, 'student', 65536);
    if (closed || exitCode !== 0) return;
    const json = JSON.stringify(parseTree(stdout));
    if (json === panelLast) return;
    panelLast = json;
    socket.emit('fs:tree', JSON.parse(json));
  };
  const sendPanel = async () => {
    if (!(isDockerLab() || isGithubLab()) || !container || closed || panelBusy) return;
    panelBusy = true;
    try {
      if (isGithubLab()) { await sendTree(); return; }
      const { exitCode, stdout } = await runScript(container, 'docker __panel', 5, 'student', 32768);
      if (closed || exitCode !== 0) return;
      const json = stdout.trim();
      if (!json || json === panelLast) return;
      JSON.parse(json);
      panelLast = json;
      socket.emit('docker:state', JSON.parse(json));
    } catch {
      // The panel is a bonus: never disturb the terminal.
    } finally {
      panelBusy = false;
    }
  };
  const schedulePanel = (delay = 500) => {
    if (!isDockerLab() && !isGithubLab()) return;
    clearTimeout(panelTimer);
    panelTimer = setTimeout(async () => {
      await sendPanel();
      // Slow commands (pulls, builds) finish after the first look: check once more.
      panelTimer = setTimeout(sendPanel, 2500);
    }, delay);
  };

  socket.on('linux:start', async (size) => {
    if (started) return;
    if (size?.lab !== undefined && size?.lab !== null) {
      lab = getLab(size.lab);
      if (!lab) {
        socket.emit('linux:error', { message: 'This lab does not exist.' });
        return;
      }
      labSlug = size.lab;
    }
    if (sessions.size >= MAX_SESSIONS || (perIp.get(ip) || 0) >= MAX_SESSIONS_PER_IP) {
      socket.emit('linux:error', { message: 'The Linux servers are busy. Please try again in a minute.' });
      return;
    }
    started = true;
    sessions.add(socket.id);
    perIp.set(ip, (perIp.get(ip) || 0) + 1);

    try {
      await ensureImage();
      if (closed) return;

      container = await createSandbox();
      if (closed) return cleanup();

      await container.start();
      if (closed) return;

      if (lab) {
        await runSetup(container, lab, labSlug);
        if (closed) return;
      }

      stream = await container.attach({ stream: true, stdin: true, stdout: true, stderr: true, hijack: true });
      if (closed) return;

      stream.on('data', (chunk) => socket.emit('linux:output', chunk));
      stream.on('end', end);

      const w = Math.min(Math.max(Number(size?.cols) | 0, 10), 500);
      const h = Math.min(Math.max(Number(size?.rows) | 0, 2), 200);
      container.resize({ w, h }).catch(() => {});

      touch();
      lifeTimer = setTimeout(end, MAX_LIFETIME_MS);
      socket.emit('linux:ready');
      schedulePanel(300);
    } catch (err) {
      logger.error(`Linux session failed to start: ${err.message}`);
      socket.emit('linux:error', { message: 'Could not start the Linux environment.' });
      cleanup();
    }
  });

  // Editor: read and write one file of the student's home directory (GitHub labs only).
  socket.on('fs:read', async (payload, cb) => {
    if (typeof cb !== 'function') return;
    const rel = safeRelPath(payload?.path);
    if (!isGithubLab() || !container || closed || !rel) { cb({ error: 'Cannot open this file.' }); return; }
    try {
      const { exitCode, stdout } = await runScript(container,
        `cd ${HOME} && [ -f ${shq(rel)} ] && [ "$(wc -c < ${shq(rel)})" -le ${MAX_FILE_BYTES} ] && base64 ${shq(rel)}`, FS_TIMEOUT_S, 'student', MAX_FILE_BYTES * 2);
      if (exitCode !== 0) { cb({ error: 'This file is too large or is not a text file.' }); return; }
      const text = Buffer.from(stdout.replace(/\s+/g, ''), 'base64').toString('utf8');
      cb({ content: text });
    } catch {
      cb({ error: 'Could not open this file.' });
    }
  });

  socket.on('fs:write', async (payload, cb) => {
    if (typeof cb !== 'function') return;
    const rel = safeRelPath(payload?.path);
    const content = payload?.content;
    if (!isGithubLab() || !container || closed || !rel || typeof content !== 'string') { cb({ error: 'Cannot save this file.' }); return; }
    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > MAX_FILE_BYTES) { cb({ error: 'This file is too large to save here.' }); return; }
    try {
      const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
      const { exitCode } = await runScript(container,
        `cd ${HOME} && ${dir ? `mkdir -p ${shq(dir)} && ` : ''}echo ${shq(bytes.toString('base64'))} | base64 -d > ${shq(rel)}`, FS_TIMEOUT_S);
      if (exitCode !== 0) { cb({ error: 'Could not save this file.' }); return; }
      touch();
      schedulePanel(200);
      cb({ ok: true });
    } catch {
      cb({ error: 'Could not save this file.' });
    }
  });

  socket.on('linux:input', (data) => {
    if (!stream || typeof data !== 'string' || data.length > 16384) return;
    touch();
    stream.write(data);
    if (/[\r\n]/.test(data)) schedulePanel();
  });

  socket.on('linux:check', async (payload) => {
    if (!lab || !container || !stream || closed) {
      socket.emit('linux:check:result', { error: 'Your lab terminal is not ready yet.' });
      return;
    }
    if (checking) return;
    if (Date.now() - lastCheck < CHECK_COOLDOWN_MS) {
      socket.emit('linux:check:result', { error: 'Please wait a moment before checking again.' });
      return;
    }
    checking = true;
    lastCheck = Date.now();
    touch();

    try {
      const results = await checkLab(container, lab);
      if (closed) return;

      const passedAll = results.every((r) => r.passed);
      const userId = typeof payload?.userId === 'string' && payload.userId.length > 0 && payload.userId.length <= 200
        ? payload.userId
        : null;
      let proof = null;
      if (passedAll && userId && LAB_SECRET) {
        const ts = Date.now();
        proof = { ts, sig: sign(userId, labSlug, ts) };
      }
      socket.emit('linux:check:result', { lab: labSlug, results, passedAll, proof });
    } catch (err) {
      logger.error(`Linux lab check failed (${labSlug}): ${err.message}`);
      if (!closed) socket.emit('linux:check:result', { error: 'Could not check your work. Please try again.' });
    } finally {
      checking = false;
    }
  });

  socket.on('linux:resize', (size) => {
    if (!container) return;
    const w = Math.min(Math.max(Number(size?.cols) | 0, 10), 500);
    const h = Math.min(Math.max(Number(size?.rows) | 0, 2), 200);
    container.resize({ w, h }).catch(() => {});
  });

  socket.on('disconnect', cleanup);
};

// A crashed backend must not leave sandboxes behind.
const sweep = async () => {
  const stale = await docker.listContainers({ all: true, filters: { label: [LABEL] } }).catch(() => []);
  await Promise.all(stale.map((c) => docker.getContainer(c.Id).remove({ force: true }).catch(() => {})));
};

module.exports = {
  register, sweep, ensureImage, createSandbox, runSetup, checkLab, sign,
};
