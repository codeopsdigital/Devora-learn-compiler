#!/usr/bin/env python3
"""A small simulated `docker` command for the Docker labs.

The lab sandbox has no network, no privileges and no Docker daemon, so this program pretends to be
one. It keeps images, containers, volumes and networks in a JSON file and prints output that looks
like the real Docker CLI. Containers do not really run. Commands inside them (`docker run alpine
echo hi`, `docker exec web ls /`) go through a tiny built-in shell that works on a fake file system.

Supported: run, create, start, stop, restart, kill, pause, unpause, rm, rename, ps, logs, exec, cp,
inspect, port, top, stats, pull, images, rmi, tag, commit, build, history, volume, network, system,
container/image prune, `compose` (up, down, ps, logs, stop, start, restart, exec, build, config) and
version/info. Everything else answers "unknown command".

State: $DOCKER_SIM_STATE, or /home/student/.docker-sim/state.json.
"""
import copy
import fnmatch
import glob as globmod
import hashlib
import json
import os
import posixpath
import random
import re
import shlex
import signal
import sys
import time
from datetime import datetime, timezone

STATE_PATH = os.environ.get('DOCKER_SIM_STATE') or '/home/student/.docker-sim/state.json'
SERVER_VERSION = '27.3.1'
HOST_IP = '172.17.0.1'


class Fail(Exception):
    """A command error: message to stderr and an exit code."""

    def __init__(self, msg, code=1):
        super().__init__(msg)
        self.msg = msg
        self.code = code


# ─── Images the sandbox knows about ───────────────────────────────────────────────────────────────

ALPINE_OS = ('Alpine Linux', 'alpine', '3.20.3', 'Alpine Linux v3.20')
DEBIAN_OS = ('Debian GNU/Linux', 'debian', '12', 'Debian GNU/Linux 12 (bookworm)')
UBUNTU_OS = ('Ubuntu', 'ubuntu', '24.04', 'Ubuntu 24.04.1 LTS')

# name: tags, size in MB (per tag, default first), default command, os, service kind and ports.
CATALOG = {
    'hello-world': dict(tags={'latest': 0.01}, cmd=['/hello'], os=None),
    'alpine': dict(tags={'latest': 8.83, '3.20': 8.83, '3.19': 7.38, '3.18': 7.34}, cmd=['/bin/sh'], os=ALPINE_OS),
    'busybox': dict(tags={'latest': 4.04, '1.36': 4.04}, cmd=['sh'], os=None),
    'ubuntu': dict(tags={'latest': 78.1, '24.04': 78.1, '22.04': 77.9}, cmd=['/bin/bash'], os=UBUNTU_OS),
    'debian': dict(tags={'latest': 117, 'bookworm': 117, '12': 117}, cmd=['bash'], os=DEBIAN_OS),
    'nginx': dict(tags={'latest': 192, '1.27': 192, 'alpine': 48.2, '1.27-alpine': 48.2}, cmd=['nginx', '-g', 'daemon off;'], entry=['/docker-entrypoint.sh'],
                  os=DEBIAN_OS, service='nginx', ports=[80], alpine_tags={'alpine', '1.27-alpine'}),
    'httpd': dict(tags={'latest': 148, '2.4': 148, 'alpine': 58.5}, cmd=['httpd-foreground'], os=DEBIAN_OS,
                  service='httpd', ports=[80], alpine_tags={'alpine'}),
    'redis': dict(tags={'latest': 117, '7': 117, '7-alpine': 41.1, 'alpine': 41.1}, cmd=['redis-server'], entry=['docker-entrypoint.sh'], os=DEBIAN_OS,
                  service='redis', ports=[6379], alpine_tags={'7-alpine', 'alpine'}),
    'postgres': dict(tags={'latest': 438, '16': 438, '16-alpine': 274, '15': 425}, cmd=['postgres'], entry=['docker-entrypoint.sh'], os=DEBIAN_OS,
                     service='postgres', ports=[5432], alpine_tags={'16-alpine'}),
    'mysql': dict(tags={'latest': 586, '8': 586, '8.4': 586}, cmd=['mysqld'], entry=['docker-entrypoint.sh'], os=DEBIAN_OS, service='mysql', ports=[3306]),
    'python': dict(tags={'latest': 1020, '3.12': 1020, '3.12-slim': 130, '3.12-alpine': 78.4, '3.13': 1020, '3.13-slim': 130},
                   cmd=['python3'], os=DEBIAN_OS, alpine_tags={'3.12-alpine'}),
    'node': dict(tags={'latest': 1130, '20': 1130, '22': 1130, '20-alpine': 135, '22-alpine': 160, '20-slim': 220},
                 cmd=['node'], os=DEBIAN_OS, alpine_tags={'20-alpine', '22-alpine'}),
}

NAME_LEFT = ['happy', 'brave', 'calm', 'eager', 'quirky', 'sleepy', 'jolly', 'clever', 'bold', 'gentle', 'quiet', 'witty']
NAME_RIGHT = ['turing', 'curie', 'hopper', 'darwin', 'newton', 'lovelace', 'tesla', 'euler', 'ritchie', 'knuth', 'pike', 'torvalds']


# ─── State ────────────────────────────────────────────────────────────────────────────────────────

def now():
    return time.time()


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f') + '000Z'


def new_state():
    return {'containers': {}, 'images': {}, 'volumes': {}, 'networks': {
        'bridge': {'id': rand_id(), 'name': 'bridge', 'driver': 'bridge', 'subnet': '172.17.0.0/16', 'created': now(), 'builtin': True},
        'host': {'id': rand_id(), 'name': 'host', 'driver': 'host', 'subnet': '', 'created': now(), 'builtin': True},
        'none': {'id': rand_id(), 'name': 'none', 'driver': 'null', 'subnet': '', 'created': now(), 'builtin': True},
    }, 'netseq': 17}


def load():
    try:
        with open(STATE_PATH) as f:
            return json.load(f)
    except (OSError, ValueError):
        return new_state()


def save(st):
    d = os.path.dirname(STATE_PATH)
    try:
        os.makedirs(d, exist_ok=True)
        os.chmod(d, 0o777)
    except OSError:
        pass
    tmp = f'{STATE_PATH}.{os.getpid()}.tmp'
    with open(tmp, 'w') as f:
        json.dump(st, f)
    os.chmod(tmp, 0o666)
    os.replace(tmp, STATE_PATH)


def rand_id():
    return os.urandom(32).hex()


def short(i):
    return i[:12]


# ─── Image references ─────────────────────────────────────────────────────────────────────────────

def split_ref(ref):
    """'nginx' -> ('nginx', 'latest'); 'library/nginx:alpine' -> ('nginx', 'alpine')."""
    ref = ref.split('@')[0]
    for pre in ('docker.io/', 'index.docker.io/', 'registry-1.docker.io/'):
        if ref.startswith(pre):
            ref = ref[len(pre):]
    if ref.startswith('library/'):
        ref = ref[len('library/'):]
    last = ref.rsplit('/', 1)[-1]
    if ':' in last:
        repo, tag = ref.rsplit(':', 1)
    else:
        repo, tag = ref, 'latest'
    if not repo or not re.fullmatch(r'[a-z0-9][a-z0-9._/-]*', repo) or not re.fullmatch(r'[\w][\w.-]{0,127}', tag):
        raise Fail(f'invalid reference format: repository name ({ref}) must be lowercase', 125)
    return repo, tag


def ref_str(repo, tag):
    return f'{repo}:{tag}'


def find_image(st, ref):
    """Local image id for a name[:tag] or an id prefix, or None."""
    if re.fullmatch(r'(sha256:)?[0-9a-f]{4,64}', ref):
        hexid = ref.replace('sha256:', '')
        for iid in st['images']:
            if iid.startswith(hexid):
                return iid
    try:
        repo, tag = split_ref(ref)
    except Fail:
        return None
    want = ref_str(repo, tag)
    for iid, img in st['images'].items():
        if want in img['tags']:
            return iid
    return None


def base_fs(osinfo, service=None):
    fs = {p: None for p in ['/bin', '/dev', '/etc', '/home', '/lib', '/proc', '/root', '/sys', '/tmp', '/usr', '/usr/bin', '/usr/local',
                            '/usr/share', '/var', '/var/log', '/var/lib', '/opt', '/mnt', '/run', '/sbin', '/srv', '/media']}
    if osinfo:
        name, oid, ver, pretty = osinfo
        fs['/etc/os-release'] = f'NAME="{name}"\nID={oid}\nVERSION_ID={ver}\nPRETTY_NAME="{pretty}"\n'
    fs['/etc/hosts'] = '127.0.0.1\tlocalhost\n'
    fs['/etc/passwd'] = 'root:x:0:0:root:/root:/bin/sh\n'
    if service == 'nginx':
        fs.update({'/usr/share/nginx': None, '/usr/share/nginx/html': None, '/etc/nginx': None, '/etc/nginx/conf.d': None,
                   '/usr/share/nginx/html/index.html': NGINX_WELCOME, '/usr/share/nginx/html/50x.html': '<h1>An error occurred.</h1>\n',
                   '/etc/nginx/nginx.conf': 'worker_processes auto;\nevents { worker_connections 1024; }\nhttp {\n    include /etc/nginx/conf.d/*.conf;\n}\n',
                   '/etc/nginx/conf.d/default.conf': 'server {\n    listen 80;\n    location / {\n        root /usr/share/nginx/html;\n        index index.html;\n    }\n}\n'})
    elif service == 'httpd':
        fs.update({'/usr/local/apache2': None, '/usr/local/apache2/htdocs': None,
                   '/usr/local/apache2/htdocs/index.html': '<html><body><h1>It works!</h1></body></html>\n'})
    elif service == 'redis':
        fs.update({'/data': None})
    elif service == 'postgres':
        fs.update({'/var/lib/postgresql': None, '/var/lib/postgresql/data': None})
    return fs


NGINX_WELCOME = ('<!DOCTYPE html>\n<html>\n<head>\n<title>Welcome to nginx!</title>\n</head>\n<body>\n'
                 '<h1>Welcome to nginx!</h1>\n<p>If you see this page, the nginx web server is successfully installed and\nworking.</p>\n'
                 '</body>\n</html>\n')


def make_base_image(st, repo, tag):
    """Adds a catalog image to the local store (as `docker pull` would). Returns its id."""
    cat = CATALOG[repo]
    iid = hashlib.sha256(f'{repo}:{tag}'.encode()).hexdigest()
    osinfo = cat['os']
    if osinfo and tag in cat.get('alpine_tags', ()):
        osinfo = ALPINE_OS
    if iid not in st['images']:
        env = ['PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin']
        if repo == 'nginx':
            env.append('NGINX_VERSION=1.27.3')
        if repo == 'python':
            env.append('PYTHON_VERSION=3.12.8')
        if repo == 'node':
            env.append('NODE_VERSION=22.12.0')
        st['images'][iid] = {
            'id': iid, 'tags': [], 'created': now() - 86400 * random.randint(5, 40), 'size': int(cat['tags'][tag] * 1_000_000),
            'os': osinfo, 'service': cat.get('service'),
            'config': {'env': env, 'cmd': cat['cmd'], 'entrypoint': cat.get('entry', []), 'exposed': [f'{p}/tcp' for p in cat.get('ports', [])],
                       'workdir': '', 'user': '', 'labels': {}, 'volumes': []},
            'fs': base_fs(osinfo, cat.get('service')), 'history': [f'base image {repo}:{tag}'],
        }
    return iid


def pull_output(repo, tag, quiet=False, out=None):
    layers = ['a2318d6c47ec', 'e1b7c0a3d9f1', '3b9d7e5f2c14', '7fa0c6d81b35'][: 1 if repo in ('alpine', 'busybox', 'hello-world') else 4]
    digest = hashlib.sha256(f'{repo}:{tag}'.encode()).hexdigest()
    if quiet:
        return
    print(f'{tag}: Pulling from library/{repo}', file=out)
    for l in layers:
        print(f'{l}: Pull complete', file=out)
    print(f'Digest: sha256:{digest}', file=out)
    print(f'Status: Downloaded newer image for {repo}:{tag}', file=out)
    print(f'docker.io/library/{repo}:{tag}', file=out)


def do_pull(st, ref, quiet=False, out=None):
    repo, tag = split_ref(ref)
    if repo not in CATALOG:
        raise Fail(f"Error response from daemon: pull access denied for {repo}, repository does not exist or may require "
                   f"'docker login': denied: requested access to the resource is denied", 1)
    if tag not in CATALOG[repo]['tags']:
        raise Fail(f'Error response from daemon: manifest for {repo}:{tag} not found: manifest unknown: manifest unknown', 1)
    existed = find_image(st, ref_str(repo, tag))
    iid = make_base_image(st, repo, tag)
    if ref_str(repo, tag) not in st['images'][iid]['tags']:
        st['images'][iid]['tags'].append(ref_str(repo, tag))
    if existed:
        print(f'{tag}: Pulling from library/{repo}', file=out)
        print(f'Digest: sha256:{hashlib.sha256(f"{repo}:{tag}".encode()).hexdigest()}', file=out)
        print(f'Status: Image is up to date for {repo}:{tag}', file=out)
        print(f'docker.io/library/{repo}:{tag}', file=out)
    else:
        pull_output(repo, tag, quiet, out)
    return iid


def ensure_image(st, ref):
    """Image id for run/create/build: local first, otherwise pulled like Docker does."""
    iid = find_image(st, ref)
    if iid:
        return iid
    repo, tag = split_ref(ref)
    print(f"Unable to find image '{ref_str(repo, tag)}' locally", file=sys.stderr)
    return do_pull(st, ref, out=sys.stderr)


# ─── Time and table helpers ───────────────────────────────────────────────────────────────────────

def ago(ts):
    d = int(now() - ts)
    if d < 1:
        return 'Less than a second'
    if d < 60:
        return f'{d} seconds'
    if d < 120:
        return 'About a minute'
    if d < 3600:
        return f'{d // 60} minutes'
    if d < 7200:
        return 'About an hour'
    if d < 86400:
        return f'{d // 3600} hours'
    if d < 172800:
        return '1 day'
    if d < 86400 * 14:
        return f'{d // 86400} days'
    if d < 86400 * 60:
        return f'{d // (86400 * 7)} weeks'
    return f'{d // (86400 * 30)} months'


def size_str(n):
    if n < 1000:
        return f'{n}B'
    if n < 1_000_000:
        return f'{n / 1000:.3g}kB'
    if n < 1_000_000_000:
        return f'{n / 1_000_000:.3g}MB'
    return f'{n / 1_000_000_000:.3g}GB'


def table(rows, headers):
    cols = len(headers)
    widths = [max(len(str(r[i])) for r in [headers] + rows) for i in range(cols)]
    for r in [headers] + rows:
        print('   '.join(str(c).ljust(widths[i]) for i, c in enumerate(r)).rstrip())


# ─── Go templates (--format) ──────────────────────────────────────────────────────────────────────

def go_str(v):
    if v is None:
        return '<nil>'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, list):
        return '[' + ' '.join(go_str(x) for x in v) + ']'
    if isinstance(v, dict):
        return 'map[' + ' '.join(f'{k}:{go_str(x)}' for k, x in sorted(v.items())) + ']'
    return str(v)


def lookup(obj, path):
    cur = obj
    for part in [p for p in path.split('.') if p]:
        if isinstance(cur, list) and part.isdigit():
            cur = cur[int(part)] if int(part) < len(cur) else None
        elif isinstance(cur, dict):
            cur = cur.get(part)
        else:
            return None
    return cur


def render(tmpl, obj):
    tmpl = tmpl.replace('\\t', '\t').replace('\\n', '\n')

    def sub(m):
        expr = m.group(1).strip()
        if expr.startswith('json '):
            return json.dumps(lookup(obj, expr[5:].strip()), separators=(',', ':'))
        if expr.startswith('.'):
            return go_str(lookup(obj, expr))
        raise Fail(f'template parsing error: unsupported template expression: {expr}', 1)

    return re.sub(r'\{\{(.*?)\}\}', sub, tmpl)


def print_formatted(fmt, rows, id_header=None):
    """`--format` for list commands. rows are dicts. A leading `table ` prints a header."""
    is_table = fmt.startswith('table')
    body = fmt[5:].strip() if is_table else fmt
    if is_table:
        fields = re.findall(r'\{\{\s*\.(\w+)\s*\}\}', body)
        hdr = [('CONTAINER ID' if f == 'ID' and id_header else f.upper()) for f in fields]
        data = [render(body, r).split('\t') for r in rows]
        if len(hdr) == len(body.replace('\\t', '\t').split('\t')):
            table(data, hdr)
            return
    for r in rows:
        print(render(body, r))


# ─── Flags ────────────────────────────────────────────────────────────────────────────────────────

