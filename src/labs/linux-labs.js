// Linux labs: the setup and checks that run inside a student's terminal container.
//
// What students read (titles, task text, hints) lives in the frontend, in
// Devora-learn/lib/labs/linux/catalog.ts. Lab slugs and task ids here must match it.
//
// rootSetup:    optional sh script run as root in /home/student before setup. The student has
//               passwordless sudo, so labs can ask for root-only work.
// setup:        sh script run as `student` in /home/student before the terminal is shown.
// tasks[].check: sh script run as `student` in /home/student. Exit 0 means the task is done.
//               On failure, print one line that says what is still wrong. `fail "message"` does both.
//
// Scripts run under busybox sh (Alpine), with no network and a few seconds to finish.
// Avoid `${...}` in these template strings: JavaScript would expand it.

const LABS = {
  'files-and-directories': {
    setup: `
mkdir -p old-site/assets
echo 'logo' > old-site/assets/logo.png
echo 'Meeting notes: launch the website on Friday.' > draft.txt
`,
    tasks: [
      {
        id: 'mkdir',
        check: `[ -d projects/website ] || fail "There is no projects/website directory in your home directory yet."`,
      },
      {
        id: 'touch',
        check: `[ -f projects/website/index.html ] || fail "projects/website/index.html does not exist yet."`,
      },
      {
        id: 'copy',
        check: `
[ -f projects/backup/index.html ] || fail "projects/backup/index.html does not exist yet."
[ -f projects/website/index.html ] || fail "projects/website/index.html is gone. Copy it, do not move it."`,
      },
      {
        id: 'move',
        check: `
[ -f projects/website/notes.txt ] || fail "projects/website/notes.txt does not exist yet."
[ ! -e draft.txt ] || fail "draft.txt is still in your home directory. Move it instead of copying it."
grep -q 'launch the website' projects/website/notes.txt || fail "notes.txt does not have the text that was in draft.txt."`,
      },
      {
        id: 'remove',
        check: `[ ! -e old-site ] || fail "The old-site directory still exists."`,
      },
    ],
  },

  'reading-writing-files': {
    setup: `
i=1
while [ $i -le 40 ]; do
  printf '2026-11-30 10:%02d:00 request %d served\\n' $i $i >> server.log
  i=$((i + 1))
done
`,
    tasks: [
      {
        id: 'write',
        check: `
[ -f greeting.txt ] || fail "greeting.txt does not exist yet."
[ "$(sed -n 1p greeting.txt)" = "Hello Linux" ] || fail "The first line of greeting.txt should be exactly: Hello Linux"`,
      },
      {
        id: 'append',
        check: `
[ -f greeting.txt ] || fail "greeting.txt does not exist yet."
[ "$(sed -n 1p greeting.txt)" = "Hello Linux" ] || fail "The first line of greeting.txt is no longer: Hello Linux"
[ "$(sed -n 2p greeting.txt)" = "Learning the shell" ] || fail "The second line of greeting.txt should be exactly: Learning the shell"
[ "$(wc -l < greeting.txt | tr -d ' ')" = 2 ] || fail "greeting.txt should have exactly 2 lines."`,
      },
      {
        id: 'head',
        check: `
[ -f first5.txt ] || fail "first5.txt does not exist yet."
[ "$(head -n 5 server.log)" = "$(cat first5.txt)" ] || fail "first5.txt does not hold the first 5 lines of server.log."`,
      },
      {
        id: 'tail',
        check: `
[ -f last3.txt ] || fail "last3.txt does not exist yet."
[ "$(tail -n 3 server.log)" = "$(cat last3.txt)" ] || fail "last3.txt does not hold the last 3 lines of server.log."`,
      },
      {
        id: 'count',
        check: `
[ -f line-count.txt ] || fail "line-count.txt does not exist yet."
[ "$(awk '{ print $1; exit }' line-count.txt)" = 40 ] || fail "line-count.txt should start with the number of lines in server.log."`,
      },
    ],
  },

  'file-permissions': {
    setup: `
cat > deploy.sh <<'EOF'
#!/bin/sh
echo "Deployed version 1.4"
EOF
chmod 644 deploy.sh
echo 'api-key=8f2c1d' > secret.txt
chmod 644 secret.txt
mkdir reports
chmod 777 reports
`,
    tasks: [
      {
        id: 'executable',
        check: `[ -x deploy.sh ] || fail "deploy.sh is not executable yet."`,
      },
      {
        id: 'run',
        check: `
[ -f deploy.log ] || fail "deploy.log does not exist yet."
grep -q 'Deployed version 1.4' deploy.log || fail "deploy.log does not have the output of deploy.sh."`,
      },
      {
        id: 'private',
        check: `
mode=$(stat -c %a secret.txt 2>/dev/null) || fail "secret.txt is missing."
[ "$mode" = 600 ] || fail "secret.txt has mode $mode. It should be 600."`,
      },
      {
        id: 'directory',
        check: `
mode=$(stat -c %a reports 2>/dev/null) || fail "The reports directory is missing."
[ "$mode" = 750 ] || fail "reports has mode $mode. It should be 750."`,
      },
    ],
  },

  'searching-with-grep': {
    setup: `
cat > app.log <<'EOF'
2026-11-30 09:00:01 INFO  Server started on port 8080
2026-11-30 09:00:05 INFO  Connected to database
2026-11-30 09:01:12 WARN  Slow query took 2300 ms
2026-11-30 09:02:40 ERROR Payment service returned 500
2026-11-30 09:03:02 INFO  User 42 logged in
2026-11-30 09:03:15 WARN  Request Timeout on /api/orders
2026-11-30 09:04:44 ERROR Could not send email to user 42
2026-11-30 09:05:10 INFO  Cache cleared
2026-11-30 09:06:31 ERROR Disk usage above 90 percent
2026-11-30 09:07:02 WARN  Upstream TIMEOUT after 30 s
2026-11-30 09:08:19 INFO  User 42 logged out
2026-11-30 09:09:55 INFO  Health check timeout ignored
EOF
mkdir -p src/utils
printf 'function main() {\\n  // TODO: handle errors\\n}\\n' > src/main.js
printf 'export const today = () => new Date();\\n// TODO: support time zones\\n' > src/utils/date.js
printf 'body { margin: 0; }\\n' > src/styles.css
printf '# App\\n\\nTODO: write the setup steps.\\n' > src/README.md
printf 'export const add = (a, b) => a + b;\\n' > src/utils/math.js
`,
    tasks: [
      {
        id: 'errors',
        check: `
[ -f errors.txt ] || fail "errors.txt does not exist yet."
[ "$(grep ERROR app.log)" = "$(cat errors.txt)" ] || fail "errors.txt should hold every ERROR line of app.log and nothing else."`,
      },
      {
        id: 'count',
        check: `
[ -f error-count.txt ] || fail "error-count.txt does not exist yet."
[ "$(awk '{ print $1; exit }' error-count.txt)" = 3 ] || fail "error-count.txt should hold the number of ERROR lines in app.log."`,
      },
      {
        id: 'ignore-case',
        check: `
[ -f timeouts.txt ] || fail "timeouts.txt does not exist yet."
[ "$(grep -i timeout app.log)" = "$(cat timeouts.txt)" ] || fail "timeouts.txt should hold every line that mentions timeout in any letter case."`,
      },
      {
        id: 'recursive',
        check: `
[ -f todo-files.txt ] || fail "todo-files.txt does not exist yet."
[ "$(grep -rl TODO src | sed 's#.*/##' | sort)" = "$(sed 's#.*/##' todo-files.txt | sort)" ] || fail "todo-files.txt should list each file under src that contains TODO, one per line."`,
      },
    ],
  },

  'pipes-and-redirection': {
    setup: `
printf '%s\\n' Maria John Aisha Wei John Carlos Maria Aisha Liam John Zara Wei > names.txt
cat > scores.csv <<'EOF'
Maria,72
John,85
Aisha,91
Wei,64
Grace,97
Carlos,88
EOF
`,
    tasks: [
      {
        id: 'sort',
        check: `
[ -f sorted.txt ] || fail "sorted.txt does not exist yet."
[ "$(sort names.txt)" = "$(cat sorted.txt)" ] || fail "sorted.txt should hold every name from names.txt in alphabetical order."`,
      },
      {
        id: 'unique',
        check: `
[ -f unique.txt ] || fail "unique.txt does not exist yet."
[ "$(sort -u names.txt)" = "$(cat unique.txt)" ] || fail "unique.txt should hold each name once, in alphabetical order."`,
      },
      {
        id: 'count',
        check: `
[ -f unique-count.txt ] || fail "unique-count.txt does not exist yet."
[ "$(awk '{ print $1; exit }' unique-count.txt)" = "$(sort -u names.txt | wc -l | tr -d ' ')" ] || fail "unique-count.txt should hold the number of different names."`,
      },
      {
        id: 'stderr',
        check: `
[ -f error.txt ] || fail "error.txt does not exist yet."
grep -q 'missing-folder' error.txt || fail "error.txt does not have the error message from listing missing-folder."`,
      },
      {
        id: 'top',
        check: `
[ -f top-scorer.txt ] || fail "top-scorer.txt does not exist yet."
[ "$(tr -d ' \\n' < top-scorer.txt)" = Grace ] || fail "top-scorer.txt should hold only the name of the person with the highest score."`,
      },
    ],
  },

  'finding-files': {
    setup: `
mkdir -p project/src/components project/logs/old project/tmp project/assets
echo 'app' > project/src/app.js
echo 'button' > project/src/components/button.js
echo 'card' > project/src/components/card.js
echo 'log' > project/logs/app.log
echo 'log' > project/logs/error.log
echo 'log' > project/logs/old/app-2025.log
echo 'tmp' > project/tmp/cache.tmp
echo 'tmp' > project/src/build.tmp
echo 'tmp' > project/assets/upload.tmp
echo 'png' > project/assets/logo.png
dd if=/dev/zero of=project/assets/video.mp4 bs=1024 count=3072 2>/dev/null
`,
    tasks: [
      {
        id: 'by-name',
        check: `
[ -f log-files.txt ] || fail "log-files.txt does not exist yet."
[ "$(printf 'app-2025.log\\napp.log\\nerror.log')" = "$(sed 's#.*/##' log-files.txt | sort)" ] || fail "log-files.txt should list every .log file under project, one per line."`,
      },
      {
        id: 'count',
        check: `
[ -f js-count.txt ] || fail "js-count.txt does not exist yet."
[ "$(awk '{ print $1; exit }' js-count.txt)" = 3 ] || fail "js-count.txt should hold the number of .js files under project."`,
      },
      {
        id: 'delete',
        check: `
[ -d project ] || fail "The project directory is gone."
[ -z "$(find project -name '*.tmp')" ] || fail "There are still .tmp files under project."
[ "$(find project -type f | wc -l | tr -d ' ')" = 8 ] || fail "Some files that are not .tmp files were deleted. Only delete the .tmp files."`,
      },
      {
        id: 'by-size',
        check: `
[ -f big-files.txt ] || fail "big-files.txt does not exist yet."
grep -q 'video.mp4' big-files.txt || fail "big-files.txt should list the file under project that is larger than 1 MB."
! grep -q 'logo.png' big-files.txt || fail "big-files.txt lists small files too. Only list files larger than 1 MB."`,
      },
    ],
  },

  'archives-and-compression': {
    setup: `
mkdir -p website/css
echo '<h1>Home</h1>' > website/index.html
echo 'body { margin: 0; }' > website/css/style.css
mkdir -p .build/release
echo '2.4.1' > .build/release/VERSION
printf '#!/bin/sh\\necho "Starting app"\\n' > .build/release/start.sh
echo 'Release notes for 2.4.1' > .build/release/NOTES.md
(cd .build && tar -czf ../release.tar.gz release)
rm -rf .build
i=1
while [ $i -le 200 ]; do echo "line $i of the access log" >> access.log; i=$((i + 1)); done
`,
    tasks: [
      {
        id: 'create',
        check: `
[ -f website.tar.gz ] || fail "website.tar.gz does not exist yet."
tar -tzf website.tar.gz >/dev/null 2>&1 || fail "website.tar.gz is not a gzip-compressed tar archive."
tar -tzf website.tar.gz | grep -q 'website/index.html' || fail "website.tar.gz does not contain website/index.html."
tar -tzf website.tar.gz | grep -q 'website/css/style.css' || fail "website.tar.gz does not contain website/css/style.css."`,
      },
      {
        id: 'list',
        check: `
[ -f release-files.txt ] || fail "release-files.txt does not exist yet."
[ "$(tar -tzf release.tar.gz | sed 's#/$##' | sort)" = "$(sed 's#/$##' release-files.txt | sort)" ] || fail "release-files.txt should hold the list of entries in release.tar.gz."`,
      },
      {
        id: 'extract',
        check: `
[ -f release/VERSION ] || fail "release/VERSION does not exist yet. Extract release.tar.gz in your home directory."
[ "$(cat release/VERSION)" = 2.4.1 ] || fail "release/VERSION does not have the version from the archive."`,
      },
      {
        id: 'gzip',
        check: `
[ -f access.log.gz ] || fail "access.log.gz does not exist yet."
[ ! -e access.log ] || fail "access.log is still there. gzip should replace it with access.log.gz."
[ "$(gzip -dc access.log.gz | wc -l | tr -d ' ')" = 200 ] || fail "access.log.gz does not hold the full access.log."`,
      },
    ],
  },

  'first-shell-script': {
    setup: '',
    tasks: [
      {
        id: 'hello',
        check: `
[ -f hello.sh ] || fail "hello.sh does not exist yet."
[ -x hello.sh ] || fail "hello.sh is not executable yet."
[ "$(./hello.sh 2>/dev/null)" = "Hello, DevoraCamp!" ] || fail "./hello.sh should print exactly: Hello, DevoraCamp!"`,
      },
      {
        id: 'arguments',
        check: `
[ -f greet.sh ] || fail "greet.sh does not exist yet."
[ -x greet.sh ] || fail "greet.sh is not executable yet."
[ "$(./greet.sh Ada 2>/dev/null)" = "Hello, Ada!" ] || fail "./greet.sh Ada should print exactly: Hello, Ada!"
[ "$(./greet.sh Linus 2>/dev/null)" = "Hello, Linus!" ] || fail "./greet.sh Linus should print exactly: Hello, Linus!"`,
      },
      {
        id: 'loop',
        check: `
[ -f count.sh ] || fail "count.sh does not exist yet."
[ -x count.sh ] || fail "count.sh is not executable yet."
[ "$(./count.sh 2>/dev/null)" = "$(seq 1 5)" ] || fail "./count.sh should print the numbers 1 to 5, one per line."`,
      },
      {
        id: 'condition',
        check: `
[ -f check-file.sh ] || fail "check-file.sh does not exist yet."
[ -x check-file.sh ] || fail "check-file.sh is not executable yet."
touch .devora-probe
[ "$(./check-file.sh .devora-probe 2>/dev/null)" = "exists" ] || { rm -f .devora-probe; fail "./check-file.sh with a file that exists should print exactly: exists"; }
rm -f .devora-probe
[ "$(./check-file.sh no-such-file 2>/dev/null)" = "missing" ] || fail "./check-file.sh no-such-file should print exactly: missing"`,
      },
    ],
  },
  // ── Labs that need sudo ──────────────────────────────────────────────────────
  // rootSetup runs as root before setup.

  'sudo-and-root': {
    rootSetup: `
mkdir -p /etc/devora
printf 'app_name=devora\\nmax_users=10\\n' > /etc/devora/app.conf
chmod 644 /etc/devora/app.conf
echo 'DEVORA-ROOT-7731' > /root/access-code.txt
chmod 600 /root/access-code.txt
`,
    tasks: [
      {
        id: 'whoami',
        check: `
[ -f whoami.txt ] || fail "whoami.txt does not exist yet."
[ "$(tr -d ' \\n' < whoami.txt)" = root ] || fail "whoami.txt should hold the output of whoami run with sudo."`,
      },
      {
        id: 'read-root-file',
        check: `
[ -f code.txt ] || fail "code.txt does not exist yet."
grep -q 'DEVORA-ROOT-7731' code.txt || fail "code.txt does not have the contents of /root/access-code.txt."`,
      },
      {
        id: 'edit-config',
        check: `
f=/etc/devora/app.conf
[ -f $f ] || fail "/etc/devora/app.conf is missing."
grep -qx 'max_users=50' $f || fail "/etc/devora/app.conf should have the line max_users=50."
! grep -q 'max_users=10' $f || fail "/etc/devora/app.conf still has max_users=10."
grep -qx 'app_name=devora' $f || fail "The app_name line is gone. Only change the max_users line."`,
      },
      {
        id: 'append-config',
        check: `
f=/etc/devora/app.conf
[ "$(tail -n 1 $f)" = "log_level=debug" ] || fail "The last line of /etc/devora/app.conf should be exactly: log_level=debug"
[ "$(stat -c %U $f)" = root ] || fail "/etc/devora/app.conf should still be owned by root."`,
      },
      {
        id: 'own-directory',
        check: `
[ -d /opt/devora ] || fail "The /opt/devora directory does not exist yet."
[ "$(stat -c %U /opt/devora)" = student ] || fail "/opt/devora is owned by $(stat -c %U /opt/devora). It should be owned by student."`,
      },
    ],
  },

  'users-and-groups': {
    rootSetup: `
echo 'Quarterly report' > /srv/report.txt
chmod 644 /srv/report.txt
`,
    tasks: [
      {
        id: 'create-user',
        check: `
grep -q '^alice:' /etc/passwd || fail "There is no user named alice yet."
[ -d /home/alice ] || fail "alice has no home directory at /home/alice."`,
      },
      {
        id: 'create-group',
        check: `grep -q '^developers:' /etc/group || fail "There is no group named developers yet."`,
      },
      {
        id: 'add-members',
        check: `
members=$(grep '^developers:' /etc/group | cut -d: -f4 | tr ',' '\\n')
echo "$members" | grep -qx alice || fail "alice is not a member of the developers group yet."
echo "$members" | grep -qx student || fail "student is not a member of the developers group yet."`,
      },
      {
        id: 'shared-directory',
        check: `
d=/srv/shared
[ -d $d ] || fail "The /srv/shared directory does not exist yet."
[ "$(stat -c %G $d)" = developers ] || fail "/srv/shared belongs to the group $(stat -c %G $d). It should belong to developers."
[ "$(stat -c %a $d)" = 2770 ] || fail "/srv/shared has mode $(stat -c %a $d). It should be 2770."`,
      },
      {
        id: 'ownership',
        check: `
f=/srv/report.txt
[ -f $f ] || fail "/srv/report.txt is missing."
[ "$(stat -c %U $f)" = alice ] || fail "/srv/report.txt is owned by $(stat -c %U $f). It should be owned by alice."
[ "$(stat -c %G $f)" = developers ] || fail "/srv/report.txt belongs to the group $(stat -c %G $f). It should belong to developers."`,
      },
    ],
  },

  'managing-processes': {
    rootSetup: `
printf '#!/bin/sh\\nwhile true; do sleep 5; done\\n' > /usr/local/bin/stuck-service
chmod 755 /usr/local/bin/stuck-service
setsid /usr/local/bin/stuck-service </dev/null >/dev/null 2>&1 &
`,
    setup: `
mkdir -p .jobs
printf '#!/bin/sh\\nwhile true; do sleep 5; done\\n' > .jobs/devora-worker
printf '#!/bin/sh\\nwhile true; do sleep 5; done\\n' > .jobs/runaway-job
chmod 755 .jobs/devora-worker .jobs/runaway-job
setsid ./.jobs/devora-worker </dev/null >/dev/null 2>&1 &
setsid ./.jobs/runaway-job </dev/null >/dev/null 2>&1 &
sleep 1
`,
    tasks: [
      {
        id: 'find-pid',
        check: `
pid=$(pgrep -x devora-worker) || fail "devora-worker is not running any more. Leave it running."
[ -f worker.pid ] || fail "worker.pid does not exist yet."
[ "$(tr -d ' \\n' < worker.pid)" = "$pid" ] || fail "worker.pid should hold only the PID of devora-worker."`,
      },
      {
        id: 'background',
        check: `pgrep -f '^sleep 1000$' >/dev/null || fail "There is no sleep 1000 running in the background yet."`,
      },
      {
        id: 'kill-own',
        check: `! pgrep -x runaway-job >/dev/null || fail "runaway-job is still running."`,
      },
      {
        id: 'owner',
        check: `
[ -f owner.txt ] || fail "owner.txt does not exist yet."
[ "$(tr -d ' \\n' < owner.txt)" = root ] || fail "owner.txt should hold only the name of the user that runs stuck-service."`,
      },
      {
        id: 'kill-root',
        check: `! pgrep -x stuck-service >/dev/null || fail "stuck-service is still running."`,
      },
    ],
  },

  // ── Labs that do not need sudo ───────────────────────────────────────────────

  'links': {
    setup: `
mkdir -p releases/v1 releases/v2
echo 'version 1' > releases/v1/app.txt
echo 'version 2' > releases/v2/app.txt
echo 'shared settings' > settings.conf
ln -s releases/v0 old-current
`,
    tasks: [
      {
        id: 'symlink',
        check: `
[ -L current ] || fail "current does not exist yet, or it is not a symbolic link."
[ "$(readlink -f current)" = /home/student/releases/v2 ] || fail "current should point to releases/v2."`,
      },
      {
        id: 'hardlink',
        check: `
[ -f settings.link ] || fail "settings.link does not exist yet."
[ ! -L settings.link ] || fail "settings.link is a symbolic link. Make a hard link instead."
[ "$(stat -c %i settings.link)" = "$(stat -c %i settings.conf)" ] || fail "settings.link is a separate file. It should be a hard link to settings.conf."`,
      },
      {
        id: 'link-count',
        check: `
[ -f link-count.txt ] || fail "link-count.txt does not exist yet."
n=$(stat -c %h settings.conf)
[ "$n" -ge 2 ] || fail "settings.conf has only one link. Create the hard link first."
[ "$(awk '{ print $1; exit }' link-count.txt)" = "$n" ] || fail "link-count.txt should hold the number of hard links settings.conf has."`,
      },
      {
        id: 'broken',
        check: `[ ! -L old-current ] || fail "The broken link old-current still exists."`,
      },
    ],
  },

  'editing-with-sed-and-awk': {
    setup: `
printf 'host=localhost\\nport=8080\\ndebug=true\\n' > config.ini
cat > sales.csv <<'EOF'
date,region,amount
2026-11-01,north,120
2026-11-01,south,80
2026-11-02,north,200
2026-11-02,east,50
2026-11-03,south,150
EOF
cat > users.txt <<'EOF'
alice:x:1001:1001:Alice Smith:/home/alice:/bin/bash
bob:x:1002:1002:Bob Jones:/home/bob:/bin/sh
carol:x:1003:1003:Carol White:/home/carol:/bin/bash
EOF
`,
    tasks: [
      {
        id: 'replace',
        check: `
grep -qx 'port=9090' config.ini || fail "config.ini should have the line port=9090."
! grep -q 'port=8080' config.ini || fail "config.ini still has port=8080."
grep -qx 'host=localhost' config.ini || fail "The host line is gone. Only change the port line."`,
      },
      {
        id: 'delete',
        check: `
! grep -q '^debug' config.ini || fail "config.ini still has the debug line."
grep -qx 'host=localhost' config.ini || fail "The host line is gone. Only delete the debug line."
grep -q '^port=' config.ini || fail "The port line is gone. Only delete the debug line."`,
      },
      {
        id: 'cut',
        check: `
[ -f names.txt ] || fail "names.txt does not exist yet."
[ "$(cut -d: -f1 users.txt)" = "$(cat names.txt)" ] || fail "names.txt should hold the first field of each line of users.txt, one per line."`,
      },
      {
        id: 'sum',
        check: `
[ -f total.txt ] || fail "total.txt does not exist yet."
[ "$(awk '{ print $1; exit }' total.txt)" = 600 ] || fail "total.txt should hold the sum of the amount column in sales.csv."`,
      },
      {
        id: 'filter',
        check: `
[ -f north.csv ] || fail "north.csv does not exist yet."
[ "$(awk -F, '$2 == "north"' sales.csv)" = "$(cat north.csv)" ] || fail "north.csv should hold every sales.csv line for the north region and nothing else."`,
      },
    ],
  },
  // ── Labs for the rest of the course ──────────────────────────────────────────

  'installing-packages': {
    setup: `
printf '{\\n  "name": "DevoraCamp",\\n  "version": "2.4.1",\\n  "tags": ["linux", "labs"]\\n}\\n' > data.json
`,
    tasks: [
      {
        id: 'install',
        check: `command -v jq >/dev/null || fail "jq is not installed yet."`,
      },
      {
        id: 'use',
        check: `
[ -f version.txt ] || fail "version.txt does not exist yet."
[ "$(tr -d '" \\n' < version.txt)" = 2.4.1 ] || fail "version.txt should hold the value of the version field in data.json."`,
      },
      {
        id: 'version',
        check: `
command -v jq >/dev/null || fail "jq is not installed."
[ -f jq-version.txt ] || fail "jq-version.txt does not exist yet."
v=$(jq --version | sed 's/^jq-//')
grep -qF "$v" jq-version.txt || fail "jq-version.txt should hold the version of jq that is installed."`,
      },
      {
        id: 'install-more',
        check: `
apk info -e htop >/dev/null || fail "htop is not installed yet."
apk info -e ncdu >/dev/null || fail "ncdu is not installed yet."`,
      },
      {
        id: 'remove',
        check: `! apk info -e figlet >/dev/null || fail "figlet is still installed."`,
      },
    ],
  },

  'scheduling-with-cron': {
    setup: `
for s in backup cleanup report old-report; do
  printf '#!/bin/sh\\necho "%s ran at $(date)"\\n' $s > $s.sh
  chmod 755 $s.sh
done
echo '0 9 * * 1 /home/student/old-report.sh' | crontab -
`,
    tasks: [
      {
        id: 'list',
        check: `
[ -f cron-before.txt ] || fail "cron-before.txt does not exist yet."
grep -q 'old-report.sh' cron-before.txt || fail "cron-before.txt should hold your crontab as it was at the start, with the old-report.sh job."`,
      },
      {
        id: 'daily',
        check: `
crontab -l 2>/dev/null | grep -v '^#' | awk '$1 == "30" && ($2 == "2" || $2 == "02") && $3 == "*" && $4 == "*" && $5 == "*" && /backup\\.sh/ { found = 1 } END { exit !found }' \\
  || fail "There is no job that runs backup.sh every day at 02:30 yet."`,
      },
      {
        id: 'every-15',
        check: `
crontab -l 2>/dev/null | grep -v '^#' | awk '($1 == "*/15" || $1 == "0,15,30,45") && $2 == "*" && $3 == "*" && $4 == "*" && $5 == "*" && /cleanup\\.sh/ { found = 1 } END { exit !found }' \\
  || fail "There is no job that runs cleanup.sh every 15 minutes yet."`,
      },
      {
        id: 'weekdays',
        check: `
crontab -l 2>/dev/null | grep -v '^#' | awk '($1 == "0" || $1 == "00") && $2 == "18" && $3 == "*" && $4 == "*" && (tolower($5) == "1-5" || tolower($5) == "mon-fri") && /report\\.sh/ && !/old-report/ { found = 1 } END { exit !found }' \\
  || fail "There is no job that runs report.sh at 18:00 from Monday to Friday yet."`,
      },
      {
        id: 'remove',
        check: `! crontab -l 2>/dev/null | grep -v '^#' | grep -q 'old-report.sh' || fail "The old-report.sh job is still in your crontab."`,
      },
    ],
  },

  'disk-usage': {
    setup: `
mkdir -p data/photos data/videos data/docs data/logs
dd if=/dev/zero of=data/photos/beach.jpg bs=1024 count=1500 2>/dev/null
dd if=/dev/zero of=data/photos/city.jpg bs=1024 count=1200 2>/dev/null
dd if=/dev/zero of=data/videos/intro.mp4 bs=1024 count=6000 2>/dev/null
dd if=/dev/zero of=data/docs/report.pdf bs=1024 count=200 2>/dev/null
dd if=/dev/zero of=data/logs/app.log bs=1024 count=2048 2>/dev/null
dd if=/dev/zero of=data/logs/old.log bs=1024 count=3072 2>/dev/null
echo 'small log' > data/logs/small.log
`,
    tasks: [
      {
        id: 'df',
        check: `
[ -f disk.txt ] || fail "disk.txt does not exist yet."
grep -q '/home/student' disk.txt || fail "disk.txt should hold the df output for the filesystem your home directory is on."`,
      },
      {
        id: 'filesystem-type',
        check: `
[ -f fs-type.txt ] || fail "fs-type.txt does not exist yet."
[ "$(tr -d ' \\n' < fs-type.txt)" = "$(stat -f -c %T /home/student)" ] || fail "fs-type.txt should hold only the type of the filesystem your home directory is on."`,
      },
      {
        id: 'biggest-dir',
        check: `
[ -f biggest.txt ] || fail "biggest.txt does not exist yet."
[ "$(tr -d ' \\n' < biggest.txt | sed 's#/$##; s#.*/##')" = videos ] || fail "biggest.txt should hold the name of the largest directory inside data."`,
      },
      {
        id: 'photos-size',
        check: `
[ -f photos-size.txt ] || fail "photos-size.txt does not exist yet."
[ "$(awk '{ print $1; exit }' photos-size.txt)" = "$(du -sk data/photos | awk '{ print $1 }')" ] || fail "photos-size.txt should start with the size of data/photos in kilobytes."`,
      },
      {
        id: 'cleanup',
        check: `
[ -f data/logs/small.log ] || fail "small.log is gone. Only delete the log files larger than 1 MB."
[ -z "$(find data/logs -name '*.log' -size +1024k)" ] || fail "There are still log files larger than 1 MB in data/logs."
[ -f data/videos/intro.mp4 ] || fail "Files outside data/logs were deleted. Only delete the large log files."`,
      },
    ],
  },

  'networking-basics': {
    rootSetup: `
rm -f /etc/nginx/http.d/default.conf
mkdir -p /srv/status
echo 'status: ok' > /srv/status/index.html
printf 'server {\\n    listen 7341;\\n    root /srv/status;\\n}\\n' > /etc/nginx/http.d/status.conf
nginx </dev/null >/dev/null 2>&1
`,
    tasks: [
      {
        id: 'loopback',
        check: `
[ -f loopback.txt ] || fail "loopback.txt does not exist yet."
grep -q '127\\.0\\.0\\.1' loopback.txt || fail "loopback.txt should hold the IPv4 address of the lo interface."`,
      },
      {
        id: 'listening',
        check: `
[ -f port.txt ] || fail "port.txt does not exist yet."
[ "$(tr -d ' \\n' < port.txt)" = 7341 ] || fail "port.txt should hold only the TCP port number the service listens on."`,
      },
      {
        id: 'curl',
        check: `
[ -f response.txt ] || fail "response.txt does not exist yet."
grep -q 'status: ok' response.txt || fail "response.txt should hold what the service sends back."`,
      },
      {
        id: 'hosts',
        check: `grep -Eq '^127\\.0\\.0\\.1[[:space:]].*devora\\.local' /etc/hosts || fail "/etc/hosts does not map devora.local to 127.0.0.1 yet."`,
      },
      {
        id: 'status-code',
        check: `
[ -f status-code.txt ] || fail "status-code.txt does not exist yet."
[ "$(tr -d ' \\n' < status-code.txt)" = 404 ] || fail "status-code.txt should hold only the HTTP status code of http://devora.local:7341/missing."`,
      },
    ],
  },

  'security-hardening': {
    rootSetup: `
printf '#!/bin/sh\\necho "backup done"\\n' > /usr/local/bin/backup-tool
chmod 4755 /usr/local/bin/backup-tool
mkdir -p /etc/devora
echo 'db_password=s3cret' > /etc/devora/db.conf
chmod 666 /etc/devora/db.conf
useradd -m olduser
echo 'olduser:Welcome123' | chpasswd
`,
    setup: `
echo 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGtD3vZ8mQx1nN7qVq0bQpYb0yH5d2Lr8fKj4sWc9TeA teammate@devora' > teammate.pub
`,
    tasks: [
      {
        id: 'ssh-key',
        check: `
[ -f .ssh/id_ed25519 ] || fail "There is no key at ~/.ssh/id_ed25519 yet."
[ -f .ssh/id_ed25519.pub ] || fail "The public key ~/.ssh/id_ed25519.pub is missing."
grep -q '^ssh-ed25519 ' .ssh/id_ed25519.pub || fail "~/.ssh/id_ed25519.pub is not an ed25519 public key."
[ "$(stat -c %a .ssh/id_ed25519)" = 600 ] || fail "The private key should have mode 600."`,
      },
      {
        id: 'authorized-keys',
        check: `
[ -f .ssh/authorized_keys ] || fail "~/.ssh/authorized_keys does not exist yet."
grep -qF "$(cat teammate.pub)" .ssh/authorized_keys || fail "~/.ssh/authorized_keys does not have the key from teammate.pub."
[ "$(stat -c %a .ssh)" = 700 ] || fail "~/.ssh has mode $(stat -c %a .ssh). It should be 700."
[ "$(stat -c %a .ssh/authorized_keys)" = 600 ] || fail "~/.ssh/authorized_keys has mode $(stat -c %a .ssh/authorized_keys). It should be 600."`,
      },
      {
        id: 'suid',
        check: `
[ -f /usr/local/bin/backup-tool ] || fail "/usr/local/bin/backup-tool is gone. Remove only its setuid bit."
[ ! -u /usr/local/bin/backup-tool ] || fail "The program in /usr/local/bin still has the setuid bit."`,
      },
      {
        id: 'config-permissions',
        check: `
f=/etc/devora/db.conf
[ -f $f ] || fail "/etc/devora/db.conf is missing."
[ "$(stat -c %U $f)" = root ] || fail "/etc/devora/db.conf should be owned by root."
[ "$(stat -c %a $f)" = 600 ] || fail "/etc/devora/db.conf has mode $(stat -c %a $f). It should be 600."`,
      },
      {
        id: 'lock-user',
        check: `
sudo grep -q '^olduser:' /etc/shadow || fail "The olduser account is gone. Lock it instead of deleting it."
sudo grep '^olduser:' /etc/shadow | cut -d: -f2 | grep -q '^!' || fail "The olduser account is not locked yet."`,
      },
    ],
  },

  'troubleshooting-an-app': {
    rootSetup: `
mkdir -p /var/log/app
cat > /var/log/app/app.log <<'EOF'
2026-11-30 10:00:01 INFO  Starting app
2026-11-30 10:00:02 INFO  Reading config
2026-11-30 10:02:13 ERROR Database connection refused on port 5432
2026-11-30 10:02:14 INFO  Retrying in 5 seconds
2026-11-30 10:02:19 ERROR Database connection refused on port 5432
2026-11-30 10:02:20 WARN  Giving up on the database
2026-11-30 10:02:21 ERROR App stopped
EOF
chmod 750 /var/log/app
chmod 640 /var/log/app/app.log
`,
    setup: `
mkdir -p app
cat > app/start.sh <<'EOF'
#!/bin/sh
cd "$(dirname "$0")"
[ -f config.env ] || { echo "Error: config.env not found" >&2; exit 1; }
. ./config.env
[ -n "$PORT" ] || { echo "Error: PORT is not set in config.env" >&2; exit 1; }
echo "App started on port $PORT"
EOF
chmod 644 app/start.sh
printf '#!/bin/sh\\nexit 3\\n' > app/healthcheck.sh
chmod 755 app/healthcheck.sh
`,
    tasks: [
      {
        id: 'first-error',
        check: `
[ -f first-error.txt ] || fail "first-error.txt does not exist yet."
[ "$(sudo grep -m 1 ERROR /var/log/app/app.log)" = "$(cat first-error.txt)" ] || fail "first-error.txt should hold the first ERROR line of /var/log/app/app.log."`,
      },
      {
        id: 'error-count',
        check: `
[ -f error-count.txt ] || fail "error-count.txt does not exist yet."
[ "$(awk '{ print $1; exit }' error-count.txt)" = 3 ] || fail "error-count.txt should hold the number of ERROR lines in the log."`,
      },
      {
        id: 'executable',
        check: `[ -x app/start.sh ] || fail "app/start.sh is not executable yet."`,
      },
      {
        id: 'fix-config',
        check: `
[ -x app/start.sh ] || fail "app/start.sh is not executable yet."
[ "$(./app/start.sh 2>/dev/null)" = "App started on port 8080" ] || fail "./app/start.sh should print exactly: App started on port 8080"`,
      },
      {
        id: 'exit-code',
        check: `
[ -f exit-code.txt ] || fail "exit-code.txt does not exist yet."
[ "$(tr -d ' \\n' < exit-code.txt)" = 3 ] || fail "exit-code.txt should hold only the exit code of ./app/healthcheck.sh."`,
      },
    ],
  },

  'nginx-web-server': {
    tasks: [
      {
        id: 'start',
        check: `pgrep -x nginx >/dev/null || fail "nginx is not running yet."`,
      },
      {
        id: 'page',
        check: `
[ -f /var/www/devora/index.html ] || fail "/var/www/devora/index.html does not exist yet."
grep -q 'Welcome to DevoraCamp' /var/www/devora/index.html || fail "/var/www/devora/index.html should contain: Welcome to DevoraCamp"`,
      },
      {
        id: 'site',
        check: `
curl -s --max-time 2 http://localhost:8080/ | grep -q 'Welcome to DevoraCamp' || fail "http://localhost:8080 does not show your page yet. Check the config with sudo nginx -t, then reload nginx."`,
      },
      {
        id: 'headers',
        check: `
[ -f headers.txt ] || fail "headers.txt does not exist yet."
grep -qi '^HTTP/1.1 200' headers.txt || fail "headers.txt should start with the status line HTTP/1.1 200 OK from http://localhost:8080."
grep -qi '^server: nginx' headers.txt || fail "headers.txt should hold the response headers, including the Server header."`,
      },
      {
        id: 'access-log',
        check: `
[ -f last-request.txt ] || fail "last-request.txt does not exist yet."
grep -Eq '"[A-Z]+ /' last-request.txt || fail "last-request.txt should hold a line from the nginx access log."`,
      },
    ],
  },

  'git-basics': {
    setup: `
mkdir -p website
echo '<h1>Home</h1>' > website/index.html
echo 'debug output' > website/debug.log
`,
    tasks: [
      {
        id: 'identity',
        check: `
[ -n "$(git config --global user.name)" ] || fail "Your git user.name is not set yet."
[ -n "$(git config --global user.email)" ] || fail "Your git user.email is not set yet."`,
      },
      {
        id: 'init',
        check: `git -C website rev-parse --git-dir >/dev/null 2>&1 && [ -d website/.git ] || fail "website is not a git repository yet."`,
      },
      {
        id: 'ignore',
        check: `
git -C website check-ignore -q debug.log 2>/dev/null || fail "debug.log is not ignored yet. Add a .gitignore that ignores .log files."
! git -C website ls-files | grep -q 'debug.log' || fail "debug.log was committed. It should be ignored instead."`,
      },
      {
        id: 'first-commit',
        check: `
git -C website log --oneline -1 >/dev/null 2>&1 || fail "There are no commits in website yet."
git -C website ls-files | grep -qx index.html || fail "index.html is not committed yet."
git -C website ls-files | grep -qx .gitignore || fail ".gitignore is not committed yet."`,
      },
      {
        id: 'branch',
        check: `
git -C website rev-parse -q --verify feature/about >/dev/null || fail "There is no feature/about branch yet."
git -C website ls-tree -r --name-only feature/about | grep -qx about.html || fail "about.html is not committed on the feature/about branch yet."`,
      },
      {
        id: 'merge',
        check: `
for b in main master; do
  git -C website ls-tree -r --name-only $b 2>/dev/null | grep -qx about.html && exit 0
done
fail "about.html is not on your main branch yet. Merge feature/about into it."`,
      },
    ],
  },

  'capstone-server-setup': {
    rootSetup: `
cat > /var/log/app.log <<'EOF'
2026-11-30 08:00:00 INFO  Service started
2026-11-30 08:05:12 ERROR Could not reach payment provider
2026-11-30 08:06:40 INFO  Order 1001 created
2026-11-30 08:10:03 ERROR Timeout while saving order 1002
2026-11-30 08:12:55 WARN  Slow response from cache
2026-11-30 08:15:21 ERROR Disk usage above 90 percent
2026-11-30 08:20:00 INFO  Order 1003 created
2026-11-30 08:25:47 ERROR Email service unavailable
EOF
chmod 644 /var/log/app.log
`,
    tasks: [
      {
        id: 'deploy-user',
        check: `
grep -q '^deploy:' /etc/passwd || fail "There is no user named deploy yet."
[ -d /home/deploy ] || fail "deploy has no home directory at /home/deploy."`,
      },
      {
        id: 'app-dir',
        check: `
d=/srv/app
[ -d $d ] || fail "/srv/app does not exist yet."
[ "$(stat -c %U:%G $d)" = deploy:deploy ] || fail "/srv/app is owned by $(stat -c %U:%G $d). It should be owned by deploy:deploy."
[ "$(stat -c %a $d)" = 750 ] || fail "/srv/app has mode $(stat -c %a $d). It should be 750."`,
      },
      {
        id: 'script',
        check: `
[ -x error-report.sh ] || fail "error-report.sh does not exist yet or is not executable."
[ "$(./error-report.sh 2>/dev/null | tr -d ' \\n')" = "$(grep -c ERROR /var/log/app.log)" ] || fail "./error-report.sh should print only the number of ERROR lines in /var/log/app.log."
echo '2026-11-30 09:00:00 ERROR Check line' | sudo tee -a /var/log/app.log >/dev/null
out=$(./error-report.sh 2>/dev/null | tr -d ' \\n')
sudo sed -i '$d' /var/log/app.log
[ "$out" = "$(grep -c ERROR /var/log/app.log | awk '{ print $1 + 1 }')" ] || fail "error-report.sh prints a fixed number. It should count the ERROR lines each time it runs."`,
      },
      {
        id: 'schedule',
        check: `
crontab -l 2>/dev/null | grep -v '^#' | awk '($1 == "0" || $1 == "00") && $2 == "*" && $3 == "*" && $4 == "*" && $5 == "*" && /error-report\\.sh/ { found = 1 } END { exit !found }' \\
  || fail "There is no job that runs error-report.sh at the start of every hour yet."`,
      },
      {
        id: 'backup',
        check: `
[ -f app-logs.tar.gz ] || fail "app-logs.tar.gz does not exist yet."
tar -tzf app-logs.tar.gz 2>/dev/null | grep -q 'app.log$' || fail "app-logs.tar.gz should be a gzip-compressed tar archive that contains app.log."`,
      },
    ],
  },
};

const getLab = (slug) => (typeof slug === 'string' && Object.prototype.hasOwnProperty.call(LABS, slug) ? LABS[slug] : null);

module.exports = { LABS, getLab };
