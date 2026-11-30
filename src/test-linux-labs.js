// Verifies the Linux labs in src/labs/linux-labs.js against real sandbox containers.
// For each lab: run its setup, check that no task passes yet, run the reference solution below,
// then check that every task passes.
//
//   node src/test-linux-labs.js                 all labs
//   node src/test-linux-labs.js finding-files   one lab
//
// Needs Docker. Builds the compiler-linux image the first time.

const { LABS } = require('./labs/linux-labs');
const linux = require('./services/linux.service');

// What a student would type to finish each lab.
const SOLUTIONS = {
  'files-and-directories': `
mkdir -p projects/website
touch projects/website/index.html
mkdir -p projects/backup
cp projects/website/index.html projects/backup/
mv draft.txt projects/website/notes.txt
rm -r old-site
`,
  'reading-writing-files': `
echo "Hello Linux" > greeting.txt
echo "Learning the shell" >> greeting.txt
head -n 5 server.log > first5.txt
tail -n 3 server.log > last3.txt
wc -l server.log > line-count.txt
`,
  'file-permissions': `
chmod u+x deploy.sh
./deploy.sh > deploy.log
chmod 600 secret.txt
chmod 750 reports
`,
  'searching-with-grep': `
grep ERROR app.log > errors.txt
grep -c ERROR app.log > error-count.txt
grep -i timeout app.log > timeouts.txt
grep -rl TODO src > todo-files.txt
`,
  'pipes-and-redirection': `
sort names.txt > sorted.txt
sort names.txt | uniq > unique.txt
sort -u names.txt | wc -l > unique-count.txt
ls missing-folder 2> error.txt
sort -t, -k2 -n -r scores.csv | head -n 1 | cut -d, -f1 > top-scorer.txt
`,
  'finding-files': `
find project -name '*.log' > log-files.txt
find project -name '*.js' | wc -l > js-count.txt
find project -name '*.tmp' -delete
find project -type f -size +1024k > big-files.txt
`,
  'archives-and-compression': `
tar -czf website.tar.gz website
tar -tzf release.tar.gz > release-files.txt
tar -xzf release.tar.gz
gzip access.log
`,
  'first-shell-script': `
printf '#!/bin/bash\\necho "Hello, DevoraCamp!"\\n' > hello.sh
printf '#!/bin/bash\\necho "Hello, $1!"\\n' > greet.sh
printf '#!/bin/bash\\nfor i in 1 2 3 4 5; do\\n  echo $i\\ndone\\n' > count.sh
printf '#!/bin/bash\\nif [ -e "$1" ]; then\\n  echo exists\\nelse\\n  echo missing\\nfi\\n' > check-file.sh
chmod +x hello.sh greet.sh count.sh check-file.sh
`,
};

const runAsStudent = async (container, script) => {
  const exec = await container.exec({
    Cmd: ['sh', '-c', `cd /home/student && ${script}`],
    User: 'student',
    Env: ['HOME=/home/student'],
    AttachStdout: true,
    AttachStderr: true,
  });
  const stream = await exec.start({ hijack: true, stdin: false });
  stream.resume();
  await new Promise((resolve) => { stream.on('end', resolve); stream.on('close', resolve); });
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

    await runAsStudent(container, SOLUTIONS[slug]);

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