def parse_flags(args, values, bools, stop=False, aliases=None):
    """values/bools: sets of long names. aliases: {'p': 'publish'}. Returns (opts, positionals).
    Value flags accumulate into lists. With stop=True the first positional ends flag parsing."""
    aliases = aliases or {}
    opts, pos = {}, []
    i = 0
    while i < len(args):
        a = args[i]
        if a == '--':
            pos.extend(args[i + 1:])
            break
        if a.startswith('--') and len(a) > 2:
            name, eq, val = a[2:].partition('=')
            name = aliases.get(name, name)
            if name in bools:
                opts[name] = True if not eq else val.lower() not in ('false', '0')
            elif name in values:
                if not eq:
                    i += 1
                    if i >= len(args):
                        raise Fail(f'flag needs an argument: --{name}', 125)
                    val = args[i]
                opts.setdefault(name, []).append(val)
            else:
                raise Fail(f'unknown flag: --{name}\n\nRun \'docker --help\' for more information', 125)
        elif a.startswith('-') and len(a) > 1 and not a[1].isdigit():
            j = 1
            while j < len(a):
                ch = a[j]
                name = aliases.get(ch, ch)
                if name in bools:
                    opts[name] = True
                elif name in values:
                    val = a[j + 1:]
                    if not val:
                        i += 1
                        if i >= len(args):
                            raise Fail(f'flag needs an argument: -{ch}', 125)
                        val = args[i]
                    opts.setdefault(name, []).append(val.lstrip('=') if val.startswith('=') else val)
                    break
                else:
                    raise Fail(f"unknown shorthand flag: '{ch}' in -{a[1:]}\n\nRun 'docker --help' for more information", 125)
                j += 1
        else:
            pos.append(a)
            if stop:
                pos.extend(args[i + 1:])
                break
        i += 1
    return opts, pos


def last(opts, name, default=None):
    v = opts.get(name)
    return v[-1] if v else default


# ─── The fake container file system ───────────────────────────────────────────────────────────────

class DictStore:
    """Files kept in a dict of path -> text (a directory is None)."""

    def __init__(self, d):
        self.d = d

    def exists(self, p):
        return p == '/' or p in self.d

    def isdir(self, p):
        return p == '/' or (p in self.d and self.d[p] is None)

    def read(self, p):
        return self.d[p]

    def write(self, p, data):
        self.d[p] = data

    def mkdir(self, p):
        self.d[p] = None

    def listdir(self, p):
        base = p.rstrip('/') + '/'
        names = set()
        for k in self.d:
            if k.startswith(base) and k != p:
                names.add(k[len(base):].split('/')[0])
        return sorted(names)

    def remove(self, p):
        for k in [k for k in self.d if k == p or k.startswith(p.rstrip('/') + '/')]:
            del self.d[k]


class HostStore:
    """A bind mount: reads and writes the real directory."""

    def __init__(self, root):
        self.root = root

    def real(self, p):
        return os.path.normpath(os.path.join(self.root, p.lstrip('/')))

    def exists(self, p):
        return os.path.exists(self.real(p))

    def isdir(self, p):
        return os.path.isdir(self.real(p))

    def read(self, p):
        with open(self.real(p), errors='replace') as f:
            return f.read()

    def write(self, p, data):
        with open(self.real(p), 'w') as f:
            f.write(data)

    def mkdir(self, p):
        os.makedirs(self.real(p), exist_ok=True)

    def listdir(self, p):
        return sorted(os.listdir(self.real(p)))

    def remove(self, p):
        import shutil
        r = self.real(p)
        shutil.rmtree(r) if os.path.isdir(r) else os.remove(r)


class FS:
    def __init__(self, st, ctr):
        self.st = st
        self.ctr = ctr
        self.mounts = sorted(ctr.get('mounts', []), key=lambda m: -len(m['dst']))

    def resolve(self, path):
        path = posixpath.normpath(path) if path else '/'
        for m in self.mounts:
            if path == m['dst'] or path.startswith(m['dst'].rstrip('/') + '/'):
                rel = path[len(m['dst'].rstrip('/')):] or '/'
                if m['type'] == 'bind':
                    return HostStore(m['src']), rel
                vol = self.st['volumes'].setdefault(m['name'], new_volume(m['name']))
                return DictStore(vol['files']), rel
        return DictStore(self.ctr['fs']), path

    def abs(self, path, cwd):
        return posixpath.normpath(path if path.startswith('/') else posixpath.join(cwd, path))

    def exists(self, p):
        if any(m['dst'] == p for m in self.mounts):
            return True
        s, r = self.resolve(p)
        return s.exists(r)

    def isdir(self, p):
        if any(m['dst'] == p for m in self.mounts):
            return True
        s, r = self.resolve(p)
        return s.isdir(r)

    def read(self, p):
        s, r = self.resolve(p)
        return s.read(r)

    def write(self, p, data):
        s, r = self.resolve(p)
        s.write(r, data)

    def mkdir(self, p, parents=False):
        if parents:
            cur = ''
            for part in [x for x in p.split('/') if x]:
                cur += '/' + part
                if not self.exists(cur):
                    s, r = self.resolve(cur)
                    s.mkdir(r)
        else:
            s, r = self.resolve(p)
            s.mkdir(r)

    def listdir(self, p):
        s, r = self.resolve(p)
        names = set(s.listdir(r)) if s.exists(r) else set()
        for m in self.mounts:
            parent = posixpath.dirname(m['dst'].rstrip('/')) or '/'
            if parent == p:
                names.add(posixpath.basename(m['dst'].rstrip('/')))
        return sorted(names)

    def remove(self, p):
        s, r = self.resolve(p)
        s.remove(r)


def new_volume(name, labels=None):
    return {'name': name, 'created': now(), 'files': {}, 'labels': labels or {}}


# ─── The tiny shell inside containers ─────────────────────────────────────────────────────────────

class Shell:
    def __init__(self, st, ctr, out=None):
        self.st = st
        self.ctr = ctr
        self.fs = FS(st, ctr)
        self.cwd = ctr.get('workdir') or '/'
        self.out = out if out is not None else sys.stdout.write
        self.exit_requested = None
        self.env = dict(e.split('=', 1) for e in ctr.get('env', []) if '=' in e)
        self.env.setdefault('HOSTNAME', ctr['hostname'])
        self.env.setdefault('HOME', '/root')
        self.env['PWD'] = self.cwd

    def err(self, msg):
        sys.stderr.write(msg + '\n')

    def expand(self, word):
        def sub(m):
            return self.env.get(m.group(1) or m.group(2), '')
        return re.sub(r'\$\{(\w+)\}|\$(\w+)', sub, word)

    def run_line(self, line):
        """Runs one command line: `a && b ; c | grep x > file`. Returns the exit code."""
        try:
            lex = shlex.shlex(line, posix=True, punctuation_chars=True)
            lex.whitespace_split = True
            tokens = list(lex)
        except ValueError as e:
            self.err(f'sh: syntax error: {e}')
            return 2
        code = 0
        seq = []  # (operator before, command tokens)
        cur, op = [], ';'
        for t in tokens:
            if t in (';', '&&', '||'):
                seq.append((op, cur))
                cur, op = [], t
            else:
                cur.append(t)
        seq.append((op, cur))
        for op, cmd in seq:
            if not cmd:
                continue
            if op == '&&' and code != 0:
                continue
            if op == '||' and code == 0:
                continue
            code = self.run_pipeline(cmd)
            if self.exit_requested is not None:
                return self.exit_requested
        return code

    def run_pipeline(self, tokens):
        stages, cur = [], []
        for t in tokens:
            if t == '|':
                stages.append(cur)
                cur = []
            else:
                cur.append(t)
        stages.append(cur)
        data, code = None, 0
        for n, stage in enumerate(stages):
            buf = []
            final = n == len(stages) - 1
            code = self.run_simple(stage, data, buf)
            text = ''.join(buf)
            if final:
                self.out(text)
            else:
                data = text
        return code

    def run_simple(self, words, stdin, buf):
        redir = None
        args = []
        i = 0
        while i < len(words):
            w = words[i]
            if w in ('>', '>>') and i + 1 < len(words):
                redir = (w, self.fs.abs(self.expand(words[i + 1]), self.cwd))
                i += 2
                continue
            if w in ('2>', '2>&1', '<'):
                i += 2 if w != '2>&1' else 1
                continue
            args.append(self.expand(w))
            i += 1
        if not args:
            return 0
        code = self.dispatch(args, stdin, buf)
        if redir:
            mode, path = redir
            parent = posixpath.dirname(path) or '/'
            if not self.fs.isdir(parent):
                self.err(f'sh: can\'t create {path}: nonexistent directory')
                return 1
            text = ''.join(buf)
            old = self.fs.read(path) if mode == '>>' and self.fs.exists(path) and not self.fs.isdir(path) else ''
            self.fs.write(path, old + text)
            buf.clear()
        return code

    def dispatch(self, a, stdin, buf):
        cmd, args = a[0], a[1:]
        w = buf.append
        p = lambda x: self.fs.abs(x, self.cwd)
        if cmd == 'echo':
            nl = True
            if args and args[0] == '-n':
                nl, args = False, args[1:]
            w(' '.join(args) + ('\n' if nl else ''))
            return 0
        if cmd == 'true' or cmd == ':':
            return 0
        if cmd == 'false':
            return 1
        if cmd == 'exit':
            self.exit_requested = int(args[0]) if args and args[0].lstrip('-').isdigit() else 0
            return self.exit_requested
        if cmd == 'pwd':
            w(self.cwd + '\n')
            return 0
        if cmd == 'cd':
            target = p(args[0]) if args else '/root'
            if not self.fs.isdir(target):
                self.err(f'sh: cd: can\'t cd to {args[0] if args else target}: No such file or directory')
                return 1
            self.cwd = target
            self.env['PWD'] = target
            return 0
        if cmd == 'whoami':
            w('root\n')
            return 0
        if cmd == 'id':
            w('uid=0(root) gid=0(root) groups=0(root)\n')
            return 0
        if cmd == 'hostname':
            w(self.ctr['hostname'] + '\n')
            return 0
        if cmd == 'uname':
            flag = args[0] if args else ''
            w({'-a': f'Linux {self.ctr["hostname"]} 6.6.87.2-microsoft-standard-WSL2 #1 SMP x86_64 Linux\n', '-r': '6.6.87.2-microsoft-standard-WSL2\n',
               '-m': 'x86_64\n', '-s': 'Linux\n'}.get(flag, 'Linux\n'))
            return 0
        if cmd == 'date':
            w(time.strftime('%a %b %d %H:%M:%S UTC %Y', time.gmtime()) + '\n')
            return 0
        if cmd in ('env', 'printenv'):
            if cmd == 'printenv' and args:
                v = self.env.get(args[0])
                if v is None:
                    return 1
                w(v + '\n')
                return 0
            for e in self.ctr.get('env', []):
                w(e + '\n')
            for k in ('HOSTNAME', 'HOME', 'PWD'):
                if not any(e.startswith(k + '=') for e in self.ctr.get('env', [])):
                    w(f'{k}={self.env[k]}\n')
            return 0
        if cmd == 'sleep':
            try:
                time.sleep(min(float(args[0]), 2))
            except (ValueError, IndexError):
                pass
            return 0
        if cmd == 'cat':
            if not args:
                w(stdin or '')
                return 0
            rc = 0
            for f in args:
                path = p(f)
                if not self.fs.exists(path):
                    self.err(f"cat: can't open '{f}': No such file or directory")
                    rc = 1
                elif self.fs.isdir(path):
                    self.err(f'cat: read error: Is a directory')
                    rc = 1
                else:
                    w(self.fs.read(path))
            return rc
        if cmd == 'ls':
            flags = ''.join(x[1:] for x in args if x.startswith('-'))
            targets = [x for x in args if not x.startswith('-')] or ['.']
            rc = 0
            for n, t in enumerate(targets):
                path = p(t)
                if not self.fs.exists(path):
                    self.err(f"ls: {t}: No such file or directory")
                    rc = 1
                    continue
                if len(targets) > 1:
                    w(('\n' if n else '') + f'{t}:\n')
                names = self.fs.listdir(path) if self.fs.isdir(path) else [posixpath.basename(path)]
                if 'a' not in flags:
                    names = [x for x in names if not x.startswith('.')]
                if 'l' in flags:
                    w(f'total {len(names)}\n')
                    for nm in names:
                        full = posixpath.join(path, nm) if self.fs.isdir(path) else path
                        d = self.fs.isdir(full)
                        size = 4096 if d else len(self.fs.read(full)) if self.fs.exists(full) else 0
                        w(f'{"d" if d else "-"}rwxr-xr-x    1 root     root     {size:>8} {time.strftime("%b %d %H:%M")} {nm}\n')
                else:
                    for nm in names:
                        w(nm + '\n')
            return rc
        if cmd == 'mkdir':
            parents = any(x in ('-p',) for x in args)
            rc = 0
            for t in [x for x in args if not x.startswith('-')]:
                path = p(t)
                if self.fs.exists(path) and not parents:
                    self.err(f"mkdir: can't create directory '{t}': File exists")
                    rc = 1
                elif not parents and not self.fs.isdir(posixpath.dirname(path) or '/'):
                    self.err(f"mkdir: can't create directory '{t}': No such file or directory")
                    rc = 1
                else:
                    self.fs.mkdir(path, parents)
            return rc
        if cmd == 'touch':
            for t in args:
                path = p(t)
                if not self.fs.isdir(posixpath.dirname(path) or '/'):
                    self.err(f"touch: {t}: No such file or directory")
                    return 1
                if not self.fs.exists(path):
                    self.fs.write(path, '')
            return 0
        if cmd == 'rm':
            force = any(x.startswith('-') and 'f' in x for x in args)
            rec = any(x.startswith('-') and ('r' in x or 'R' in x) for x in args)
            rc = 0
            for t in [x for x in args if not x.startswith('-')]:
                path = p(t)
                if not self.fs.exists(path):
                    if not force:
                        self.err(f"rm: can't remove '{t}': No such file or directory")
                        rc = 1
                elif self.fs.isdir(path) and not rec:
                    self.err(f"rm: can't remove '{t}': Is a directory")
                    rc = 1
                else:
                    self.fs.remove(path)
            return rc
        if cmd in ('cp', 'mv') and len(args) >= 2:
            src, dst = p(args[-2]), p(args[-1])
            if not self.fs.exists(src) or self.fs.isdir(src):
                self.err(f"{cmd}: can't stat '{args[-2]}': No such file or directory")
                return 1
            if self.fs.isdir(dst):
                dst = posixpath.join(dst, posixpath.basename(src))
            self.fs.write(dst, self.fs.read(src))
            if cmd == 'mv':
                self.fs.remove(src)
            return 0
        if cmd == 'grep':
            quiet = '-q' in args
            icase = '-i' in args
            count = '-c' in args
            rest = [x for x in args if not x.startswith('-')]
            if not rest:
                return 2
            pat, files = rest[0], rest[1:]
            text = stdin if not files else ''.join(self.fs.read(p(f)) for f in files if self.fs.exists(p(f)))
            hits = [ln for ln in (text or '').splitlines() if re.search(pat, ln, re.I if icase else 0)]
            if not quiet:
                w(f'{len(hits)}\n' if count else ''.join(h + '\n' for h in hits))
            return 0 if hits else 1
        if cmd == 'wc':
            text = stdin or ''
            if args and not args[-1].startswith('-') and self.fs.exists(p(args[-1])):
                text = self.fs.read(p(args[-1]))
            w(f'{len(text.splitlines())}\n' if '-l' in args else f'{len(text.splitlines())} {len(text.split())} {len(text)}\n')
            return 0
        if cmd in ('head', 'tail'):
            n = 10
            files = []
            i = 0
            while i < len(args):
                if args[i] == '-n' and i + 1 < len(args):
                    n = int(args[i + 1])
                    i += 1
                elif args[i].startswith('-') and args[i][1:].isdigit():
                    n = int(args[i][1:])
                else:
                    files.append(args[i])
                i += 1
            text = self.fs.read(p(files[0])) if files and self.fs.exists(p(files[0])) else (stdin or '')
            lines = text.splitlines()
            w(''.join(x + '\n' for x in (lines[:n] if cmd == 'head' else lines[-n:])))
            return 0
        if cmd == 'which':
            return 0 if args and args[0] in ('sh', 'ls', 'cat', 'echo') else 1
        if cmd in ('ping',):
            host = [x for x in args if not x.startswith('-')][-1] if args else ''
            ip = resolve_host(self.st, self.ctr, host)
            if not ip:
                self.err(f"ping: bad address '{host}'")
                return 1
            count = 4
            if '-c' in args:
                count = int(args[args.index('-c') + 1])
            w(f'PING {host} ({ip}): 56 data bytes\n')
            for n in range(count):
                w(f'64 bytes from {ip}: seq={n} ttl=64 time=0.{random.randint(60, 190)} ms\n')
            w(f'\n--- {host} ping statistics ---\n{count} packets transmitted, {count} packets received, 0% packet loss\n')
            return 0
        if cmd in ('wget', 'curl'):
            urls = [x for x in args if re.match(r'^(https?://)?[\w.-]+(:\d+)?(/.*)?$', x) and not x.startswith('-') and x not in ('-O', '-')]
            if not urls:
                self.err(f'{cmd}: missing URL')
                return 1
            body, rc, msg = http_from_container(self.st, self.ctr, urls[-1])
            if rc == 0:
                w(body)
            else:
                self.err(msg)
            return rc
        if cmd in ('apk', 'apt-get', 'apt', 'pip', 'pip3', 'npm'):
            return self.package_manager(cmd, args, w)
        if cmd in ('sh', 'bash') and len(args) >= 2 and args[0] == '-c':
            sub = Shell(self.st, self.ctr, out=lambda s: w(s))
            sub.cwd = self.cwd
            return sub.run_line(args[1])
        if cmd in ('sh', 'bash', 'ash') and not args:
            return 0
        if cmd in ('sh', 'bash', 'ash') and args and not args[0].startswith('-'):
            return self.run_script(p(args[0]), args[0])
        if cmd in ('chmod', 'chown', 'chgrp', 'adduser', 'addgroup', 'useradd', 'groupadd', 'ln', 'sync'):
            return 0
        if '/' in cmd:
            return self.run_script(p(cmd), cmd)
        if cmd == 'python3' or cmd == 'python':
            if args and args[0] in ('--version', '-V'):
                w('Python 3.12.8\n')
                return 0
        if cmd == 'node' and args and args[0] in ('--version', '-v'):
            w('v22.12.0\n')
            return 0
        if cmd == 'nginx' and args and args[0] == '-v':
            self.err('nginx version: nginx/1.27.3')
            return 0
        self.err(f'sh: {cmd}: not found')
        return 127

    def run_script(self, path, shown):
        if not self.fs.exists(path) or self.fs.isdir(path):
            self.err(f'sh: {shown}: not found' if '/' in shown and not shown.startswith('.') else f"sh: can't open '{shown}': No such file or directory")
            return 127
        code = 0
        for line in self.fs.read(path).splitlines():
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            code = self.run_line(line)
            if self.exit_requested is not None:
                return self.exit_requested
        return code

    def package_manager(self, cmd, args, w):
        verbs = ('add', 'install')
        verb = next((x for x in args if not x.startswith('-')), '')
        pkgs = [x for x in args if not x.startswith('-')][1:]
        if verb in verbs and pkgs:
            known = self.ctr.setdefault('packages', [])
            if cmd == 'apk':
                w('fetch https://dl-cdn.alpinelinux.org/alpine/v3.20/main/x86_64/APKINDEX.tar.gz\n')
                for i, pk in enumerate(pkgs, 1):
                    w(f'({i}/{len(pkgs)}) Installing {pk} (1.0.0-r0)\n')
                w(f'OK: {8 + len(pkgs) * 2} MiB in {14 + len(pkgs)} packages\n')
            elif cmd in ('apt-get', 'apt'):
                w('Reading package lists...\nBuilding dependency tree...\n')
                w(f'The following NEW packages will be installed:\n  {" ".join(pkgs)}\n')
                for pk in pkgs:
                    w(f'Setting up {pk} (1.0.0) ...\n')
            elif cmd in ('pip', 'pip3'):
                w(f'Successfully installed {" ".join(pkgs)}\n')
            else:
                w(f'added {len(pkgs)} packages in 1s\n')
            known.extend(pkgs)
            return 0
        if verb in ('update', 'upgrade', 'list', 'info', 'cache', 'config', 'freeze'):
            if verb == 'update':
                w('fetch https://dl-cdn.alpinelinux.org/alpine/v3.20/main/x86_64/APKINDEX.tar.gz\nOK: 8 MiB in 14 packages\n' if cmd == 'apk' else 'Reading package lists... Done\n')
            return 0
        self.err(f'{cmd}: unsupported command in this simulator')
        return 1


