// Verifies the GitHub labs in src/labs/github-labs.js against real sandbox containers.
// For each lab: run its setup, check that no task passes yet, run the reference solution below,
// then check that every task passes.
//
//   node src/test-github-labs.js                 all labs
//   node src/test-github-labs.js networks        one lab
//   DEBUG=1 node src/test-github-labs.js ...     also print what the solution commands printed
//
// Needs Docker. Builds the compiler-linux image the first time.

const { LABS } = require('./labs/github-labs');
const linux = require('./services/linux.service');

// What a student would type to finish each lab.
const SOLUTIONS = {
  'first-commit': `
cd my-project
git init
git add index.html
git commit -m 'Add homepage'
echo '# My Project' > README.md
git add README.md
git commit -m 'Add README'
echo '*.log' > .gitignore
git add .gitignore
git commit -m 'Ignore log files'
`,
  'branches-and-merging': `
cd site
git checkout -b feature/navbar
echo '<nav>Home</nav>' >> index.html
git commit -am 'Add navigation bar'
git checkout main
git merge feature/navbar
cd ..
git -C site log --oneline > history.txt
`,
  'remote-and-push': `
cd app
git push origin main
git checkout -b feature/login
echo 'login' > login.html
git add login.html
git commit -m 'Add login page'
git push -u origin feature/login
cd ..
git clone remote.git teammate
`,
  'merge-conflicts': `
cd team-site
git merge feature/friendly || true
printf 'Welcome to DevoraCamp!\\nHello, DevoraCamp students!\\n' > greeting.txt
git add greeting.txt
git commit -m 'Merge feature/friendly'
`,
};

const runAsStudent = async (container, script) => {
  const exec = await container.exec({
    Cmd: ['sh', '-ec', `cd /home/student && ${script}`],
    User: 'student',
    Env: ['HOME=/home/student'],
    AttachStdout: true,
    AttachStderr: true,
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  let out = '';
  stream.on('data', (c) => { out += c.toString('utf8'); });
  await new Promise((resolve) => { stream.on('end', resolve); stream.on('close', resolve); });
  const info = await exec.inspect();
  return { out, exitCode: info.ExitCode };
};

const testLab = async (slug) => {
  const lab = LABS[slug];
  const problems = [];
  if (!SOLUTIONS[slug]) return [`${slug}: no reference solution in this file`];

  const container = await linux.createSandbox();
  try {
    await container.start();
    await linux.runSetup(container, lab, slug);

    const before = await linux.checkLab(container, lab);
    before.filter((r) => r.passed).forEach((r) => problems.push(`${slug}/${r.id}: passes before the student did anything`));
    before.filter((r) => !r.passed && !r.message).forEach((r) => problems.push(`${slug}/${r.id}: fails without a message`));

    const run = await runAsStudent(container, SOLUTIONS[slug]);
    if (process.env.DEBUG) console.log(run.out);
    if (run.exitCode !== 0) problems.push(`${slug}: the reference solution stopped with exit code ${run.exitCode}\n${run.out.slice(-800)}`);

    const after = await linux.checkLab(container, lab);
    after.filter((r) => !r.passed).forEach((r) => problems.push(`${slug}/${r.id}: fails after the reference solution: ${r.message}`));
  } finally {
    await container.remove({ force: true }).catch(() => {});
  }
  return problems;
};

(async () => {
  const only = process.argv[2];
  if (only && !LABS[only]) {
    console.error(`Unknown lab "${only}". Labs: ${Object.keys(LABS).join(', ')}`);
    process.exit(2);
  }
  await linux.ensureImage();

  let failed = 0;
  for (const slug of only ? [only] : Object.keys(LABS)) {
    // eslint-disable-next-line no-await-in-loop
    const problems = await testLab(slug);
    if (problems.length) {
      failed += 1;
      console.log(`FAIL ${slug}`);
      problems.forEach((p) => console.log(`  ${p}`));
    } else {
      console.log(`ok   ${slug} (${LABS[slug].tasks.length} tasks)`);
    }
  }
  process.exit(failed ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
