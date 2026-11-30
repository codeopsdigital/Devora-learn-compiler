// Linux labs: the setup and checks that run inside a student's terminal container.
//
// What students read (titles, task text, hints) lives in the frontend, in
// Devora-learn/lib/labs/linux/catalog.ts. Lab slugs and task ids here must match it.
//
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
};

const getLab = (slug) => (typeof slug === 'string' && Object.prototype.hasOwnProperty.call(LABS, slug) ? LABS[slug] : null);

module.exports = { LABS, getLab };