def resolve_host(st, ctr, host):
    """IP of `host` as seen from container `ctr`: itself, or a container on a shared user-defined network."""
    if host in ('localhost', '127.0.0.1'):
        return '127.0.0.1'
    if host in (ctr['name'], ctr['hostname']):
        return ctr.get('ip') or '127.0.0.1'
    for other in st['containers'].values():
        if other['id'] == ctr['id'] or other['status'] != 'running':
            continue
        for net in ctr.get('networks', {}):
            if net != 'bridge' and net in other.get('networks', {}) and host in (other['name'], other['id'][:12]) + tuple(other.get('aliases', [])):
                return other['networks'][net]['ip']
    return None


# ─── Simple web servers inside containers ─────────────────────────────────────────────────────────

def serve(st, ctr, port, path, client='172.17.0.1'):
    """Response body for a GET on a running container's port, or None for no server."""
    svc = ctr.get('service')
    if ctr['status'] != 'running' or not svc:
        return None
    ports = [int(x.split('/')[0]) for x in ctr.get('exposed', [])] or [80]
    if port not in ports and port != 80:
        return None
    fs = FS(st, ctr)
    if svc == 'nginx':
        root = '/usr/share/nginx/html'
        target = posixpath.normpath(root + (path if path != '/' else '/index.html'))
        if fs.exists(target) and not fs.isdir(target):
            body = fs.read(target)
            status = 200
        else:
            body, status = '<html>\n<head><title>404 Not Found</title></head>\n<body>\n<center><h1>404 Not Found</h1></center>\n<hr><center>nginx/1.27.3</center>\n</body>\n</html>\n', 404
        ctr['logs'].append(f'{client} - - [{time.strftime("%d/%b/%Y:%H:%M:%S +0000", time.gmtime())}] "GET {path} HTTP/1.1" {status} {len(body)} "-" "curl/8.9.1" "-"')
        return body
    if svc == 'httpd':
        target = posixpath.normpath('/usr/local/apache2/htdocs' + (path if path != '/' else '/index.html'))
        body = fs.read(target) if fs.exists(target) and not fs.isdir(target) else '<h1>Not Found</h1>\n'
        ctr['logs'].append(f'{client} - - [{time.strftime("%d/%b/%Y:%H:%M:%S +0000", time.gmtime())}] "GET {path} HTTP/1.1" 200 {len(body)}')
        return body
    return ''


def http_from_container(st, ctr, url):
    m = re.match(r'^(?:https?://)?([\w.-]+)(?::(\d+))?(/.*)?$', url)
    host, port, path = m.group(1), int(m.group(2) or 80), m.group(3) or '/'
    ip = resolve_host(st, ctr, host)
    if not ip:
        return '', 1, f'wget: bad address \'{host}\''
    target = ctr if ip in ('127.0.0.1', ctr.get('ip')) else next(
        (c for c in st['containers'].values() if host in (c['name'], c['id'][:12]) or any(n.get('ip') == ip for n in c.get('networks', {}).values())), None)
    body = serve(st, target, port, path, ctr.get('ip') or '172.17.0.2') if target else None
    if body is None or body == '':
        return '', 1, 'wget: can\'t connect to remote host: Connection refused'
    return body, 0, ''


# ─── Containers ───────────────────────────────────────────────────────────────────────────────────

LONG_RUNNING_CMDS = ('nginx', 'redis-server', 'postgres', 'mysqld', 'httpd', 'httpd-foreground', 'tail -f', 'sleep infinity')


def is_long_running(argv, image):
    """Decides if a command keeps running (a server) or finishes right away."""
    if not argv:
        return False
    joined = ' '.join(argv)
    if argv[0] in ('nginx', 'redis-server', 'postgres', 'mysqld', 'httpd', 'httpd-foreground', 'docker-entrypoint.sh'):
        return True
    if argv[0] == 'sleep':
        try:
            return argv[1] == 'infinity' or float(argv[1]) >= 30
        except (IndexError, ValueError):
            return False
    if 'tail -f' in joined or 'http.server' in joined:
        return True
    if argv[0] in ('python', 'python3', 'node') and len(argv) > 1 and not argv[1].startswith('-') and not argv[1].endswith(('.txt',)):
        return True
    if argv[0] in ('sh', 'bash') and len(argv) >= 3 and argv[1] == '-c':
        return is_long_running(shlex.split(argv[2]), image) if argv[2].strip() else False
    return False


def next_ip(st, net):
    base = st['networks'][net]['subnet'].split('/')[0].rsplit('.', 1)[0]
    used = {c['networks'][net]['ip'] for c in st['containers'].values() if net in c.get('networks', {})}
    for i in range(2, 250):
        ip = f'{base}.{i}'
        if ip not in used:
            return ip
    raise Fail('no free IP addresses', 1)


def container_name_taken(st, name):
    for c in st['containers'].values():
        if c['name'] == name:
            return c
    return None


def random_name(st):
    for _ in range(50):
        n = f'{random.choice(NAME_LEFT)}_{random.choice(NAME_RIGHT)}'
        if not container_name_taken(st, n):
            return n
    return 'container_' + rand_id()[:6]


def parse_port(spec):
    """'8080:80', '127.0.0.1:8080:80/tcp', '80' -> (host_ip, host_port, container_port, proto)"""
    spec, _, proto = spec.partition('/')
    parts = spec.split(':')
    proto = proto or 'tcp'
    try:
        if len(parts) == 1:
            return ('0.0.0.0', int(parts[0]), int(parts[0]), proto)
        if len(parts) == 2:
            return ('0.0.0.0', int(parts[0]), int(parts[1]), proto)
        if len(parts) == 3:
            return (parts[0], int(parts[1]), int(parts[2]), proto)
    except ValueError:
        pass
    raise Fail(f'invalid containerPort: {spec}', 125)


def parse_mount(st, spec):
    parts = spec.split(':')
    if len(parts) == 1:
        # anonymous volume
        return {'type': 'volume', 'name': rand_id(), 'src': '', 'dst': parts[0], 'rw': True}
    src, dst = parts[0], parts[1]
    rw = not (len(parts) > 2 and 'ro' in parts[2].split(','))
    if not dst.startswith('/'):
        raise Fail(f'invalid volume specification: \'{spec}\': invalid mount config for type "volume": invalid mount path: \'{dst}\' mount path must be absolute', 125)
    if src.startswith('/') or src.startswith('.') or src.startswith('~'):
        real = os.path.abspath(os.path.expanduser(src))
        if not os.path.exists(real):
            os.makedirs(real, exist_ok=True)
        return {'type': 'bind', 'name': '', 'src': real, 'dst': dst, 'rw': rw}
    return {'type': 'volume', 'name': src, 'src': '', 'dst': dst, 'rw': rw}


def parse_mount_flag(st, spec):
    kv = dict(x.split('=', 1) if '=' in x else (x, 'true') for x in spec.split(','))
    typ = kv.get('type', 'volume')
    src = kv.get('source') or kv.get('src') or ''
    dst = kv.get('destination') or kv.get('dst') or kv.get('target') or ''
    if not dst:
        raise Fail('invalid argument: mount path must be specified', 125)
    ro = 'readonly' in kv or 'ro' in kv
    if typ == 'bind':
        if not os.path.exists(src):
            raise Fail(f'Error response from daemon: invalid mount config for type "bind": bind source path does not exist: {src}', 125)
        return {'type': 'bind', 'name': '', 'src': os.path.abspath(src), 'dst': dst, 'rw': not ro}
    return {'type': 'volume', 'name': src or rand_id(), 'src': '', 'dst': dst, 'rw': not ro}


def image_cmd(img, cmd_override, entry_override):
    entry = img['config'].get('entrypoint') or []
    if entry_override is not None:
        entry = entry_override
        cmd = cmd_override or []
    else:
        cmd = cmd_override if cmd_override else img['config'].get('cmd') or []
    return entry, cmd


def create_container(st, ref, cmd_args, opts):
    """Creates (does not start) a container. Returns it."""
    iid = ensure_image(st, ref)
    img = st['images'][iid]
    name = last(opts, 'name')
    if name:
        if not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]+', name):
            raise Fail(f'Error response from daemon: Invalid container name ({name}), only [a-zA-Z0-9][a-zA-Z0-9_.-] are allowed', 125)
        other = container_name_taken(st, name)
        if other:
            raise Fail(f'Error response from daemon: Conflict. The container name "/{name}" is already in use by container '
                       f'"{other["id"]}". You have to remove (or rename) that container to be able to reuse that name.', 125)
    else:
        name = random_name(st)

    entry_opt = last(opts, 'entrypoint')
    entry_override = shlex.split(entry_opt) if entry_opt is not None else None
    entry, cmd = image_cmd(img, cmd_args, entry_override)

    env = list(img['config'].get('env', []))
    for f in opts.get('env-file', []):
        try:
            for ln in open(f).read().splitlines():
                if ln.strip() and not ln.startswith('#'):
                    opts.setdefault('env', []).append(ln.strip())
        except OSError:
            raise Fail(f'open {f}: no such file or directory', 125)
    for e in opts.get('env', []):
        if '=' not in e:
            if e in os.environ:
                e = f'{e}={os.environ[e]}'
            else:
                continue
        k = e.split('=', 1)[0]
        env = [x for x in env if not x.startswith(k + '=')] + [e]

    ports = []
    for spec in opts.get('publish', []):
        hip, hp, cp, proto = parse_port(spec)
        ports.append({'ip': hip, 'host': hp, 'container': cp, 'proto': proto})
    if opts.get('publish-all'):
        for ex in img['config'].get('exposed', []):
            cp = int(ex.split('/')[0])
            ports.append({'ip': '0.0.0.0', 'host': 32768 + random.randint(0, 999), 'container': cp, 'proto': 'tcp'})

    mounts = []
    for spec in opts.get('volume', []):
        mounts.append(parse_mount(st, spec))
    for spec in opts.get('mount', []):
        mounts.append(parse_mount_flag(st, spec))
    for v in img['config'].get('volumes', []):
        if not any(m['dst'] == v for m in mounts):
            mounts.append({'type': 'volume', 'name': rand_id(), 'src': '', 'dst': v, 'rw': True})
    for m in mounts:
        if m['type'] == 'volume' and m['name'] not in st['volumes']:
            vol = new_volume(m['name'])
            st['volumes'][m['name']] = vol
            # a new named volume starts with what the image has at that path
            pre = m['dst'].rstrip('/') + '/'
            for path, data in img['fs'].items():
                if path.startswith(pre):
                    vol['files']['/' + path[len(pre):]] = data

    net = last(opts, 'network') or last(opts, 'net') or 'bridge'
    if net.startswith('container:'):
        net = 'bridge'
    if net not in st['networks']:
        raise Fail(f'Error response from daemon: network {net} not found', 125)

    restart = last(opts, 'restart', 'no')
    hostname = last(opts, 'hostname') or rand_id()[:12]
    cid = rand_id()
    if not last(opts, 'hostname'):
        hostname = cid[:12]
    labels = {}
    for l in opts.get('label', []):
        k, _, v = l.partition('=')
        labels[k] = v
    ctr = {
        'id': cid, 'name': name, 'image': ref if re.fullmatch(r'[\w./:-]+', ref) and not re.fullmatch(r'[0-9a-f]{12,64}', ref) else short(iid),
        'image_id': iid, 'entrypoint': entry, 'cmd': cmd, 'env': env, 'ports': ports, 'mounts': mounts,
        'networks': {}, 'status': 'created', 'exit_code': 0, 'created': now(), 'started': 0, 'finished': 0,
        'restart': restart, 'logs': [], 'fs': copy.deepcopy(img['fs']), 'hostname': hostname, 'ip': '',
        'workdir': last(opts, 'workdir') or img['config'].get('workdir') or '', 'labels': {**img['config'].get('labels', {}), **labels},
        'service': img.get('service'), 'exposed': img['config'].get('exposed', []), 'tty': bool(opts.get('tty')),
        'user': last(opts, 'user') or img['config'].get('user') or '', 'os': img.get('os'), 'aliases': [], 'rm': bool(opts.get('rm')),
        'restarts': 0, 'paused': False,
    }
    if ctr['workdir'] and ctr['workdir'] not in ctr['fs']:
        cur = ''
        for part in [x for x in ctr['workdir'].split('/') if x]:
            cur += '/' + part
            ctr['fs'].setdefault(cur, None)
    ctr['pending_net'] = net
    st['containers'][cid] = ctr
    return ctr


def all_cmd(ctr):
    return [x for x in (ctr.get('entrypoint') or []) + (ctr.get('cmd') or [])]


def start_container(st, ctr, foreground=False, out_stream=None):
    """Starts a created or stopped container. Returns (exit_code or None if still running, is_interactive)."""
    for p in ctr['ports']:
        for other in st['containers'].values():
            if other['id'] != ctr['id'] and other['status'] in ('running', 'paused'):
                for q in other['ports']:
                    if q['host'] == p['host'] and q['proto'] == p['proto'] and (q['ip'] == p['ip'] or '0.0.0.0' in (q['ip'], p['ip'])):
                        ctr['status'] = ctr['status'] if ctr['status'] != 'created' else 'created'
                        raise Fail(f'Error response from daemon: driver failed programming external connectivity on endpoint {ctr["name"]} '
                                   f'({rand_id()}): Bind for {p["ip"]}:{p["host"]} failed: port is already allocated', 125)
    net = ctr.pop('pending_net', None) or next(iter(ctr['networks']), 'bridge')
    if net in ('host', 'none'):
        ctr['networks'] = {net: {'ip': '', 'id': st['networks'][net]['id']}}
    elif net not in ctr['networks']:
        ctr['networks'][net] = {'ip': next_ip(st, net), 'id': st['networks'][net]['id']}
    ctr['ip'] = next((n['ip'] for n in ctr['networks'].values() if n['ip']), '')
    ctr['started'] = now()
    ctr['paused'] = False
    argv = all_cmd(ctr)
    if argv and posixpath.basename(argv[0]) == 'docker-entrypoint.sh':
        argv = argv[1:]
    env = dict(e.split('=', 1) for e in ctr['env'] if '=' in e)
    ctr['logs'] = ctr['logs'] if ctr.get('keep_logs') else ctr['logs']

    # What the image does when it starts
    if ctr['image'].split(':')[0].split('/')[-1] == 'hello-world' and argv == ['/hello']:
        ctr['logs'] += HELLO.splitlines()
        return finish(st, ctr, 0)
    if ctr.get('service') == 'postgres' and argv and argv[0] == 'postgres' and not any(k in env for k in ('POSTGRES_PASSWORD', 'POSTGRES_HOST_AUTH_METHOD')):
        ctr['logs'] += ['Error: Database is uninitialized and superuser password is not specified.',
                        '       You must specify POSTGRES_PASSWORD to a non-empty value for the',
                        '       superuser. For example, "-e POSTGRES_PASSWORD=password" on "docker run".', '',
                        '       You may also use "POSTGRES_HOST_AUTH_METHOD=trust" to allow all connections',
                        '       without a password. This is *not* recommended.']
        return finish(st, ctr, 1)
    if ctr.get('service') == 'mysql' and argv and argv[0] == 'mysqld' and not any(k in env for k in ('MYSQL_ROOT_PASSWORD', 'MYSQL_ALLOW_EMPTY_PASSWORD', 'MYSQL_RANDOM_ROOT_PASSWORD')):
        ctr['logs'] += ['[Entrypoint] MySQL Docker Image 8.4.3-1.el9', '[ERROR] [Entrypoint]: Database is uninitialized and password option is not specified',
                        '    You need to specify one of the following as an environment variable:',
                        '    - MYSQL_ROOT_PASSWORD', '    - MYSQL_ALLOW_EMPTY_PASSWORD', '    - MYSQL_RANDOM_ROOT_PASSWORD']
        return finish(st, ctr, 1)

    if argv and argv[0] in ('nginx', 'redis-server', 'postgres', 'mysqld', 'httpd', 'httpd-foreground'):
        ctr['logs'] += service_logs(argv[0], ctr)
        ctr['status'] = 'running'
        return None, False

    interactive_shell = bool(argv) and argv[0].rsplit('/', 1)[-1] in ('sh', 'bash', 'ash') and (len(argv) == 1 or argv[1:] == ['-i'])
    if interactive_shell:
        if foreground and ctr.get('interactive') and ctr.get('tty'):
            ctr['status'] = 'running'
            return None, True
        if foreground and ctr.get('interactive') and not sys.stdin.isatty():
            ctr['status'] = 'running'
            return None, True
        return finish(st, ctr, 0)

    if argv and argv[0].rsplit('/', 1)[-1] in ('python', 'python3', 'node') and len(argv) == 1:
        if foreground and ctr.get('tty'):
            ctr['logs'].append('The interactive Python and Node shells are not available in this simulator.')
        return finish(st, ctr, 0)

    if is_long_running(argv, ctr):
        ctr['status'] = 'running'
        if argv[0] == 'sleep' or 'tail -f' in ' '.join(argv):
            return None, False
        if argv[0] in ('python', 'python3', 'node'):
            ctr['logs'].append(f' * Serving from {argv[1]}' if len(argv) > 1 else '')
            ctr['service'] = ctr.get('service') or 'app'
        return None, False

    lines = []
    sh = Shell(st, ctr, out=lambda s: lines.append(s))
    code = sh.run_line(shlex.join(argv)) if argv else 0
    text = ''.join(lines)
    ctr['logs'] += text.splitlines()
    if hasattr(sys, '_sim_err'):
        pass
    return finish(st, ctr, code)


