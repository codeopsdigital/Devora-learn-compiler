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
  'sudo-and-root': `
sudo whoami > whoami.txt
sudo cat /root/access-code.txt > code.txt
sudo sed -i 's/max_users=10/max_users=50/' /etc/devora/app.conf
echo 'log_level=debug' | sudo tee -a /etc/devora/app.conf > /dev/null
sudo mkdir -p /opt/devora
sudo chown student:student /opt/devora
`,
  'users-and-groups': `
sudo useradd -m alice
sudo groupadd developers
sudo usermod -aG developers alice
sudo usermod -aG developers student
sudo mkdir -p /srv/shared
sudo chgrp developers /srv/shared
sudo chmod 2770 /srv/shared
sudo chown alice:developers /srv/report.txt
`,
  // setsid and the redirects only stop the background sleep from holding this exec open. In the
  // terminal a student just types: sleep 1000 &
  'managing-processes': `
pgrep -x devora-worker > worker.pid
setsid sleep 1000 </dev/null >/dev/null 2>&1 &
pkill -x runaway-job
ps -o user= -C stuck-service > owner.txt
sudo pkill -x stuck-service
sleep 1
`,
  'links': `
ln -s releases/v2 current
ln settings.conf settings.link
stat -c %h settings.conf > link-count.txt
rm old-current
`,
  'editing-with-sed-and-awk': `
sed -i 's/port=8080/port=9090/' config.ini
sed -i '/^debug/d' config.ini
cut -d: -f1 users.txt > names.txt
awk -F, 'NR > 1 { s += $3 } END { print s }' sales.csv > total.txt
awk -F, '$2 == "north"' sales.csv > north.csv
`,
  'installing-packages': `
sudo apk add jq
jq -r .version data.json > version.txt
jq --version > jq-version.txt
sudo apk add htop ncdu
sudo apk del figlet
`,
  'scheduling-with-cron': `
crontab -l > cron-before.txt
(crontab -l | grep -v old-report.sh
 echo '30 2 * * * /home/student/backup.sh'
 echo '*/15 * * * * /home/student/cleanup.sh'
 echo '0 18 * * 1-5 /home/student/report.sh') | crontab -
`,
  'disk-usage': `
df -h ~ > disk.txt
stat -f -c %T ~ > fs-type.txt
du -s data/* | sort -n | tail -n 1 | awk '{ print $2 }' > biggest.txt
du -sk data/photos > photos-size.txt
find data/logs -name '*.log' -size +1024k -delete
`,
  'networking-basics': `
ip addr show lo > loopback.txt
ss -tln | awk 'NR > 1 { print $4 }' | sed 's/.*://' | sort -u > port.txt
curl -s localhost:7341 > response.txt
echo '127.0.0.1 devora.local' | sudo tee -a /etc/hosts > /dev/null
curl -s -o /dev/null -w '%{http_code}' http://devora.local:7341/missing > status-code.txt
`,
  'security-hardening': `
mkdir -p ~/.ssh
ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519 -q
cat teammate.pub >> ~/.ssh/authorized_keys
chmod 700 ~/.ssh
chmod 600 ~/.ssh/authorized_keys
sudo chmod u-s /usr/local/bin/backup-tool
sudo chmod 600 /etc/devora/db.conf
sudo passwd -l olduser
`,
  'troubleshooting-an-app': `
sudo grep -m 1 ERROR /var/log/app/app.log > first-error.txt
sudo grep -c ERROR /var/log/app/app.log > error-count.txt
chmod +x app/start.sh
echo 'PORT=8080' > app/config.env
./app/healthcheck.sh; echo $? > exit-code.txt
`,
  // The redirects only stop nginx from holding this exec open. In the terminal: sudo nginx
  'nginx-web-server': `
sudo nginx </dev/null >/dev/null 2>&1
sudo mkdir -p /var/www/devora
echo '<h1>Welcome to DevoraCamp</h1>' | sudo tee /var/www/devora/index.html > /dev/null
printf 'server {\\n    listen 8080;\\n    root /var/www/devora;\\n    index index.html;\\n}\\n' | sudo tee /etc/nginx/http.d/devora.conf > /dev/null
sudo nginx -t
sudo nginx -s reload
sleep 1
curl -sI localhost:8080 > headers.txt
sudo tail -n 1 /var/log/nginx/access.log > last-request.txt
`,
  'git-basics': `
git config --global user.name 'Student'
git config --global user.email 'student@example.com'
cd website
git init -q
echo '*.log' > .gitignore
git add .
git commit -q -m 'First commit'
git checkout -q -b feature/about
echo '<h1>About</h1>' > about.html
git add about.html
git commit -q -m 'Add about page'
git checkout -q -
git merge -q feature/about
`,
  'capstone-server-setup': `
sudo useradd -m deploy
sudo mkdir -p /srv/app
sudo chown deploy:deploy /srv/app
sudo chmod 750 /srv/app
printf '#!/bin/sh\\ngrep -c ERROR /var/log/app.log\\n' > error-report.sh
chmod +x error-report.sh
(crontab -l 2>/dev/null; echo '0 * * * * /home/student/error-report.sh >> /home/student/error-report.log') | crontab -
tar -czf app-logs.tar.gz -C /var/log app.log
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