def finish(st, ctr, code):
    ctr['status'] = 'exited'
    ctr['exit_code'] = code
    ctr['finished'] = now()
    return code, False


HELLO = """
Hello from Docker!
This message shows that your installation appears to be working correctly.

To generate this message, Docker took the following steps:
 1. The Docker client contacted the Docker daemon.
 2. The Docker daemon pulled the "hello-world" image from the Docker Hub.
    (amd64)
 3. The Docker daemon created a new container from that image which runs the
    executable that produces the output you are currently reading.
 4. The Docker daemon streamed that output to the Docker client, which sent it
    to your terminal.

To try something more ambitious, you can run an Ubuntu container with:
 $ docker run -it ubuntu bash

Share images, automate workflows, and more with a free Docker ID:
 https://hub.docker.com/

For more examples and ideas, visit:
 https://docs.docker.com/get-started/
""".strip('\n') + '\n'


def stamp():
    return time.strftime('%Y/%m/%d %H:%M:%S', time.gmtime())


def service_logs(kind, ctr):
    if kind in ('nginx', 'docker-entrypoint.sh') and ctr.get('service') == 'nginx':
        t = stamp()
        return ['/docker-entrypoint.sh: /docker-entrypoint.d/ is not empty, will attempt to perform configuration',
                '/docker-entrypoint.sh: Looking for shell scripts in /docker-entrypoint.d/',
                '/docker-entrypoint.sh: Launching /docker-entrypoint.d/10-listen-on-ipv6-by-default.sh',
                '/docker-entrypoint.sh: Configuration complete; ready for start up',
                f'{t} [notice] 1#1: using the "epoll" event method', f'{t} [notice] 1#1: nginx/1.27.3',
                f'{t} [notice] 1#1: start worker processes', f'{t} [notice] 1#1: start worker process 29']
    if kind in ('httpd', 'httpd-foreground'):
        return ['AH00558: httpd: Could not reliably determine the server\'s fully qualified domain name, using ' + (ctr.get('ip') or '172.17.0.2') + '. Set the \'ServerName\' directive globally to suppress this message',
                '[core:notice] [pid 1] AH00094: Command line: \'httpd -D FOREGROUND\'']
    if kind == 'redis-server':
        return ['1:C 16 Dec 2026 10:00:00.000 * oO0OoO0OoO0Oo Redis is starting oO0OoO0OoO0Oo',
                '1:M 16 Dec 2026 10:00:00.010 * Running mode=standalone, port=6379.',
                '1:M 16 Dec 2026 10:00:00.011 * Server initialized', '1:M 16 Dec 2026 10:00:00.012 * Ready to accept connections tcp']
    if kind == 'postgres':
        return ['The files belonging to this database system will be owned by user "postgres".',
                'PostgreSQL init process complete; ready for start up.',
                f'{stamp()} UTC [1] LOG:  database system is ready to accept connections']
    if kind == 'mysqld':
        return ['[Entrypoint] MySQL Docker Image 8.4.3-1.el9', 'mysqld: ready for connections. Version: \'8.4.3\'  port: 3306']
    return []


def stop_container(st, ctr, code=0):
    if ctr['status'] in ('running', 'paused'):
        ctr['status'] = 'exited'
        ctr['exit_code'] = code
        ctr['finished'] = now()
        ctr['paused'] = False
        if ctr.get('rm'):
            remove_container(st, ctr)


def remove_container(st, ctr, volumes=False):
    st['containers'].pop(ctr['id'], None)
    if volumes:
        for m in ctr['mounts']:
            if m['type'] == 'volume' and not any(m['name'] == mm['name'] for c in st['containers'].values() for mm in c['mounts']):
                st['volumes'].pop(m['name'], None)


def find_container(st, ref):
    ref = ref.lstrip('/')
    for c in st['containers'].values():
        if c['name'] == ref:
            return c
    matches = [c for c in st['containers'].values() if c['id'].startswith(ref)]
    if len(matches) == 1:
        return matches[0]
    if len(matches) > 1:
        raise Fail(f'Error response from daemon: multiple IDs found with provided prefix: {ref}', 1)
    return None


def need_container(st, ref):
    c = find_container(st, ref)
    if not c:
        raise Fail(f'Error response from daemon: No such container: {ref}', 1)
    return c


# ─── Commands ─────────────────────────────────────────────────────────────────────────────────────

RUN_VALUES = {'name', 'publish', 'env', 'volume', 'network', 'restart', 'workdir', 'entrypoint', 'user', 'hostname', 'env-file', 'label',
              'memory', 'cpus', 'mount', 'platform', 'pull', 'add-host', 'cap-add', 'cap-drop', 'health-cmd', 'net', 'dns', 'log-driver',
              'network-alias', 'stop-signal', 'stop-timeout', 'shm-size', 'ulimit', 'pids-limit', 'memory-swap', 'cpu-shares', 'expose', 'tmpfs', 'device', 'group-add'}
RUN_BOOLS = {'detach', 'interactive', 'tty', 'rm', 'init', 'privileged', 'publish-all', 'read-only', 'quiet', 'sig-proxy', 'oom-kill-disable'}
RUN_ALIASES = {'d': 'detach', 'i': 'interactive', 't': 'tty', 'p': 'publish', 'e': 'env', 'v': 'volume', 'w': 'workdir', 'u': 'user',
               'h': 'hostname', 'l': 'label', 'm': 'memory', 'P': 'publish-all', 'q': 'quiet'}


def cmd_run(st, args, create_only=False):
    opts, pos = parse_flags(args, RUN_VALUES, RUN_BOOLS, stop=True, aliases=RUN_ALIASES)
    if not pos:
        raise Fail(f'docker: "{"create" if create_only else "run"}" requires at least 1 argument.\nSee \'docker {"create" if create_only else "run"} --help\'.\n\n'
                   f'Usage:  docker {"create" if create_only else "run"} [OPTIONS] IMAGE [COMMAND] [ARG...]', 125)
    ref, cmd_args = pos[0], pos[1:]
    ctr = create_container(st, ref, cmd_args, opts)
    ctr['interactive'] = bool(opts.get('interactive'))
    ctr['tty'] = bool(opts.get('tty'))
    if create_only:
        print(ctr['id'])
        return 0
    detach = bool(opts.get('detach'))
    try:
        code, interactive = start_container(st, ctr, foreground=not detach)
    except Fail:
        save(st)
        raise
    if detach:
        print(ctr['id'])
        if code is not None and ctr.get('rm'):
            remove_container(st, ctr)
        return 0
    # foreground: show what the container printed
    for ln in ctr['logs']:
        print(ln)
    if code is not None:
        if ctr.get('rm'):
            remove_container(st, ctr)
        return code
    if interactive:
        save(st)
        shell_loop(st, ctr)
        stop_container(st, ctr)
        return 0
    # a server in the foreground: wait for Ctrl-C
    save(st)
    try:
        while True:
            time.sleep(0.5)
            c2 = load()['containers'].get(ctr['id'])
            if not c2 or c2['status'] != 'running':
                break
    except KeyboardInterrupt:
        pass
    fresh = load()
    st.clear()
    st.update(fresh)
    c2 = st['containers'].get(ctr['id'])
    if c2:
        stop_container(st, c2, 0)
    return 0


def shell_loop(st, ctr, cmd_override=None):
    """An interactive shell in a container. State changes are saved after every line."""
    sh = Shell(st, ctr)
    fancy = ctr.get('os') and ctr['os'][1] in ('debian', 'ubuntu') and ctr.get('tty', True)

    def prompt():
        if fancy:
            return f'root@{ctr["hostname"]}:{sh.cwd if sh.cwd != "/root" else "~"}# '
        return f'{sh.cwd} # ' if sh.cwd != '/' else '/ # '

    while True:
        try:
            line = input(prompt() if sys.stdin.isatty() else '')
        except EOFError:
            break
        except KeyboardInterrupt:
            print()
            continue
        if not line.strip():
            continue
        sh.run_line(line)
        sys.stdout.flush()
        if sh.exit_requested is not None:
            break
        save(st)
    save(st)


def cmd_start(st, args):
    opts, pos = parse_flags(args, set(), {'attach', 'interactive', 'a', 'i'}, aliases={'a': 'attach', 'i': 'interactive'})
    if not pos:
        raise Fail('docker: "start" requires at least 1 argument.', 1)
    rc = 0
    for ref in pos:
        try:
            c = need_container(st, ref)
            if c['status'] in ('running',):
                print(c['name'])
                continue
            c['logs'] = c['logs']
            start_container(st, c, foreground=False)
            print(c['name'] if not re.fullmatch(r'[0-9a-f]{12,64}', ref) else ref)
        except Fail as f:
            print(f.msg, file=sys.stderr)
            rc = 1
    if rc:
        print('Error: failed to start containers: ' + ', '.join(pos), file=sys.stderr)
    return rc


def cmd_stop(st, args, kill=False):
    opts, pos = parse_flags(args, {'time', 'signal'}, set(), aliases={'t': 'time', 's': 'signal'})
    if not pos:
        raise Fail(f'docker: "{"kill" if kill else "stop"}" requires at least 1 argument.', 1)
    rc = 0
    for ref in pos:
        try:
            c = need_container(st, ref)
            if kill and c['status'] != 'running':
                raise Fail(f'Error response from daemon: cannot kill container: {ref}: container {c["id"]} is not running', 1)
            stop_container(st, c, 137 if kill else 0)
            print(ref)
        except Fail as f:
            print(f.msg, file=sys.stderr)
            rc = 1
    return rc


def cmd_restart(st, args):
    opts, pos = parse_flags(args, {'time'}, set(), aliases={'t': 'time'})
    rc = 0
    for ref in pos:
        try:
            c = need_container(st, ref)
            stop_container(st, c)
            if ref in st['containers'] or c['id'] in st['containers']:
                start_container(st, c)
                c['restarts'] = c.get('restarts', 0)
            print(ref)
        except Fail as f:
            print(f.msg, file=sys.stderr)
            rc = 1
    return rc


def cmd_pause(st, args, pause=True):
    rc = 0
    for ref in args:
        c = need_container(st, ref)
        if pause:
            if c['status'] != 'running':
                print(f'Error response from daemon: Container {c["id"]} is not running', file=sys.stderr)
                rc = 1
                continue
            c['status'], c['paused'] = 'paused', True
        else:
            if c['status'] != 'paused':
                print(f'Error response from daemon: Container {c["id"]} is not paused', file=sys.stderr)
                rc = 1
                continue
            c['status'], c['paused'] = 'running', False
        print(ref)
    return rc


def cmd_rm(st, args):
    opts, pos = parse_flags(args, set(), {'force', 'volumes', 'link'}, aliases={'f': 'force', 'v': 'volumes', 'l': 'link'})
    if not pos:
        raise Fail('docker: "rm" requires at least 1 argument.\nSee \'docker rm --help\'.', 1)
    rc = 0
    for ref in pos:
        c = find_container(st, ref)
        if not c:
            print(f'Error response from daemon: No such container: {ref}', file=sys.stderr)
            rc = 1
            continue
        if c['status'] in ('running', 'paused') and not opts.get('force'):
            print(f'Error response from daemon: cannot remove container "/{c["name"]}": container is running: stop the container before removing or force remove', file=sys.stderr)
            rc = 1
            continue
        remove_container(st, c, bool(opts.get('volumes')))
        print(ref)
    return rc


def container_row(c):
    status = c['status']
    if status == 'running':
        st_txt = f'Up {ago(c["started"])}'
    elif status == 'paused':
        st_txt = f'Up {ago(c["started"])} (Paused)'
    elif status == 'created':
        st_txt = 'Created'
    else:
        st_txt = f'Exited ({c["exit_code"]}) {ago(c["finished"])} ago'
    ports = []
    if c['status'] in ('running', 'paused'):
        for p in c['ports']:
            if p['ip'] in ('0.0.0.0', ''):
                ports.append(f'0.0.0.0:{p["host"]}->{p["container"]}/{p["proto"]}')
                ports.append(f'[::]:{p["host"]}->{p["container"]}/{p["proto"]}')
            else:
                ports.append(f'{p["ip"]}:{p["host"]}->{p["container"]}/{p["proto"]}')
        shown = {p['container'] for p in c['ports']}
        for ex in c.get('exposed', []):
            if int(ex.split('/')[0]) not in shown:
                ports.append(ex)
    cmd = shlex.join(all_cmd(c)) if all_cmd(c) else ''
    cmd_disp = '"' + (cmd if len(cmd) <= 20 else cmd[:19] + '…') + '"'
    return {
        'ID': short(c['id']), 'Names': c['name'], 'Image': c['image'], 'Command': cmd_disp, 'CreatedAt': iso(c['created']),
        'RunningFor': f'{ago(c["created"])} ago', 'Ports': ', '.join(ports), 'State': status, 'Status': st_txt, 'Size': '0B (virtual 8.83MB)',
        'Labels': ','.join(f'{k}={v}' for k, v in c['labels'].items()), 'Mounts': ','.join(m['name'] or m['src'] for m in c['mounts']),
        'Networks': ','.join(c['networks']) or 'bridge',
    }


def cmd_ps(st, args):
    opts, pos = parse_flags(args, {'format', 'filter', 'last', 'n'}, {'all', 'quiet', 'no-trunc', 'size', 'latest'},
                            aliases={'a': 'all', 'q': 'quiet', 'f': 'filter', 'l': 'latest', 's': 'size'})
    items = sorted(st['containers'].values(), key=lambda c: -c['created'])
    filters = [f.partition('=') for f in opts.get('filter', [])]
    shows_all = bool(opts.get('all')) or any(k in ('status', 'exited') for k, _, _ in filters)
    if not shows_all:
        items = [c for c in items if c['status'] in ('running', 'paused')]
    for k, _, v in filters:
        if k == 'name':
            items = [c for c in items if v in c['name']]
        elif k == 'status':
            items = [c for c in items if c['status'] == v]
        elif k == 'ancestor':
            items = [c for c in items if c['image'].split(':')[0] == v.split(':')[0]]
        elif k == 'id':
            items = [c for c in items if c['id'].startswith(v)]
        elif k == 'label':
            lk, _, lv = v.partition('=')
            items = [c for c in items if lk in c['labels'] and (not lv or c['labels'][lk] == lv)]
        elif k == 'network':
            items = [c for c in items if v in c['networks']]
        elif k == 'volume':
            items = [c for c in items if any(v in (m['name'], m['dst']) for m in c['mounts'])]
        elif k == 'exited':
            items = [c for c in items if c['status'] == 'exited' and str(c['exit_code']) == v]
        else:
            raise Fail(f"Error response from daemon: invalid filter '{k}'", 1)
    if opts.get('latest'):
        items = items[:1]
    if last(opts, 'last') or last(opts, 'n'):
        n = int(last(opts, 'last') or last(opts, 'n'))
        if n > 0:
            items = items[:n]
    rows = [container_row(c) for c in items]
    if opts.get('quiet'):
        for r in rows:
            print(r['ID'])
        return 0
    if last(opts, 'format'):
        print_formatted(last(opts, 'format'), rows, id_header=True)
        return 0
    table([[r['ID'], r['Image'], r['Command'], r['RunningFor'], r['Status'], r['Ports'], r['Names']] for r in rows],
          ['CONTAINER ID', 'IMAGE', 'COMMAND', 'CREATED', 'STATUS', 'PORTS', 'NAMES'])
    return 0


def cmd_logs(st, args):
    opts, pos = parse_flags(args, {'tail', 'since', 'until', 'n'}, {'follow', 'timestamps', 'details'},
                            aliases={'f': 'follow', 't': 'timestamps', 'n': 'tail'})
    if len(pos) != 1:
        raise Fail('docker: "logs" requires exactly 1 argument.\nSee \'docker logs --help\'.', 1)
    c = need_container(st, pos[0])
    lines = c['logs']
    tail = last(opts, 'tail')
    if tail and tail != 'all':
        lines = lines[-int(tail):] if int(tail) > 0 else []
    for ln in lines:
        print(f'{iso(c["started"])} {ln}' if opts.get('timestamps') else ln)
    if opts.get('follow') and c['status'] == 'running':
        save(st)
        shown = len(c['logs'])
        try:
            while True:
                time.sleep(0.5)
                st2 = load()
                c2 = st2['containers'].get(c['id'])
                if not c2 or c2['status'] != 'running':
                    break
                for ln in c2['logs'][shown:]:
                    print(ln)
                    sys.stdout.flush()
                shown = len(c2['logs'])
        except KeyboardInterrupt:
            pass
    return 0


def cmd_exec(st, args):
    opts, pos = parse_flags(args, {'env', 'workdir', 'user'}, {'interactive', 'tty', 'detach', 'privileged'},
                            stop=True, aliases={'i': 'interactive', 't': 'tty', 'd': 'detach', 'e': 'env', 'w': 'workdir', 'u': 'user'})
    if len(pos) < 2:
        raise Fail('docker: "exec" requires at least 2 arguments.\nSee \'docker exec --help\'.', 1)
    c = need_container(st, pos[0])
    if c['status'] == 'paused':
        raise Fail(f'Error response from daemon: Container {c["id"]} is paused, unpause the container before exec', 1)
    if c['status'] != 'running':
        raise Fail(f'Error response from daemon: container {c["id"]} is not running', 1)
    argv = pos[1:]
    for e in opts.get('env', []):
        c['env'] = [x for x in c['env'] if not x.startswith(e.split('=')[0] + '=')] + [e]
    if argv[0].rsplit('/', 1)[-1] in ('sh', 'bash', 'ash') and len(argv) == 1:
        if opts.get('interactive') or opts.get('tty'):
            c['tty'] = bool(opts.get('tty'))
            shell_loop(st, c)
        return 0
    sh = Shell(st, c)
    if last(opts, 'workdir'):
        sh.cwd = last(opts, 'workdir')
    return sh.run_line(shlex.join(argv))


def cmd_inspect(st, args):
    opts, pos = parse_flags(args, {'format', 'type'}, {'size'}, aliases={'f': 'format'})
    if not pos:
        raise Fail('docker: "inspect" requires at least 1 argument.\nSee \'docker inspect --help\'.', 1)
    typ = last(opts, 'type')
    objs, rc = [], 0
    for ref in pos:
        obj = None
        if typ in (None, 'container'):
            c = find_container(st, ref)
            obj = inspect_container(st, c) if c else None
        if obj is None and typ in (None, 'image'):
            iid = find_image(st, ref)
            obj = inspect_image(st, iid) if iid else None
        if obj is None and typ in (None, 'volume') and ref in st['volumes']:
            obj = inspect_volume(st['volumes'][ref])
        if obj is None and typ in (None, 'network'):
            n = find_network(st, ref)
            obj = inspect_network(st, n) if n else None
        if obj is None:
            print(f'Error: No such {typ or "object"}: {ref}', file=sys.stderr)
            rc = 1
        else:
            objs.append(obj)
    fmt = last(opts, 'format')
    if fmt:
        for o in objs:
            print(render(fmt, o))
    elif objs or not rc:
        print(json.dumps(objs, indent=4))
    return rc


def inspect_container(st, c):
    port_b = {}
    for p in c['ports']:
        port_b.setdefault(f'{p["container"]}/{p["proto"]}', []).append({'HostIp': '' if p['ip'] == '0.0.0.0' else p['ip'], 'HostPort': str(p['host'])})
    net_ports = {}
    if c['status'] == 'running':
        for p in c['ports']:
            net_ports.setdefault(f'{p["container"]}/{p["proto"]}', []).append({'HostIp': p['ip'], 'HostPort': str(p['host'])})
    for ex in c.get('exposed', []):
        net_ports.setdefault(ex, None)
    running = c['status'] in ('running', 'paused')
    return {
        'Id': c['id'], 'Created': iso(c['created']), 'Path': (all_cmd(c) or [''])[0], 'Args': all_cmd(c)[1:],
        'State': {'Status': c['status'], 'Running': running, 'Paused': c['status'] == 'paused', 'Restarting': False, 'OOMKilled': False,
                  'Dead': False, 'Pid': 4000 if running else 0, 'ExitCode': c['exit_code'] if not running else 0, 'Error': '',
                  'StartedAt': iso(c['started']) if c['started'] else '0001-01-01T00:00:00Z',
                  'FinishedAt': iso(c['finished']) if c['finished'] else '0001-01-01T00:00:00Z'},
        'Image': 'sha256:' + c['image_id'], 'Name': '/' + c['name'], 'RestartCount': c.get('restarts', 0),
        'HostConfig': {'Binds': [f'{m["src"] or m["name"]}:{m["dst"]}' + ('' if m['rw'] else ':ro') for m in c['mounts']],
                       'NetworkMode': next(iter(c['networks']), c.get('pending_net', 'bridge')) if c['networks'] or c.get('pending_net') else 'bridge',
                       'PortBindings': port_b, 'RestartPolicy': {'Name': c['restart'].split(':')[0], 'MaximumRetryCount': 0}, 'AutoRemove': bool(c.get('rm'))},
        'Mounts': [{'Type': m['type'], 'Name': m['name'], 'Source': m['src'] or f'/var/lib/docker/volumes/{m["name"]}/_data',
                    'Destination': m['dst'], 'Driver': 'local' if m['type'] == 'volume' else '', 'Mode': '', 'RW': m['rw'], 'Propagation': ''} for m in c['mounts']],
        'Config': {'Hostname': c['hostname'], 'User': c.get('user', ''), 'Tty': bool(c.get('tty')), 'OpenStdin': bool(c.get('interactive')),
                   'Env': c['env'], 'Cmd': c['cmd'], 'Image': c['image'], 'WorkingDir': c.get('workdir', ''), 'Entrypoint': c.get('entrypoint') or None,
                   'ExposedPorts': {e: {} for e in c.get('exposed', [])}, 'Labels': c['labels']},
        'NetworkSettings': {'Ports': net_ports, 'IPAddress': c['networks'].get('bridge', {}).get('ip', '') if running else '',
                            'Gateway': '172.17.0.1' if running and 'bridge' in c['networks'] else '',
                            'Networks': {n: {'IPAddress': v['ip'] if running else '', 'Gateway': '', 'NetworkID': v['id'], 'Aliases': [c['hostname']]}
                                         for n, v in c['networks'].items()}},
    }


def inspect_image(st, iid):
    img = st['images'][iid]
    cfg = img['config']
    return {
        'Id': 'sha256:' + iid, 'RepoTags': img['tags'], 'RepoDigests': [], 'Created': iso(img['created']), 'Architecture': 'amd64', 'Os': 'linux',
        'Size': img['size'], 'Author': '',
        'Config': {'Env': cfg['env'], 'Cmd': cfg['cmd'] or None, 'Entrypoint': cfg.get('entrypoint') or None, 'WorkingDir': cfg.get('workdir', ''),
                   'User': cfg.get('user', ''), 'ExposedPorts': {e: {} for e in cfg.get('exposed', [])}, 'Labels': cfg.get('labels') or None,
                   'Volumes': {v: {} for v in cfg.get('volumes', [])} or None},
        'RootFS': {'Type': 'layers', 'Layers': ['sha256:' + hashlib.sha256((iid + str(n)).encode()).hexdigest() for n in range(max(1, len(img['history'])))]},
    }


def inspect_volume(v):
    return {'CreatedAt': iso(v['created']), 'Driver': 'local', 'Labels': v.get('labels') or None, 'Mountpoint': f'/var/lib/docker/volumes/{v["name"]}/_data',
            'Name': v['name'], 'Options': None, 'Scope': 'local'}


def find_network(st, ref):
    if ref in st['networks']:
        return st['networks'][ref]
    for n in st['networks'].values():
        if n['id'].startswith(ref) and len(ref) >= 4:
            return n
    return None


def inspect_network(st, n):
    members = {}
    for c in st['containers'].values():
        if n['name'] in c['networks'] and c['status'] == 'running':
            ip = c['networks'][n['name']]['ip']
            members[c['id']] = {'Name': c['name'], 'EndpointID': hashlib.sha256((c['id'] + n['name']).encode()).hexdigest(),
                                'MacAddress': '02:42:ac:11:00:02', 'IPv4Address': ip + '/16' if ip else '', 'IPv6Address': ''}
    return {'Name': n['name'], 'Id': n['id'], 'Created': iso(n['created']), 'Scope': 'local', 'Driver': n['driver'], 'EnableIPv6': False,
            'IPAM': {'Driver': 'default', 'Options': None, 'Config': [{'Subnet': n['subnet'], 'Gateway': n['subnet'].rsplit('.', 2)[0] + '.0.1'}] if n['subnet'] else []},
            'Internal': False, 'Attachable': False, 'Containers': members, 'Options': {}, 'Labels': n.get('labels', {})}


def cmd_port(st, args):
    if not args:
        raise Fail('docker: "port" requires at least 1 argument.', 1)
    c = need_container(st, args[0])
    ports = [p for p in c['ports'] if len(args) < 2 or str(p['container']) == args[1].split('/')[0]]
    if len(args) > 1 and not ports:
        raise Fail(f'Error: No public port \'{args[1]}\' published for {args[0]}', 1)
    for p in ports:
        prefix = '' if len(args) > 1 else f'{p["container"]}/{p["proto"]} -> '
        print(f'{prefix}{p["ip"]}:{p["host"]}')
        if p['ip'] == '0.0.0.0':
            print(f'{prefix}[::]:{p["host"]}')
    return 0


def cmd_top(st, args):
    c = need_container(st, args[0]) if args else None
    if not c:
        raise Fail('docker: "top" requires at least 1 argument.', 1)
    if c['status'] != 'running':
        raise Fail(f'Error response from daemon: container {c["id"]} is not running', 1)
    print('PID                 USER                TIME                COMMAND')
    print(f'4000                root                0:00                {shlex.join(all_cmd(c))}')
    return 0


def cmd_stats(st, args):
    opts, pos = parse_flags(args, {'format'}, {'no-stream', 'all', 'no-trunc'}, aliases={'a': 'all'})
    items = [c for c in st['containers'].values() if c['status'] == 'running' and (not pos or c['name'] in pos or c['id'][:12] in pos)]
    rows = [[short(c['id']), c['name'], f'{random.uniform(0, 1.5):.2f}%', f'{random.uniform(1, 40):.1f}MiB / 7.6GiB', f'{random.uniform(0, 0.5):.2f}%',
             '1.2kB / 0B', '0B / 0B', random.randint(2, 9)] for c in items]
    table(rows, ['CONTAINER ID', 'NAME', 'CPU %', 'MEM USAGE / LIMIT', 'MEM %', 'NET I/O', 'BLOCK I/O', 'PIDS'])
    return 0


def cmd_rename(st, args):
    if len(args) != 2:
        raise Fail('docker: "rename" requires exactly 2 arguments.', 1)
    c = need_container(st, args[0])
    if container_name_taken(st, args[1]):
        raise Fail(f'Error response from daemon: Conflict. The name "/{args[1]}" is already in use by container "{container_name_taken(st, args[1])["id"]}". '
                   f'You have to remove (or rename) that container to be able to reuse that name.', 1)
    c['name'] = args[1]
    return 0


def cmd_cp(st, args):
    opts, pos = parse_flags(args, set(), {'archive', 'follow-link'}, aliases={'a': 'archive', 'L': 'follow-link'})
    if len(pos) != 2:
        raise Fail('docker: "cp" requires exactly 2 arguments.', 1)
    src, dst = pos
    if ':' in src and not src.startswith(('/', '.')):
        cname, path = src.split(':', 1)
        c = need_container(st, cname)
        fs = FS(st, c)
        if not fs.exists(path) or fs.isdir(path):
            raise Fail(f'Error response from daemon: Could not find the file {path} in container {cname}', 1)
        target = dst if not os.path.isdir(dst) else os.path.join(dst, posixpath.basename(path))
        with open(target, 'w') as f:
            f.write(fs.read(path))
    elif ':' in dst and not dst.startswith(('/', '.')):
        cname, path = dst.split(':', 1)
        c = need_container(st, cname)
        fs = FS(st, c)
        if not os.path.isfile(src):
            raise Fail(f'lstat {src}: no such file or directory', 1)
        if fs.isdir(path):
            path = posixpath.join(path, os.path.basename(src))
        with open(src, errors='replace') as f:
            fs.write(path, f.read())
    else:
        raise Fail('must specify at least one container source', 1)
    return 0


def cmd_commit(st, args):
    opts, pos = parse_flags(args, {'message', 'author', 'change'}, {'pause'}, aliases={'m': 'message', 'a': 'author', 'c': 'change', 'p': 'pause'})
    if not pos:
        raise Fail('docker: "commit" requires at least 1 argument.', 1)
    c = need_container(st, pos[0])
    base = st['images'][c['image_id']]
    iid = rand_id()
    img = copy.deepcopy(base)
    img.update({'id': iid, 'tags': [], 'created': now(), 'fs': copy.deepcopy(c['fs']), 'size': base['size'] + 1024 * (len(c['fs']) % 50 + 1)})
    img['history'] = base['history'] + [last(opts, 'message') or 'docker commit']
    img['config']['env'] = c['env']
    st['images'][iid] = img
    if len(pos) > 1:
        retag(st, iid, pos[1])
    print('sha256:' + iid)
    return 0


def retag(st, iid, ref):
    repo, tag = split_ref(ref)
    full = ref_str(repo, tag)
    for other in st['images'].values():
        if full in other['tags']:
            other['tags'].remove(full)
    if full not in st['images'][iid]['tags']:
        st['images'][iid]['tags'].append(full)


def cmd_tag(st, args):
    if len(args) != 2:
        raise Fail('docker: "tag" requires exactly 2 arguments.\nSee \'docker tag --help\'.', 1)
    iid = find_image(st, args[0])
    if not iid:
        raise Fail(f'Error response from daemon: No such image: {args[0]}', 1)
    retag(st, iid, args[1])
    return 0


def cmd_pull(st, args):
    opts, pos = parse_flags(args, {'platform'}, {'quiet', 'all-tags'}, aliases={'q': 'quiet', 'a': 'all-tags'})
    if len(pos) != 1:
        raise Fail('docker: "pull" requires exactly 1 argument.\nSee \'docker pull --help\'.\n\nUsage:  docker pull [OPTIONS] NAME[:TAG|@DIGEST]', 1)
    do_pull(st, pos[0], bool(opts.get('quiet')))
    return 0


def image_row(img, repo, tag):
    return {'Repository': repo, 'Tag': tag, 'ID': short(img['id']), 'CreatedSince': f'{ago(img["created"])} ago', 'CreatedAt': iso(img['created']),
            'Size': size_str(img['size']), 'Digest': '<none>'}


def cmd_images(st, args):
    opts, pos = parse_flags(args, {'format', 'filter'}, {'all', 'quiet', 'no-trunc', 'digests'}, aliases={'a': 'all', 'q': 'quiet', 'f': 'filter'})
    rows = []
    for img in sorted(st['images'].values(), key=lambda i: -i['created']):
        if img['tags']:
            for t in img['tags']:
                repo, _, tag = t.rpartition(':')
                rows.append((img, image_row(img, repo, tag)))
        else:
            rows.append((img, image_row(img, '<none>', '<none>')))
    for flt in opts.get('filter', []):
        k, _, v = flt.partition('=')
        if k == 'dangling':
            rows = [r for r in rows if (r[1]['Repository'] == '<none>') == (v == 'true')]
        elif k == 'reference':
            rows = [r for r in rows if fnmatch.fnmatch(f'{r[1]["Repository"]}:{r[1]["Tag"]}', v if ':' in v else v + ':*')]
    if not opts.get('all'):
        rows = [r for r in rows if r[1]['Repository'] != '<none>' or True]
    if pos:
        want = pos[0]
        rows = [r for r in rows if want in (r[1]['Repository'], f'{r[1]["Repository"]}:{r[1]["Tag"]}')]
    rows = [r[1] for r in rows]
    if opts.get('quiet'):
        for r in rows:
            print(r['ID'])
    elif last(opts, 'format'):
        print_formatted(last(opts, 'format'), rows)
    else:
        table([[r['Repository'], r['Tag'], r['ID'], r['CreatedSince'], r['Size']] for r in rows], ['REPOSITORY', 'TAG', 'IMAGE ID', 'CREATED', 'SIZE'])
    return 0


def cmd_rmi(st, args):
    opts, pos = parse_flags(args, set(), {'force', 'no-prune'}, aliases={'f': 'force'})
    if not pos:
        raise Fail('docker: "rmi" requires at least 1 argument.\nSee \'docker rmi --help\'.', 1)
    rc = 0
    for ref in pos:
        iid = find_image(st, ref)
        if not iid:
            print(f'Error response from daemon: No such image: {ref}', file=sys.stderr)
            rc = 1
            continue
        img = st['images'][iid]
        users = [c for c in st['containers'].values() if c['image_id'] == iid]
        is_tag = not re.fullmatch(r'(sha256:)?[0-9a-f]{4,64}', ref)
        if is_tag and len(img['tags']) > 1:
            repo, tag = split_ref(ref)
            img['tags'].remove(ref_str(repo, tag))
            print(f'Untagged: {ref_str(repo, tag)}')
            continue
        if users and not opts.get('force'):
            c = users[0]
            print(f'Error response from daemon: conflict: unable to remove repository reference "{ref}" (must force) - container {short(c["id"])} is using its referenced image {short(iid)}',
                  file=sys.stderr)
            rc = 1
            continue
        for t in list(img['tags']):
            print(f'Untagged: {t}')
        print(f'Deleted: sha256:{iid}')
        del st['images'][iid]
    return rc


def cmd_history(st, args):
    iid = find_image(st, args[0]) if args else None
    if not iid:
        raise Fail(f'Error response from daemon: No such image: {args[0] if args else ""}', 1)
    img = st['images'][iid]
    rows = [[short(iid) if n == len(img['history']) - 1 else '<missing>', f'{ago(img["created"])} ago', h[:45], '0B'] for n, h in reversed(list(enumerate(img['history'])))]
    table(rows, ['IMAGE', 'CREATED', 'CREATED BY', 'SIZE'])
    return 0


# ─── docker build ─────────────────────────────────────────────────────────────────────────────────

def parse_dockerfile(text):
    lines, buf = [], ''
    for raw in text.splitlines():
        s = raw.rstrip()
        if not buf and (not s.strip() or s.lstrip().startswith('#')):
            continue
        if s.endswith('\\'):
            buf += s[:-1] + ' '
            continue
        lines.append(buf + s)
        buf = ''
    if buf:
        lines.append(buf)
    out = []
    for n, ln in enumerate(lines, 1):
        ins, _, rest = ln.strip().partition(' ')
        out.append((n, ins.upper(), rest.strip()))
    return out


def json_or_shell(rest):
    rest = rest.strip()
    if rest.startswith('['):
        try:
            v = json.loads(rest)
            if isinstance(v, list):
                return [str(x) for x in v], False
        except ValueError:
            pass
    return rest, True


def cmd_build(st, args):
    opts, pos = parse_flags(args, {'tag', 'file', 'build-arg', 'target', 'platform', 'progress', 'label'}, {'quiet', 'no-cache', 'pull', 'rm'},
                            aliases={'t': 'tag', 'f': 'file', 'q': 'quiet'})
    if len(pos) != 1:
        raise Fail('docker: \'docker buildx build\' requires 1 argument\n\nUsage:  docker buildx build [OPTIONS] PATH | URL | -\n\nStart a build', 1)
    ctx = pos[0]
    iid = build_image(st, ctx, last(opts, 'file'), opts.get('tag', []), opts.get('build-arg', []), bool(opts.get('quiet')), last(opts, 'target'))
    if opts.get('quiet'):
        print('sha256:' + iid)
    return 0


def build_image(st, ctx, dockerfile, tags, build_args, quiet=False, target=None, log=None):
    started = time.time()
    emit = (lambda s: None) if quiet else (lambda s: print(s, file=sys.stderr))
    if not os.path.isdir(ctx):
        raise Fail(f'ERROR: unable to prepare context: path "{ctx}" not found', 1)
    dfpath = dockerfile if dockerfile else os.path.join(ctx, 'Dockerfile')
    if dockerfile and not os.path.isabs(dockerfile) and not os.path.exists(dockerfile):
        dfpath = os.path.join(ctx, dockerfile)
    if not os.path.isfile(dfpath):
        raise Fail(f'ERROR: failed to solve: failed to read dockerfile: open {os.path.basename(dfpath)}: no such file or directory', 1)
    with open(dfpath, errors='replace') as f:
        ins_list = parse_dockerfile(f.read())
    if not ins_list:
        raise Fail('ERROR: failed to solve: the Dockerfile cannot be empty', 1)
    known = {'FROM', 'RUN', 'CMD', 'ENTRYPOINT', 'COPY', 'ADD', 'ENV', 'ARG', 'WORKDIR', 'EXPOSE', 'USER', 'LABEL', 'VOLUME', 'HEALTHCHECK',
             'SHELL', 'STOPSIGNAL', 'ONBUILD', 'MAINTAINER'}
    for n, ins, rest in ins_list:
        if ins not in known:
            raise Fail(f'ERROR: failed to solve: dockerfile parse error on line {n}: unknown instruction: {ins}', 1)
    first = next((i for i in ins_list if i[1] != 'ARG'), None)
    if not first or first[1] != 'FROM':
        raise Fail('ERROR: failed to solve: no build stage in current context', 1)

    steps = [i for i in ins_list if i[1] not in ('FROM', 'ARG', 'ENV', 'LABEL', 'EXPOSE', 'USER', 'CMD', 'ENTRYPOINT', 'VOLUME', 'WORKDIR', 'HEALTHCHECK', 'SHELL',
                                                  'STOPSIGNAL', 'MAINTAINER', 'ONBUILD') or i[1] in ('WORKDIR', 'FROM')]
    total = len(steps)
    emit(f'[+] Building {random.uniform(0.3, 1.4):.1f}s ({total + 4}/{total + 4}) FINISHED')
    emit(' => [internal] load build definition from ' + os.path.basename(dfpath))
    emit(f' => => transferring dockerfile: {os.path.getsize(dfpath)}B')
    emit(' => [internal] load metadata for docker.io/library/' + (split_ref(first[2].split()[0])[0] if first[2].split() else ''))
    emit(' => [internal] load .dockerignore')

    args_vals = {}
    for b in build_args:
        k, _, v = b.partition('=')
        args_vals[k] = v
    stages = {}
    cur = None
    step_no = 0
    cfg = None
    stage_index = 0
    final_stage = None
    stage_list = [i for i in ins_list if i[1] == 'FROM']
    stage_total = len(stage_list)
    for n, ins, rest in ins_list:
        if ins == 'ARG':
            k, _, v = rest.partition('=')
            args_vals.setdefault(k.strip(), v.strip().strip('"\''))
            continue
        if ins == 'FROM':
            words = [w for w in rest.split() if not w.startswith('--')]
            if not words:
                raise Fail(f'ERROR: failed to solve: dockerfile parse error on line {n}: FROM requires either one or three arguments', 1)
            ref = re.sub(r'\$\{?(\w+)\}?', lambda m: args_vals.get(m.group(1), ''), words[0])
            alias = words[2] if len(words) >= 3 and words[1].upper() == 'AS' else None
            stage_index += 1
            step_no = 0
            if ref in stages:
                base = stages[ref]
                cur = {'fs': copy.deepcopy(base['fs']), 'env': list(base['env']), 'cmd': base['cmd'], 'entry': base['entry'], 'workdir': base['workdir'],
                       'exposed': list(base['exposed']), 'user': base['user'], 'labels': dict(base['labels']), 'volumes': list(base['volumes']),
                       'os': base['os'], 'service': base['service'], 'size': base['size'], 'history': list(base['history']), 'shell': True}
            else:
                try:
                    biid = find_image(st, ref)
                    if not biid:
                        r, t = split_ref(ref)
                        if r not in CATALOG:
                            raise Fail(f'ERROR: failed to solve: {ref}: failed to resolve source metadata for docker.io/library/{r}:{t}: '
                                       f'docker.io/library/{r}:{t}: not found', 1)
                        if t not in CATALOG[r]['tags']:
                            raise Fail(f'ERROR: failed to solve: {r}:{t}: failed to resolve source metadata for docker.io/library/{r}:{t}: docker.io/library/{r}:{t}: not found', 1)
                        biid = make_base_image(st, r, t)
                        st['images'][biid]['tags'].append(ref_str(r, t))
                except Fail:
                    raise
                b = st['images'][biid]
                cur = {'fs': copy.deepcopy(b['fs']), 'env': list(b['config']['env']), 'cmd': b['config']['cmd'], 'entry': b['config'].get('entrypoint') or [],
                       'workdir': b['config'].get('workdir', ''), 'exposed': list(b['config'].get('exposed', [])), 'user': b['config'].get('user', ''),
                       'labels': dict(b['config'].get('labels', {})), 'volumes': list(b['config'].get('volumes', [])), 'os': b.get('os'), 'service': b.get('service'),
                       'size': b['size'], 'history': list(b['history']), 'shell': True}
            if alias:
                stages[alias] = cur
            stages[str(stage_index - 1)] = cur
            final_stage = cur
            shown = ref if ref in stages else f'docker.io/library/{split_ref(ref)[0]}:{split_ref(ref)[1]}'
            step_no = 1
            emit(f' => [{step_no}/{total}] FROM {shown}')
            if target and alias == target:
                break
            continue
        if cur is None:
            continue
        label = f'[{step_no + 1}/{max(1, total)}]'
        if ins == 'ENV':
            pairs = re.findall(r'(\w+)=("[^"]*"|\'[^\']*\'|\S+)', rest) or [tuple(rest.split(None, 1))] if rest else []
            for k, v in pairs:
                v = v.strip('"\'')
                cur['env'] = [e for e in cur['env'] if not e.startswith(k + '=')] + [f'{k}={v}']
        elif ins == 'WORKDIR':
            wd = re.sub(r'\$\{?(\w+)\}?', lambda m: dict(e.split('=', 1) for e in cur['env'] if '=' in e).get(m.group(1), ''), rest)
            wd = wd if wd.startswith('/') else posixpath.join(cur['workdir'] or '/', wd)
            part = ''
            for seg in [x for x in wd.split('/') if x]:
                part += '/' + seg
                cur['fs'].setdefault(part, None)
            cur['workdir'] = posixpath.normpath(wd)
            step_no += 1
            emit(f' => {label} WORKDIR {rest}')
        elif ins == 'EXPOSE':
            for p in rest.split():
                cur['exposed'].append(p if '/' in p else p + '/tcp')
        elif ins == 'USER':
            cur['user'] = rest
        elif ins == 'LABEL':
            for k, v in re.findall(r'([\w.-]+)=("[^"]*"|\S+)', rest):
                cur['labels'][k] = v.strip('"')
        elif ins == 'VOLUME':
            v, _ = json_or_shell(rest)
            cur['volumes'] += v if isinstance(v, list) else rest.split()
        elif ins == 'CMD':
            v, shell_form = json_or_shell(rest)
            cur['cmd'] = ['/bin/sh', '-c', v] if shell_form else v
        elif ins == 'ENTRYPOINT':
            v, shell_form = json_or_shell(rest)
            cur['entry'] = ['/bin/sh', '-c', v] if shell_form else v
            cur['cmd'] = cur['cmd'] if False else []
        elif ins in ('COPY', 'ADD'):
            words = shlex.split(rest) if not rest.startswith('[') else json.loads(rest)
            from_stage = None
            words2 = []
            for w in words:
                if w.startswith('--from='):
                    from_stage = w[7:]
                elif w.startswith('--'):
                    continue
                else:
                    words2.append(w)
            if len(words2) < 2:
                raise Fail(f'ERROR: failed to solve: dockerfile parse error on line {n}: {ins} requires at least two arguments', 1)
            srcs, dst = words2[:-1], words2[-1]
            base_dir = cur['workdir'] or '/'
            dst_abs = dst if dst.startswith('/') else posixpath.join(base_dir, dst)
            many = len(srcs) > 1 or dst.endswith('/')
            step_no += 1
            emit(f' => {label} {ins} {rest}')
            for s in srcs:
                if from_stage is not None:
                    src_stage = stages.get(from_stage)
                    if not src_stage:
                        raise Fail(f'ERROR: failed to solve: failed to resolve source {from_stage}', 1)
                    sp = posixpath.normpath(s if s.startswith('/') else '/' + s)
                    if sp not in src_stage['fs']:
                        raise Fail(f'ERROR: failed to solve: failed to compute cache key: failed to calculate checksum of ref: "{sp}": not found', 1)
                    copy_tree_fake(src_stage['fs'], sp, cur['fs'], dst_abs, many)
                    continue
                matches = globmod.glob(os.path.join(ctx, s.lstrip('/'))) if any(ch in s for ch in '*?[') else [os.path.join(ctx, s.lstrip('/'))]
                matches = [m for m in matches if os.path.exists(m)]
                if not matches:
                    raise Fail(f'ERROR: failed to solve: failed to compute cache key: failed to calculate checksum of ref {rand_id()[:16]}::{rand_id()[:16]}: "/{s.lstrip("/")}": not found', 1)
                for m in matches:
                    copy_host_to_fake(m, cur['fs'], dst_abs, many or len(matches) > 1, whole_dir=os.path.isdir(m))
            cur['size'] += 4096
        elif ins == 'RUN':
            v, shell_form = json_or_shell(rest)
            cmdline = v if shell_form else shlex.join(v)
            step_no += 1
            emit(f' => {label} RUN {rest}')
            fake = {'id': 'build', 'name': 'build', 'hostname': 'build', 'env': cur['env'], 'fs': cur['fs'], 'mounts': [], 'workdir': cur['workdir'] or '/',
                    'networks': {}, 'status': 'running', 'logs': []}
            lines = []
            sh = Shell(st, fake, out=lambda s: lines.append(s))
            errs = []
            old_err = sys.stderr
            code = sh.run_line(cmdline)
            if code != 0:
                raise Fail(f'ERROR: failed to solve: process "/bin/sh -c {cmdline}" did not complete successfully: exit code: {code}', 1)
            for ln in ''.join(lines).splitlines():
                emit(f' => => # {ln}')
            cur['size'] += 2048
        cur['history'].append(f'{ins} {rest}'[:60])

    if final_stage is None:
        raise Fail('ERROR: failed to solve: no build stage in current context', 1)
    f = final_stage
    iid = rand_id()
    st['images'][iid] = {
        'id': iid, 'tags': [], 'created': now(), 'size': f['size'], 'os': f['os'], 'service': f['service'],
        'config': {'env': f['env'], 'cmd': f['cmd'], 'entrypoint': f['entry'], 'exposed': sorted(set(f['exposed'])), 'workdir': f['workdir'],
                   'user': f['user'], 'labels': f['labels'], 'volumes': f['volumes']},
        'fs': f['fs'], 'history': f['history'],
    }
    names = []
    for t in tags:
        retag(st, iid, t)
        r, tg = split_ref(t)
        names.append(ref_str(r, tg))
    emit(' => exporting to image')
    emit(' => => exporting layers')
    emit(f' => => writing image sha256:{iid[:64]}')
    for nme in names:
        emit(f' => => naming to docker.io/library/{nme}')
    if log is not None:
        log.append(iid)
    return iid


def copy_host_to_fake(src, fs, dst, many, whole_dir=False):
    if os.path.isdir(src):
        target = dst
        fs.setdefault(target, None)
        for root, dirs, files in os.walk(src):
            rel = os.path.relpath(root, src)
            base = target if rel == '.' else posixpath.join(target, rel.replace(os.sep, '/'))
            fs.setdefault(base, None)
            for fn in files:
                with open(os.path.join(root, fn), errors='replace') as fh:
                    fs[posixpath.join(base, fn)] = fh.read()
        return
    name = os.path.basename(src)
    target = posixpath.join(dst, name) if many or dst.endswith('/') or (dst in fs and fs[dst] is None) else dst
    parent = posixpath.dirname(target)
    part = ''
    for seg in [x for x in parent.split('/') if x]:
        part += '/' + seg
        fs.setdefault(part, None)
    with open(src, errors='replace') as fh:
        fs[target] = fh.read()


def copy_tree_fake(src_fs, src, dst_fs, dst, many):
    if src_fs.get(src, '') is None:
        for k, v in list(src_fs.items()):
            if k == src or k.startswith(src.rstrip('/') + '/'):
                dst_fs[posixpath.join(dst, k[len(src):].lstrip('/')) if k != src else dst] = v
    else:
        target = posixpath.join(dst, posixpath.basename(src)) if many or dst_fs.get(dst, '') is None else dst
        dst_fs[target] = src_fs[src]


# ─── volume / network / system ────────────────────────────────────────────────────────────────────

def cmd_volume(st, args):
    if not args:
        raise Fail('Usage:  docker volume COMMAND\n\nManage volumes\n\nCommands:\n  create      Create a volume\n  inspect     Display detailed information on one or more volumes\n'
                   '  ls          List volumes\n  prune       Remove unused local volumes\n  rm          Remove one or more volumes', 0)
    sub, rest = args[0], args[1:]
    if sub == 'create':
        opts, pos = parse_flags(rest, {'driver', 'label', 'opt'}, set(), aliases={'d': 'driver', 'o': 'opt'})
        name = pos[0] if pos else rand_id()
        if name not in st['volumes']:
            st['volumes'][name] = new_volume(name, dict(l.split('=', 1) for l in opts.get('label', []) if '=' in l))
        print(name)
        return 0
    if sub in ('ls', 'list'):
        opts, _ = parse_flags(rest, {'format', 'filter'}, {'quiet'}, aliases={'q': 'quiet', 'f': 'filter'})
        names = sorted(st['volumes'])
        for flt in opts.get('filter', []):
            k, _, v = flt.partition('=')
            if k == 'dangling':
                used = {m['name'] for c in st['containers'].values() for m in c['mounts']}
                names = [n for n in names if (n not in used) == (v == 'true')]
            elif k == 'name':
                names = [n for n in names if v in n]
        if opts.get('quiet'):
            for n in names:
                print(n)
        elif last(opts, 'format'):
            print_formatted(last(opts, 'format'), [{'Name': n, 'Driver': 'local', 'Mountpoint': f'/var/lib/docker/volumes/{n}/_data', 'Scope': 'local'} for n in names])
        else:
            table([['local', n] for n in names], ['DRIVER', 'VOLUME NAME'])
        return 0
    if sub == 'inspect':
        return cmd_inspect(st, ['--type', 'volume'] + rest)
    if sub in ('rm', 'remove'):
        opts, pos = parse_flags(rest, set(), {'force'}, aliases={'f': 'force'})
        rc = 0
        for n in pos:
            if n not in st['volumes']:
                print(f'Error response from daemon: get {n}: no such volume', file=sys.stderr)
                rc = 1
                continue
            users = [c for c in st['containers'].values() if any(m['name'] == n for m in c['mounts'])]
            if users:
                print(f'Error response from daemon: remove {n}: volume is in use - [{users[0]["id"]}]', file=sys.stderr)
                rc = 1
                continue
            del st['volumes'][n]
            print(n)
        return rc
    if sub == 'prune':
        opts, _ = parse_flags(rest, {'filter'}, {'force', 'all'}, aliases={'f': 'force', 'a': 'all'})
        used = {m['name'] for c in st['containers'].values() for m in c['mounts']}
        gone = [n for n in sorted(st['volumes']) if n not in used]
        if not opts.get('force'):
            print('WARNING! This will remove anonymous local volumes not used by at least one container.\nAre you sure you want to continue? [y/N] ', end='')
            if sys.stdin.readline().strip().lower() not in ('y', 'yes'):
                print('Total reclaimed space: 0B')
                return 1
        print('Deleted Volumes:')
        for n in gone:
            del st['volumes'][n]
            print(n)
        print('\nTotal reclaimed space: 0B')
        return 0
    raise Fail(f'docker volume: \'{sub}\' is not a docker command.\nSee \'docker volume --help\'', 1)


def cmd_network(st, args):
    if not args:
        raise Fail('Usage:  docker network COMMAND\n\nManage networks\n\nCommands:\n  connect     Connect a container to a network\n  create      Create a network\n'
                   '  disconnect  Disconnect a container from a network\n  inspect     Display detailed information on one or more networks\n  ls          List networks\n'
                   '  prune       Remove all unused networks\n  rm          Remove one or more networks', 0)
    sub, rest = args[0], args[1:]
    if sub == 'create':
        opts, pos = parse_flags(rest, {'driver', 'subnet', 'label', 'gateway', 'opt'}, {'internal', 'attachable'}, aliases={'d': 'driver', 'o': 'opt'})
        if not pos:
            raise Fail('docker: "network create" requires exactly 1 argument.', 1)
        name = pos[0]
        if name in st['networks']:
            raise Fail(f'Error response from daemon: network with name {name} already exists', 1)
        st['netseq'] = st.get('netseq', 17) + 1
        subnet = last(opts, 'subnet') or f'172.{st["netseq"]}.0.0/16'
        nid = rand_id()
        st['networks'][name] = {'id': nid, 'name': name, 'driver': last(opts, 'driver') or 'bridge', 'subnet': subnet, 'created': now(),
                                'labels': dict(l.split('=', 1) for l in opts.get('label', []) if '=' in l)}
        print(nid)
        return 0
    if sub in ('ls', 'list'):
        opts, _ = parse_flags(rest, {'format', 'filter'}, {'quiet', 'no-trunc'}, aliases={'q': 'quiet', 'f': 'filter'})
        nets = sorted(st['networks'].values(), key=lambda n: n['name'])
        for flt in opts.get('filter', []):
            k, _, v = flt.partition('=')
            if k == 'name':
                nets = [n for n in nets if v in n['name']]
            elif k == 'driver':
                nets = [n for n in nets if n['driver'] == v]
        if opts.get('quiet'):
            for n in nets:
                print(short(n['id']))
        elif last(opts, 'format'):
            print_formatted(last(opts, 'format'), [{'ID': short(n['id']), 'Name': n['name'], 'Driver': n['driver'], 'Scope': 'local'} for n in nets])
        else:
            table([[short(n['id']), n['name'], n['driver'], 'local'] for n in nets], ['NETWORK ID', 'NAME', 'DRIVER', 'SCOPE'])
        return 0
    if sub == 'inspect':
        return cmd_inspect(st, ['--type', 'network'] + rest)
    if sub in ('rm', 'remove'):
        rc = 0
        for ref in [x for x in rest if not x.startswith('-')]:
            n = find_network(st, ref)
            if not n:
                print(f'Error response from daemon: network {ref} not found', file=sys.stderr)
                rc = 1
                continue
            if n.get('builtin'):
                print(f'Error response from daemon: {n["name"]} is a pre-defined network and cannot be removed', file=sys.stderr)
                rc = 1
                continue
            users = [c for c in st['containers'].values() if n['name'] in c['networks']]
            if users:
                print(f'Error response from daemon: error while removing network: network {n["name"]} id {n["id"]} has active endpoints', file=sys.stderr)
                rc = 1
                continue
            del st['networks'][n['name']]
            print(ref)
        return rc
    if sub in ('connect', 'disconnect'):
        opts, pos = parse_flags(rest, {'alias', 'ip'}, {'force'}, aliases={'f': 'force'})
        if len(pos) != 2:
            raise Fail(f'docker: "network {sub}" requires exactly 2 arguments.', 1)
        n = find_network(st, pos[0])
        if not n:
            raise Fail(f'Error response from daemon: network {pos[0]} not found', 1)
        c = need_container(st, pos[1])
        if sub == 'connect':
            if n['name'] in c['networks']:
                raise Fail(f'Error response from daemon: endpoint with name {c["name"]} already exists in network {n["name"]}', 1)
            c['networks'][n['name']] = {'ip': next_ip(st, n['name']) if c['status'] == 'running' else '', 'id': n['id']}
            if opts.get('alias'):
                c.setdefault('aliases', []).extend(opts['alias'])
        else:
            if n['name'] not in c['networks']:
                raise Fail(f'Error response from daemon: container {c["id"]} is not connected to network {n["name"]}', 1)
            del c['networks'][n['name']]
        return 0
    if sub == 'prune':
        opts, _ = parse_flags(rest, {'filter'}, {'force'}, aliases={'f': 'force'})
        print('Deleted Networks:')
        for name in sorted(st['networks']):
            n = st['networks'][name]
            if not n.get('builtin') and not any(name in c['networks'] for c in st['containers'].values()):
                del st['networks'][name]
                print(name)
        return 0
    raise Fail(f'docker network: \'{sub}\' is not a docker command.\nSee \'docker network --help\'', 1)


def prune_containers(st):
    gone = [c for c in st['containers'].values() if c['status'] in ('exited', 'created')]
    for c in gone:
        remove_container(st, c)
    return gone


def prune_images(st, all_images=False):
    used = {c['image_id'] for c in st['containers'].values()}
    freed = 0
    gone = []
    for iid, img in list(st['images'].items()):
        if iid in used:
            continue
        if img['tags'] and not all_images:
            continue
        gone.append(img)
        freed += img['size']
        del st['images'][iid]
    return gone, freed


def cmd_prune(st, kind, args):
    opts, _ = parse_flags(args, {'filter'}, {'force', 'all', 'volumes'}, aliases={'f': 'force', 'a': 'all'})
    if not opts.get('force'):
        what = {'container': 'all stopped containers', 'image': 'all dangling images', 'system': 'all stopped containers, networks not used by at least one container, '
                                                                                                'all dangling images and unused build cache'}[kind]
        print(f'WARNING! This will remove {what}.\nAre you sure you want to continue? [y/N] ', end='')
        sys.stdout.flush()
        if sys.stdin.readline().strip().lower() not in ('y', 'yes'):
            print('Total reclaimed space: 0B')
            return 1
    if kind in ('container', 'system'):
        gone = prune_containers(st)
        print('Deleted Containers:')
        for c in gone:
            print(c['id'])
    if kind in ('system',):
        print('Deleted Networks:')
        for name in sorted(st['networks']):
            n = st['networks'][name]
            if not n.get('builtin') and not any(name in c['networks'] for c in st['containers'].values()):
                del st['networks'][name]
                print(name)
    if kind in ('image', 'system'):
        gone, freed = prune_images(st, bool(opts.get('all')))
        print('Deleted Images:')
        for img in gone:
            print(f'deleted: sha256:{img["id"]}')
        print(f'\nTotal reclaimed space: {size_str(freed)}')
    if kind == 'system' and opts.get('volumes'):
        used = {m['name'] for c in st['containers'].values() for m in c['mounts']}
        print('Deleted Volumes:')
        for n in sorted(st['volumes']):
            if n not in used:
                del st['volumes'][n]
                print(n)
    if kind == 'container':
        print('\nTotal reclaimed space: 0B')
    return 0


def cmd_system(st, args):
    sub = args[0] if args else ''
    if sub == 'prune':
        return cmd_prune(st, 'system', args[1:])
    if sub == 'df':
        running = sum(1 for c in st['containers'].values() if c['status'] == 'running')
        imgs = list(st['images'].values())
        table([['Images', len(imgs), len({c['image_id'] for c in st['containers'].values()}), size_str(sum(i['size'] for i in imgs)), '0B'],
               ['Containers', len(st['containers']), running, '0B', '0B'],
               ['Local Volumes', len(st['volumes']), len({m['name'] for c in st['containers'].values() for m in c['mounts']}), '0B', '0B']],
              ['TYPE', 'TOTAL', 'ACTIVE', 'SIZE', 'RECLAIMABLE'])
        return 0
    if sub == 'info':
        return cmd_info(st, [])
    raise Fail(f'docker system: \'{sub}\' is not a docker command.\nSee \'docker system --help\'', 1)


def cmd_info(st, args):
    run = sum(1 for c in st['containers'].values() if c['status'] == 'running')
    print(f'Client:\n Version:    {SERVER_VERSION}\n Context:    default\n\nServer:\n Containers: {len(st["containers"])}\n  Running: {run}\n'
          f'  Paused: {sum(1 for c in st["containers"].values() if c["status"] == "paused")}\n  Stopped: {sum(1 for c in st["containers"].values() if c["status"] in ("exited", "created"))}\n'
          f' Images: {len(st["images"])}\n Server Version: {SERVER_VERSION}\n Storage Driver: overlay2\n Operating System: Alpine Linux (simulated)\n Architecture: x86_64')
    return 0


def cmd_version(st, args):
    print(f'Client:\n Version:           {SERVER_VERSION}\n API version:       1.47\n Go version:        go1.22.7\n OS/Arch:           linux/amd64\n Context:           default\n\n'
          f'Server: Docker Engine - Community (simulated)\n Engine:\n  Version:          {SERVER_VERSION}\n  API version:      1.47 (minimum version 1.24)\n  OS/Arch:          linux/amd64')
    return 0


# ─── docker compose ───────────────────────────────────────────────────────────────────────────────

def parse_scalar(s):
    s = s.strip()
    if s == '':
        return None
    if s[0] in '"\'' and s[-1] == s[0] and len(s) >= 2:
        return s[1:-1]
    if s.startswith('[') and s.endswith(']'):
        inner = s[1:-1].strip()
        return [parse_scalar(x) for x in split_flow(inner)] if inner else []
    if s.startswith('{') and s.endswith('}'):
        out = {}
        for part in split_flow(s[1:-1]):
            k, _, v = part.partition(':')
            out[k.strip()] = parse_scalar(v)
        return out
    if s.lower() in ('true', 'yes'):
        return True
    if s.lower() in ('false', 'no'):
        return False
    if re.fullmatch(r'-?\d+', s):
        return int(s)
    return s


def split_flow(s):
    parts, cur, depth, q = [], '', 0, None
    for ch in s:
        if q:
            cur += ch
            if ch == q:
                q = None
        elif ch in '"\'':
            q = ch
            cur += ch
        elif ch in '[{':
            depth += 1
            cur += ch
        elif ch in ']}':
            depth -= 1
            cur += ch
        elif ch == ',' and depth == 0:
            parts.append(cur)
            cur = ''
        else:
            cur += ch
    if cur.strip():
        parts.append(cur)
    return parts


def strip_comment(line):
    q = None
    for i, ch in enumerate(line):
        if q:
            if ch == q:
                q = None
        elif ch in '"\'':
            q = ch
        elif ch == '#' and (i == 0 or line[i - 1] in ' \t'):
            return line[:i]
    return line


def parse_yaml(text):
    """A small YAML reader: nested maps, lists, scalars, flow lists and `|` blocks. Enough for compose files."""
    if '\t' in text:
        raise Fail('yaml: found character that cannot start any token (tabs cannot be used for indentation)', 1)
    raw = text.splitlines()
    lines = []
    i = 0
    while i < len(raw):
        ln = strip_comment(raw[i]).rstrip()
        if not ln.strip():
            i += 1
            continue
        ind = len(ln) - len(ln.lstrip())
        body = ln.strip()
        if body.endswith(('|', '>')) and ':' in body:
            block = []
            j = i + 1
            while j < len(raw) and (not raw[j].strip() or len(raw[j]) - len(raw[j].lstrip()) > ind):
                block.append(raw[j].strip())
                j += 1
            lines.append((ind, body[:-1].rstrip() + ' ' + json.dumps('\n'.join(block).strip('\n') + '\n')))
            i = j
            continue
        lines.append((ind, body))
        i += 1
    pos = [0]

    def block(indent):
        if pos[0] >= len(lines):
            return None
        if lines[pos[0]][1].startswith('- '):
            res = []
            while pos[0] < len(lines) and lines[pos[0]][0] == indent and lines[pos[0]][1].startswith('- '):
                item = lines[pos[0]][1][2:].strip()
                pos[0] += 1
                if re.match(r'^[\w.-]+:(\s|$)', item) and not item.startswith(('"', "'")):
                    k, _, v = item.partition(':')
                    d = {k.strip(): parse_scalar(v) if v.strip() else None}
                    if pos[0] < len(lines) and lines[pos[0]][0] > indent:
                        sub = block(lines[pos[0]][0])
                        if isinstance(sub, dict):
                            if d[k.strip()] is None:
                                d[k.strip()] = None
                            d.update(sub)
                    res.append(d)
                else:
                    res.append(parse_scalar(item))
            return res
        res = {}
        while pos[0] < len(lines) and lines[pos[0]][0] == indent and not lines[pos[0]][1].startswith('- '):
            body = lines[pos[0]][1]
            m = re.match(r'^("[^"]*"|\'[^\']*\'|[^:]+?):(?:\s+(.*))?$', body)
            if not m:
                raise Fail(f'yaml: line {pos[0] + 1}: did not find expected key', 1)
            key = parse_scalar(m.group(1))
            val = m.group(2)
            pos[0] += 1
            if val is None or val == '':
                if pos[0] < len(lines) and (lines[pos[0]][0] > indent or (lines[pos[0]][0] == indent and lines[pos[0]][1].startswith('- '))):
                    res[key] = block(lines[pos[0]][0])
                else:
                    res[key] = None
            else:
                res[key] = parse_scalar(val)
        return res

    if not lines:
        return {}
    out = block(lines[0][0])
    if pos[0] < len(lines):
        raise Fail(f'yaml: line {pos[0] + 1}: bad indentation of a mapping entry', 1)
    return out


def find_compose_file(opts):
    files = opts.get('file')
    if files:
        return os.path.abspath(files[0])
    for n in ('compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'):
        if os.path.isfile(n):
            return os.path.abspath(n)
    raise Fail('no configuration file provided: not found', 1)


def load_compose(opts):
    path = find_compose_file(opts)
    try:
        data = parse_yaml(open(path, errors='replace').read())
    except OSError:
        raise Fail(f'open {path}: no such file or directory', 1)
    if not isinstance(data, dict) or not isinstance(data.get('services'), dict) or not data['services']:
        raise Fail('no service selected' if isinstance(data, dict) and 'services' not in data else 'services must be a mapping', 1)
    project = last(opts, 'project-name') or re.sub(r'[^a-z0-9_-]', '', os.path.basename(os.path.dirname(path)).lower()) or 'default'
    return data, project, os.path.dirname(path)


def compose_env(svc):
    env = svc.get('environment') or []
    out = []
    if isinstance(env, dict):
        out = [f'{k}={"" if v is None else (str(v).lower() if isinstance(v, bool) else v)}' for k, v in env.items()]
    else:
        out = [str(x) for x in env]
    return out


def start_order(services):
    order, seen = [], set()

    def visit(n, trail=()):
        if n in seen:
            return
        if n in trail:
            raise Fail('dependency cycle detected: ' + ' -> '.join(trail + (n,)), 1)
        deps = services[n].get('depends_on') or []
        for d in (deps if isinstance(deps, list) else list(deps)):
            if d not in services:
                raise Fail(f'service "{n}" depends on undefined service "{d}": invalid compose project', 1)
            visit(d, trail + (n,))
        seen.add(n)
        order.append(n)

    for n in services:
        visit(n)
    return order


def compose_containers(st, project):
    return {c['labels'].get('com.docker.compose.service'): c for c in st['containers'].values()
            if c['labels'].get('com.docker.compose.project') == project}


def cmd_compose(st, args):
    opts, pos = parse_flags(args, {'file', 'project-name', 'env-file', 'profile', 'project-directory'}, {'verbose', 'ansi'}, stop=True, aliases={'f': 'file', 'p': 'project-name'})
    if not pos:
        raise Fail('Usage:  docker compose [OPTIONS] COMMAND\n\nDefine and run multi-container applications with Docker.\n\nCommands:\n  build  config  down  exec  logs  ps  restart  start  stop  up', 0)
    sub, rest = pos[0], pos[1:]
    data, project, base = load_compose(opts)
    services = data['services']
    for name, svc in services.items():
        if not isinstance(svc, dict):
            raise Fail(f'services.{name} must be a mapping', 1)
        if not svc.get('image') and not svc.get('build'):
            raise Fail(f'service "{name}" has neither an image nor a build context specified: invalid compose project', 1)

    def svc_image(name, svc):
        return svc.get('image') or f'{project}-{name}'

    if sub == 'config':
        print(f'name: {project}\nservices:')
        for n, s in services.items():
            print(f'  {n}:\n    image: {svc_image(n, s)}')
        return 0

    if sub in ('up', 'create'):
        o, names = parse_flags(rest, {'scale'}, {'detach', 'build', 'force-recreate', 'no-build', 'remove-orphans', 'wait', 'quiet-pull', 'no-deps'}, aliases={'d': 'detach'})
        chosen = [n for n in start_order(services) if not names or n in names or any(n in (services[x].get('depends_on') or []) for x in names)]
        for n in names:
            if n not in services:
                raise Fail(f'no such service: {n}', 1)
        # networks
        wanted_nets = set()
        for n in chosen:
            nets = services[n].get('networks')
            if isinstance(nets, dict):
                nets = list(nets)
            wanted_nets.update(nets or ['default'])
        out = []
        created_nets = []
        for net in sorted(wanted_nets):
            full = f'{project}_{net}'
            if full not in st['networks']:
                st['netseq'] = st.get('netseq', 17) + 1
                st['networks'][full] = {'id': rand_id(), 'name': full, 'driver': 'bridge', 'subnet': f'172.{st["netseq"]}.0.0/16', 'created': now(),
                                        'labels': {'com.docker.compose.project': project}}
                created_nets.append(full)
        declared = data.get('volumes') or {}
        for vname in declared:
            full = f'{project}_{vname}'
            if full not in st['volumes']:
                st['volumes'][full] = new_volume(full, {'com.docker.compose.project': project})
        print(f'[+] Running {len(chosen) + len(created_nets)}/{len(chosen) + len(created_nets)}', file=sys.stderr)
        for full in created_nets:
            print(f' ✔ Network {full}  Created', file=sys.stderr)
        existing = compose_containers(st, project)
        for n in chosen:
            svc = services[n]
            ref = svc_image(n, svc)
            if svc.get('build') and (o.get('build') or not find_image(st, ref)):
                b = svc['build']
                ctx = os.path.join(base, b if isinstance(b, str) else b.get('context', '.'))
                df = None if isinstance(b, str) else b.get('dockerfile')
                build_image(st, ctx, df and os.path.join(ctx, df), [ref], [], quiet=True)
            cname = svc.get('container_name') or f'{project}-{n}-1'
            c = existing.get(n)
            cfg_hash = hashlib.sha256(json.dumps(svc, sort_keys=True, default=str).encode()).hexdigest()[:12]
            recreated = False
            if c and (o.get('force-recreate') or c['labels'].get('com.docker.compose.config-hash') != cfg_hash):
                stop_container(st, c)
                remove_container(st, c)
                c = None
                recreated = True
            if c is None:
                copts = {'name': [cname], 'restart': [str(svc.get('restart', 'no'))], 'env': compose_env(svc), 'publish': [], 'volume': [], 'label': [
                    f'com.docker.compose.project={project}', f'com.docker.compose.service={n}',
                    f'com.docker.compose.config-hash={cfg_hash}']}
                for p in svc.get('ports') or []:
                    copts['publish'].append(str(p))
                for v in svc.get('volumes') or []:
                    v = str(v)
                    src, _, rest_v = v.partition(':')
                    if src.startswith(('.', '/', '~')):
                        copts['volume'].append(os.path.normpath(os.path.join(base, src)) + ':' + rest_v)
                    elif src in declared:
                        copts['volume'].append(f'{project}_{src}:{rest_v}')
                    else:
                        copts['volume'].append(v)
                if svc.get('working_dir'):
                    copts['workdir'] = [svc['working_dir']]
                if svc.get('user'):
                    copts['user'] = [str(svc['user'])]
                if svc.get('entrypoint'):
                    ep = svc['entrypoint']
                    copts['entrypoint'] = [ep if isinstance(ep, str) else shlex.join(ep)]
                nets = svc.get('networks')
                first_net = (list(nets) if isinstance(nets, dict) else nets or ['default'])[0]
                copts['network'] = [f'{project}_{first_net}']
                cmdv = svc.get('command')
                cmd_args = shlex.split(cmdv) if isinstance(cmdv, str) else [str(x) for x in cmdv or []]
                if not find_image(st, ref) and not svc.get('build'):
                    do_pull(st, ref, quiet=True)
                    print(f' ✔ Image {ref}  Pulled', file=sys.stderr)
                try:
                    c = create_container(st, ref, cmd_args, copts)
                except Fail:
                    raise
                c['aliases'] = [n]
                for extra in (list(nets) if isinstance(nets, dict) else nets or [])[1:]:
                    c['networks'][f'{project}_{extra}'] = {'ip': next_ip(st, f'{project}_{extra}'), 'id': st['networks'][f'{project}_{extra}']['id']}
                verb = 'Recreated' if recreated else 'Created'
            else:
                verb = 'Running'
            if sub == 'up' and c['status'] != 'running':
                try:
                    start_container(st, c)
                except Fail as f:
                    save(st)
                    print(f' ✘ Container {c["name"]}  Error', file=sys.stderr)
                    raise Fail(f'Error response from daemon: {f.msg.split("Error response from daemon: ", 1)[-1]}', 1)
                verb = 'Started' if verb != 'Running' else 'Started'
            print(f' ✔ Container {c["name"]}  {verb}', file=sys.stderr)
        return 0

    if sub in ('down', 'stop', 'start', 'restart'):
        o, names = parse_flags(rest, {'timeout', 'remove-orphans'}, {'volumes', 'remove-orphans'}, aliases={'v': 'volumes', 't': 'timeout'})
        ctrs = compose_containers(st, project)
        order = list(reversed(start_order(services))) if sub in ('down', 'stop') else start_order(services)
        sel = [n for n in order if not names or n in names]
        for n in sel:
            c = ctrs.get(n)
            if not c:
                continue
            if sub in ('down', 'stop'):
                stop_container(st, c)
                print(f' ✔ Container {c["name"]}  Stopped', file=sys.stderr)
                if sub == 'down':
                    remove_container(st, c)
                    print(f' ✔ Container {c["name"]}  Removed', file=sys.stderr)
            else:
                if sub == 'restart':
                    stop_container(st, c)
                start_container(st, c)
                print(f' ✔ Container {c["name"]}  {"Restarted" if sub == "restart" else "Started"}', file=sys.stderr)
        if sub == 'down':
            for name in sorted(st['networks']):
                if st['networks'][name].get('labels', {}).get('com.docker.compose.project') == project and not any(name in c['networks'] for c in st['containers'].values()):
                    del st['networks'][name]
                    print(f' ✔ Network {name}  Removed', file=sys.stderr)
            if o.get('volumes'):
                for v in sorted(st['volumes']):
                    if st['volumes'][v].get('labels', {}).get('com.docker.compose.project') == project:
                        del st['volumes'][v]
                        print(f' ✔ Volume {v}  Removed', file=sys.stderr)
        return 0

    if sub == 'ps':
        o, names = parse_flags(rest, {'format', 'filter', 'status'}, {'all', 'quiet', 'services'}, aliases={'a': 'all', 'q': 'quiet'})
        ctrs = compose_containers(st, project)
        rows = []
        for n in start_order(services):
            c = ctrs.get(n)
            if not c or (not o.get('all') and c['status'] not in ('running', 'paused')) or (names and n not in names):
                continue
            r = container_row(c)
            rows.append([c['name'], c['image'], r['Command'], n, r['RunningFor'], r['Status'], r['Ports']])
        if o.get('quiet'):
            for r in rows:
                print(short(ctrs[r[3]]['id']))
        elif o.get('services'):
            for r in rows:
                print(r[3])
        else:
            table(rows, ['NAME', 'IMAGE', 'COMMAND', 'SERVICE', 'CREATED', 'STATUS', 'PORTS'])
        return 0

    if sub == 'logs':
        o, names = parse_flags(rest, {'tail'}, {'follow', 'timestamps', 'no-color', 'no-log-prefix'}, aliases={'f': 'follow', 't': 'timestamps'})
        ctrs = compose_containers(st, project)
        for n in start_order(services):
            c = ctrs.get(n)
            if c and (not names or n in names):
                for ln in c['logs'][-int(last(o, 'tail')):] if last(o, 'tail') else c['logs']:
                    print(ln if o.get('no-log-prefix') else f'{c["name"]}  | {ln}')
        return 0

    if sub == 'exec':
        o, p2 = parse_flags(rest, {'env', 'workdir', 'user'}, {'interactive', 'tty', 'detach', 'T'}, stop=True, aliases={'i': 'interactive', 't': 'tty', 'T': 'T', 'd': 'detach', 'e': 'env', 'w': 'workdir', 'u': 'user'})
        if len(p2) < 2:
            raise Fail('docker: "compose exec" requires at least 2 arguments.', 1)
        c = compose_containers(st, project).get(p2[0])
        if not c or c['status'] != 'running':
            raise Fail(f'service "{p2[0]}" is not running', 1)
        return cmd_exec(st, [c['name']] + p2[1:])

    if sub in ('build', 'pull'):
        names = [x for x in rest if not x.startswith('-')]
        for n, svc in services.items():
            if names and n not in names:
                continue
            if sub == 'build' and svc.get('build'):
                b = svc['build']
                ctx = os.path.join(base, b if isinstance(b, str) else b.get('context', '.'))
                df = None if isinstance(b, str) else b.get('dockerfile')
                build_image(st, ctx, df and os.path.join(ctx, df), [svc_image(n, svc)], [], quiet=True)
                print(f' ✔ Service {n}  Built', file=sys.stderr)
            elif sub == 'pull' and svc.get('image'):
                do_pull(st, svc['image'], quiet=True)
        return 0

    raise Fail(f'docker: \'compose {sub}\' is not supported in this lab.', 1)


# ─── Entry point ──────────────────────────────────────────────────────────────────────────────────

HELP = """Usage:  docker [OPTIONS] COMMAND

A self-sufficient runtime for containers

Common Commands:
  run         Create and run a new container from an image
  exec        Execute a command in a running container
  ps          List containers
  build       Build an image from a Dockerfile
  pull        Download an image from a registry
  images      List images

Management Commands:
  container   Manage containers
  image       Manage images
  network     Manage networks
  volume      Manage volumes
  compose     Docker Compose

Commands:
  inspect, logs, rm, rmi, start, stop, restart, tag, commit, cp, port, stats, top, rename, pause, unpause, kill, system, version, info
"""


def cmd_container(st, args):
    if not args:
        raise Fail('Usage:  docker container COMMAND\n\nManage containers', 0)
    sub, rest = args[0], args[1:]
    table_ = {'ls': cmd_ps, 'list': cmd_ps, 'run': cmd_run, 'start': cmd_start, 'stop': cmd_stop, 'restart': cmd_restart, 'rm': cmd_rm, 'logs': cmd_logs,
              'exec': cmd_exec, 'inspect': lambda s, a: cmd_inspect(s, ['--type', 'container'] + a), 'port': cmd_port, 'top': cmd_top, 'stats': cmd_stats,
              'rename': cmd_rename, 'cp': cmd_cp, 'create': lambda s, a: cmd_run(s, a, True), 'kill': lambda s, a: cmd_stop(s, a, True),
              'pause': lambda s, a: cmd_pause(s, a, True), 'unpause': lambda s, a: cmd_pause(s, a, False), 'prune': lambda s, a: cmd_prune(s, 'container', a)}
    if sub not in table_:
        raise Fail(f"docker container: '{sub}' is not a docker command.\nSee 'docker container --help'", 1)
    return table_[sub](st, rest)


def cmd_image(st, args):
    if not args:
        raise Fail('Usage:  docker image COMMAND\n\nManage images', 0)
    sub, rest = args[0], args[1:]
    table_ = {'ls': cmd_images, 'list': cmd_images, 'pull': cmd_pull, 'rm': cmd_rmi, 'remove': cmd_rmi, 'tag': cmd_tag, 'build': cmd_build, 'history': cmd_history,
              'inspect': lambda s, a: cmd_inspect(s, ['--type', 'image'] + a), 'prune': lambda s, a: cmd_prune(s, 'image', a)}
    if sub not in table_:
        raise Fail(f"docker image: '{sub}' is not a docker command.\nSee 'docker image --help'", 1)
    return table_[sub](st, rest)


def panel_state(st):
    """A small read-only snapshot for the lab's Docker panel (`docker __panel`)."""
    ctrs = []
    hidden = set(st.get('seed', []))
    for c in sorted((c for c in st['containers'].values() if c['id'] not in hidden), key=lambda c: -c['created'])[:30]:
        row = container_row(c)
        ctrs.append({'id': row['ID'], 'name': row['Names'], 'image': row['Image'], 'state': row['State'], 'status': row['Status'], 'ports': [x for x in row['Ports'].split(', ') if x and not x.startswith('[::]')]})
    imgs = []
    for img in sorted(st['images'].values(), key=lambda i: -i['created']):
        for t in (img['tags'] or ['<none>:<none>']):
            repo, _, tag = t.rpartition(':')
            imgs.append({'repo': repo, 'tag': tag, 'id': short(img['id']), 'size': size_str(img['size'])})
    return {
        'containers': ctrs,
        'images': imgs[:30],
        'volumes': sorted(st['volumes'])[:30],
        'networks': [{'name': n['name'], 'driver': n['driver']} for n in st['networks'].values()][:30],
    }


COMMANDS = {
    'run': cmd_run, 'create': lambda s, a: cmd_run(s, a, True), 'start': cmd_start, 'stop': cmd_stop, 'restart': cmd_restart,
    'kill': lambda s, a: cmd_stop(s, a, True), 'pause': lambda s, a: cmd_pause(s, a, True), 'unpause': lambda s, a: cmd_pause(s, a, False),
    'rm': cmd_rm, 'ps': cmd_ps, 'logs': cmd_logs, 'exec': cmd_exec, 'inspect': cmd_inspect, 'port': cmd_port, 'top': cmd_top, 'stats': cmd_stats,
    'rename': cmd_rename, 'cp': cmd_cp, 'commit': cmd_commit, 'tag': cmd_tag, 'pull': cmd_pull, 'images': cmd_images, 'rmi': cmd_rmi, 'build': cmd_build,
    'history': cmd_history, 'volume': cmd_volume, 'network': cmd_network, 'system': cmd_system, 'info': cmd_info, 'version': cmd_version,
    'compose': cmd_compose, 'container': cmd_container, 'image': cmd_image,
}

# Commands that only read state do not need to be saved, but saving is harmless.


def main(argv):
    prog = os.path.basename(argv[0])
    args = argv[1:]
    if prog == 'docker-compose':
        args = ['compose'] + args
    # curl helper: `docker __http PORT PATH` answers for a published port
    if args and args[0] == '__http':
        st = load()
        port, path = int(args[1]), args[2] if len(args) > 2 else '/'
        for c in st['containers'].values():
            if c['status'] == 'running' and any(p['host'] == port and p['ip'] in ('0.0.0.0', '127.0.0.1') for p in c['ports']):
                cport = next(p['container'] for p in c['ports'] if p['host'] == port)
                body = serve(st, c, cport, path)
                save(st)
                if body is None or body == '':
                    return 52
                sys.stdout.write(body)
                return 0
        return 7
    if args and args[0] == '__seal':
        # Called once after a lab's setup: containers that exist now are lab scenery, hidden from the panel.
        st = load()
        st['seed'] = list(st['containers'])
        save(st)
        return 0
    if args and args[0] == '__panel':
        print(json.dumps(panel_state(load()), separators=(',', ':')))
        return 0
    # global flags
    while args and args[0].startswith('-') and args[0] not in ('-h', '--help', '-v', '--version'):
        if args[0] in ('-H', '--host', '-c', '--context', '--config', '-l', '--log-level') and len(args) > 1:
            args = args[2:]
        else:
            args = args[1:]
    if not args or args[0] in ('-h', '--help', 'help'):
        print(HELP)
        return 0
    if args[0] in ('-v', '--version'):
        print(f'Docker version {SERVER_VERSION}, build ce12230')
        return 0
    cmd = args[0]
    if cmd not in COMMANDS:
        print(f"docker: '{cmd}' is not a docker command.\nSee 'docker --help'", file=sys.stderr)
        return 1
    st = load()
    code = 0
    try:
        code = COMMANDS[cmd](st, args[1:]) or 0
    except Fail as f:
        sys.stdout.flush()
        if f.code == 0:
            print(f.msg)
            return 0
        msg = f.msg
        if cmd in ('run', 'create') and msg.startswith('Error response from daemon'):
            msg = 'docker: ' + msg
        elif cmd in ('run', 'create') and not msg.startswith('docker:'):
            msg = 'docker: ' + msg if not msg.startswith(('Usage', 'invalid')) else msg
        print(msg, file=sys.stderr)
        code = f.code
    finally:
        try:
            save(st)
        except OSError as e:
            print(f'warning: could not save state: {e}', file=sys.stderr)
    return code


if __name__ == '__main__':
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding='utf-8')
        except (AttributeError, ValueError):
            pass
    def _interrupt(signum, frame):
        raise KeyboardInterrupt

    for _sig in ('SIGTERM', 'SIGHUP'):
        if hasattr(signal, _sig):
            signal.signal(getattr(signal, _sig), _interrupt)
    try:
        rc = main(sys.argv)
    except BrokenPipeError:
        rc = 0
    except KeyboardInterrupt:
        rc = 130
    sys.stdout.flush()
    sys.exit(rc)
