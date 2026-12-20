// Bash scripting labs: the setup and checks that run inside a student's terminal container.
//
// They work like the Linux, Docker and GitHub labs and use the same terminal session and the same
// file editor as the GitHub labs: students write scripts in the editor and run them in the terminal.
// What students read (titles, task text, hints) lives in the frontend, in
// Devora-learn/lib/labs/bash/catalog.ts. Lab slugs and task ids here must match it.
//
// setup:        sh script run as `student` in /home/student before the terminal is shown.
// tasks[].check: sh script run as `student` in /home/student. Exit 0 means the task is done.
//               On failure, print one line that says what is still wrong. `fail "message"` does both.
//
// Checks run the student's scripts and compare what they print, so they test behaviour and not the
// way a script is written. Every check works on its own temporary files, never on files the student
// may have changed. Every task is checked against the final state of the terminal, so a task must
// never fail because the student did a later task. Avoid `${...}` in these template strings:
// JavaScript would expand it.

// Shared helpers for the check scripts. `need` insists on an executable script, `out` runs a script
// with a time limit and no input and returns only what it printed on stdout.
const HELPERS = `
need() {
  [ -f "$1" ] || fail "$1 does not exist yet."
  [ -x "$1" ] || fail "$1 is not executable yet. Run: chmod +x $1"
}
out() { timeout 5 "$@" 2>/dev/null </dev/null; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
`;

// Small web-server logs that the log labs run the student's scripts on. Format: IP METHOD PATH STATUS.
const LOGS = `
cat > "$tmp/log1" <<'EOF'
10.0.0.5 GET /index.html 200
10.0.0.7 GET /about.html 200
10.0.0.5 POST /login 302
10.0.0.9 GET /missing 404
10.0.0.5 GET /index.html 200
10.0.0.7 GET /api/data 500
10.0.0.9 GET /api/data 503
10.0.0.5 GET /about.html 200
10.0.0.7 GET /index.html 304
EOF
cat > "$tmp/log2" <<'EOF'
1.1.1.1 GET /a 500
2.2.2.2 GET /a 200
2.2.2.2 GET /b 200
EOF
cat > "$tmp/log3" <<'EOF'
3.3.3.3 GET / 200
3.3.3.3 GET /docs 200
EOF
`;

// Small sales files that the CSV lab runs the student's scripts on. Columns: date,product,qty,price.
const CSVS = `
cat > "$tmp/csv1" <<'EOF'
date,product,qty,price
2024-01-03,keyboard,2,25
2024-01-04,mouse,5,10
2024-01-05,keyboard,1,25
2024-01-07,monitor,1,150
2024-01-09,mouse,3,10
EOF
cat > "$tmp/csv2" <<'EOF'
date,product,qty,price
2024-02-01,pen,10,2
2024-02-02,notebook,4,5
2024-02-03,pen,5,2
EOF
cat > "$tmp/csv3" <<'EOF'
id,name
1,Ada
EOF
`;

// Small user lists that the jq lab runs the student's scripts on.
const JSONS = `
cat > "$tmp/j1" <<'EOF'
[
  {"id": 1, "name": "Ada", "role": "admin", "active": true, "langs": ["bash", "c"]},
  {"id": 2, "name": "Grace", "role": "dev", "active": true, "langs": ["cobol"]},
  {"id": 3, "name": "Linus", "role": "dev", "active": false, "langs": ["c", "git"]}
]
EOF
cat > "$tmp/j2" <<'EOF'
[
  {"id": 10, "name": "Zed", "role": "ops", "active": false, "langs": ["go"]},
  {"id": 11, "name": "Amy", "role": "ops", "active": true, "langs": ["go", "rust"]},
  {"id": 12, "name": "Bo", "role": "dev", "active": true, "langs": []}
]
EOF
`;

const LABS = {
  'hello-script': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'create',
        check: `
[ -f scripts/hello.sh ] || fail "scripts/hello.sh does not exist yet."
head -n 1 scripts/hello.sh | grep -Eq '^#!(/bin/bash|/usr/bin/env bash)[[:space:]]*$' || fail "The first line of hello.sh should be the shebang: #!/bin/bash"`,
      },
      {
        id: 'executable',
        check: `
[ -f scripts/hello.sh ] || fail "scripts/hello.sh does not exist yet."
[ -x scripts/hello.sh ] || fail "hello.sh is not executable yet. Run: chmod +x scripts/hello.sh"`,
      },
      {
        id: 'output',
        check: `${HELPERS}
need scripts/hello.sh
[ "$(out scripts/hello.sh)" = "Hello, DevoraCamp!" ] || fail "Running scripts/hello.sh should print exactly: Hello, DevoraCamp!"`,
      },
      {
        id: 'save',
        check: `
[ -f hello.txt ] || fail "hello.txt does not exist yet. Run the script and save its output with >"
[ "$(cat hello.txt)" = "Hello, DevoraCamp!" ] || fail "hello.txt should contain exactly the line the script prints."`,
      },
    ],
  },

  arguments: {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'greet',
        check: `${HELPERS}
need scripts/greet.sh
[ "$(out scripts/greet.sh Ada)" = "Hello, Ada!" ] || fail "scripts/greet.sh Ada should print: Hello, Ada!"
[ "$(out scripts/greet.sh Grace)" = "Hello, Grace!" ] || fail "scripts/greet.sh Grace should print: Hello, Grace!"`,
      },
      {
        id: 'default',
        check: `${HELPERS}
need scripts/greet.sh
[ "$(out scripts/greet.sh)" = "Hello, stranger!" ] || fail "scripts/greet.sh without a name should print: Hello, stranger!"
[ "$(out scripts/greet.sh Ada)" = "Hello, Ada!" ] || fail "scripts/greet.sh Ada should still print: Hello, Ada!"`,
      },
      {
        id: 'count',
        check: `${HELPERS}
need scripts/args.sh
[ "$(out scripts/args.sh a b c)" = "You gave 3 arguments" ] || fail "scripts/args.sh a b c should print: You gave 3 arguments"
[ "$(out scripts/args.sh)" = "You gave 0 arguments" ] || fail "scripts/args.sh without arguments should print: You gave 0 arguments"`,
      },
      {
        id: 'shout',
        check: `${HELPERS}
need scripts/shout.sh
[ "$(out scripts/shout.sh hello brave world)" = "HELLO BRAVE WORLD" ] || fail "scripts/shout.sh hello brave world should print: HELLO BRAVE WORLD"
[ "$(out scripts/shout.sh ok)" = "OK" ] || fail "scripts/shout.sh ok should print: OK"`,
      },
    ],
  },

  decisions: {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'kind',
        check: `${HELPERS}
need scripts/kind.sh
touch "$tmp/plain.txt"
mkdir "$tmp/folder"
[ "$(out scripts/kind.sh "$tmp/plain.txt")" = "file" ] || fail "scripts/kind.sh on a regular file should print: file"
[ "$(out scripts/kind.sh "$tmp/folder")" = "directory" ] || fail "scripts/kind.sh on a folder should print: directory"
[ "$(out scripts/kind.sh "$tmp/nothing-here")" = "missing" ] || fail "scripts/kind.sh on a path that does not exist should print: missing"`,
      },
      {
        id: 'grade',
        check: `${HELPERS}
need scripts/grade.sh
set -- 95 A 90 A 85 B 80 B 72 C 70 C 69 F 10 F
while [ $# -gt 0 ]; do
  score=$1; want=$2; shift 2
  got=$(out scripts/grade.sh "$score")
  [ "$got" = "$want" ] || fail "scripts/grade.sh $score should print $want (it printed: $got)"
done`,
      },
      {
        id: 'usage',
        check: `${HELPERS}
need scripts/needname.sh
timeout 5 scripts/needname.sh >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "scripts/needname.sh without a name should exit with status 1 (it exited with $code)."
[ ! -s "$tmp/o" ] || fail "The usage message should go to stderr, not stdout. Use: echo ... >&2"
grep -qi usage "$tmp/e" || fail "scripts/needname.sh without a name should print a message that starts with: usage:"
[ "$(out scripts/needname.sh Ada)" = "Name: Ada" ] || fail "scripts/needname.sh Ada should print: Name: Ada"
timeout 5 scripts/needname.sh Ada >/dev/null 2>&1 </dev/null || fail "scripts/needname.sh Ada should exit with status 0."`,
      },
      {
        id: 'evenodd',
        check: `${HELPERS}
need scripts/evenodd.sh
[ "$(out scripts/evenodd.sh 7)" = "odd" ] || fail "scripts/evenodd.sh 7 should print: odd"
[ "$(out scripts/evenodd.sh 12)" = "even" ] || fail "scripts/evenodd.sh 12 should print: even"
[ "$(out scripts/evenodd.sh 0)" = "even" ] || fail "scripts/evenodd.sh 0 should print: even"`,
      },
    ],
  },

  loops: {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'countdown',
        check: `${HELPERS}
need scripts/countdown.sh
[ "$(out scripts/countdown.sh 3)" = "$(printf '3\\n2\\n1\\nLiftoff!')" ] || fail "scripts/countdown.sh 3 should print 3, 2, 1 and then Liftoff! on separate lines."
[ "$(out scripts/countdown.sh 1)" = "$(printf '1\\nLiftoff!')" ] || fail "scripts/countdown.sh 1 should print 1 and then Liftoff!"`,
      },
      {
        id: 'listjpg',
        check: `${HELPERS}
need scripts/listjpg.sh
mkdir "$tmp/photos"
touch "$tmp/photos/a.jpg" "$tmp/photos/b.jpg" "$tmp/photos/c.png" "$tmp/photos/notes.txt"
[ "$(out scripts/listjpg.sh "$tmp/photos")" = "$(printf 'a.jpg\\nb.jpg')" ] || fail "scripts/listjpg.sh DIR should print only the names of the .jpg files in DIR, one per line, without the folder path."`,
      },
      {
        id: 'sum',
        check: `${HELPERS}
need scripts/sum.sh
[ "$(out scripts/sum.sh 1 2 3 4)" = "10" ] || fail "scripts/sum.sh 1 2 3 4 should print: 10"
[ "$(out scripts/sum.sh 5)" = "5" ] || fail "scripts/sum.sh 5 should print: 5"
[ "$(out scripts/sum.sh)" = "0" ] || fail "scripts/sum.sh without numbers should print: 0"`,
      },
      {
        id: 'numbered',
        check: `${HELPERS}
need scripts/numbered.sh
printf 'alpha\\nred apple\\ngamma\\n' > "$tmp/lines.txt"
[ "$(out scripts/numbered.sh "$tmp/lines.txt")" = "$(printf '1: alpha\\n2: red apple\\n3: gamma')" ] || fail "scripts/numbered.sh FILE should print every line of FILE with its number first, like: 1: alpha"`,
      },
    ],
  },

  functions: {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'add-square',
        check: `${HELPERS}
[ -f scripts/mathlib.sh ] || fail "scripts/mathlib.sh does not exist yet."
[ "$(bash -c '. scripts/mathlib.sh && add 2 3' 2>/dev/null)" = "5" ] || fail "After sourcing mathlib.sh, add 2 3 should print 5 (and sourcing alone should print nothing)."
[ "$(bash -c '. scripts/mathlib.sh && add 10 -4' 2>/dev/null)" = "6" ] || fail "add 10 -4 should print 6."
[ "$(bash -c '. scripts/mathlib.sh && square 7' 2>/dev/null)" = "49" ] || fail "square 7 should print 49."`,
      },
      {
        id: 'is-even',
        check: `${HELPERS}
[ -f scripts/mathlib.sh ] || fail "scripts/mathlib.sh does not exist yet."
bash -c '. scripts/mathlib.sh && is_even 10' >/dev/null 2>&1 || fail "is_even 10 should succeed (return 0)."
if bash -c '. scripts/mathlib.sh && is_even 7' >/dev/null 2>&1; then fail "is_even 7 should fail (return a non-zero status)."; fi
[ -z "$(bash -c '. scripts/mathlib.sh && is_even 4' 2>/dev/null)" ] || fail "is_even should not print anything. It only returns a status."`,
      },
      {
        id: 'max',
        check: `${HELPERS}
[ -f scripts/mathlib.sh ] || fail "scripts/mathlib.sh does not exist yet."
[ "$(bash -c '. scripts/mathlib.sh && max 3 9 4' 2>/dev/null)" = "9" ] || fail "max 3 9 4 should print 9."
[ "$(bash -c '. scripts/mathlib.sh && max 5' 2>/dev/null)" = "5" ] || fail "max 5 should print 5."
[ "$(bash -c '. scripts/mathlib.sh && max -2 -8' 2>/dev/null)" = "-2" ] || fail "max -2 -8 should print -2."`,
      },
      {
        id: 'use',
        check: `${HELPERS}
need scripts/useit.sh
home=$(pwd)
got=$(cd /tmp && timeout 5 "$home/scripts/useit.sh" 2>/dev/null </dev/null)
[ "$got" = "$(printf 'Sum: 5\\nSquare: 16')" ] || fail "scripts/useit.sh should print two lines: Sum: 5 and Square: 16, even when you run it from another folder."`,
      },
    ],
  },

  'log-analysis': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'errors',
        check: `${HELPERS}${LOGS}
need scripts/errors.sh
[ "$(out scripts/errors.sh "$tmp/log1")" = "2" ] || fail "scripts/errors.sh LOG should print how many requests had a status that starts with 5. For the test log that is 2."
[ "$(out scripts/errors.sh "$tmp/log2")" = "1" ] || fail "scripts/errors.sh gave the wrong number for a second log. It should count lines whose status starts with 5."
[ "$(out scripts/errors.sh "$tmp/log3")" = "0" ] || fail "scripts/errors.sh should print 0 when no request failed."`,
      },
      {
        id: 'topip',
        check: `${HELPERS}${LOGS}
need scripts/topip.sh
[ "$(out scripts/topip.sh "$tmp/log1")" = "10.0.0.5" ] || fail "scripts/topip.sh LOG should print the IP address that appears most often. For the test log that is 10.0.0.5."
[ "$(out scripts/topip.sh "$tmp/log2")" = "2.2.2.2" ] || fail "scripts/topip.sh gave the wrong IP for a second log."`,
      },
      {
        id: 'statuses',
        check: `${HELPERS}${LOGS}
need scripts/statuses.sh
want=$(printf '200 4\\n302 1\\n304 1\\n404 1\\n500 1\\n503 1')
[ "$(out scripts/statuses.sh "$tmp/log1" | sed 's/^ *//')" = "$want" ] || fail "scripts/statuses.sh LOG should print every status code and how many times it appears, like: 200 4 (one per line, sorted by code)."
[ "$(out scripts/statuses.sh "$tmp/log2" | sed 's/^ *//')" = "$(printf '200 2\\n500 1')" ] || fail "scripts/statuses.sh gave the wrong result for a second log."`,
      },
      {
        id: 'paths',
        check: `${HELPERS}${LOGS}
need scripts/paths.sh
want=$(printf '/about.html\\n/api/data\\n/index.html\\n/login\\n/missing')
[ "$(out scripts/paths.sh "$tmp/log1")" = "$want" ] || fail "scripts/paths.sh LOG should print every different path once, sorted."
[ "$(out scripts/paths.sh "$tmp/log2")" = "$(printf '/a\\n/b')" ] || fail "scripts/paths.sh gave the wrong result for a second log."`,
      },
    ],
  },

  'safe-scripts': {
    setup: `mkdir -p scripts
cat > scripts/clean.sh <<'EOF'
#!/bin/bash
# Clears the cache folder of a deployment.
echo "Cleaning cache in $DEPLOY_DIR/cache"
rm -rf "$DEPLOY_DIR/cache"
echo "Cleared $DEPLOY_DIR/cache"
EOF
chmod +x scripts/clean.sh
`,
    tasks: [
      {
        id: 'strict',
        check: `${HELPERS}
need scripts/clean.sh
mkdir -p "$tmp/site/cache"
touch "$tmp/site/cache/old.dat"
res=$(env -u DEPLOY_DIR timeout 5 scripts/clean.sh 2>/dev/null </dev/null)
code=$?
[ "$code" != 0 ] || fail "clean.sh must stop with an error when DEPLOY_DIR is not set. Right now it keeps going."
echo "$res" | grep -q Cleared && fail "clean.sh must not print Cleared when DEPLOY_DIR is not set."
res=$(DEPLOY_DIR="$tmp/site" timeout 5 scripts/clean.sh 2>/dev/null </dev/null) || fail "clean.sh should still work when DEPLOY_DIR is set."
echo "$res" | grep -q "Cleared $tmp/site/cache" || fail "clean.sh should still print Cleared and the path when DEPLOY_DIR is set."
[ ! -e "$tmp/site/cache" ] || fail "clean.sh should still remove the cache folder when DEPLOY_DIR is set."
true`,
      },
      {
        id: 'backup-args',
        check: `${HELPERS}
need scripts/backup.sh
timeout 5 scripts/backup.sh >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "scripts/backup.sh without arguments should exit with status 2 (it exited with $code)."
grep -qi usage "$tmp/e" || fail "scripts/backup.sh without arguments should print a usage message to stderr."
timeout 5 scripts/backup.sh "$tmp/does-not-exist" "$tmp/dest" >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "scripts/backup.sh with a source that is not a folder should exit with status 1 (it exited with $code)."
[ -s "$tmp/e" ] || fail "scripts/backup.sh should explain the problem on stderr when the source is not a folder."`,
      },
      {
        id: 'backup',
        check: `${HELPERS}
need scripts/backup.sh
mkdir -p "$tmp/src/sub"
echo one > "$tmp/src/one.txt"
echo two > "$tmp/src/sub/two.txt"
timeout 5 scripts/backup.sh "$tmp/src" "$tmp/out/dest" >/dev/null 2>&1 </dev/null || fail "scripts/backup.sh SRC DEST should exit with status 0 when the source folder exists."
[ -f "$tmp/out/dest/backup.tar.gz" ] || fail "scripts/backup.sh SRC DEST should create DEST/backup.tar.gz (and create DEST if it does not exist)."
list=$(tar tzf "$tmp/out/dest/backup.tar.gz" 2>/dev/null)
echo "$list" | grep -q 'one.txt' || fail "backup.tar.gz should contain one.txt from the source folder."
echo "$list" | grep -q 'two.txt' || fail "backup.tar.gz should contain the files in sub-folders too."`,
      },
      {
        id: 'cleanup',
        check: `${HELPERS}
need scripts/tmpwork.sh
d=$(timeout 5 scripts/tmpwork.sh 2>/dev/null </dev/null)
[ -n "$d" ] || fail "scripts/tmpwork.sh should print the path of the temporary folder it used."
case "$d" in /tmp/*) ;; *) fail "The temporary folder should be made with mktemp -d, so it lives under /tmp." ;; esac
[ ! -e "$d" ] || fail "The temporary folder $d still exists after the script finished. Remove it with a trap on EXIT."
d=$(timeout 5 scripts/tmpwork.sh fail 2>/dev/null </dev/null)
code=$?
[ "$code" != 0 ] || fail "scripts/tmpwork.sh fail should exit with a non-zero status."
[ -n "$d" ] || fail "scripts/tmpwork.sh fail should still print the path of its temporary folder first."
[ ! -e "$d" ] || fail "The temporary folder is not removed when the script fails. A trap on EXIT runs in that case too."`,
      },
    ],
  },

  'report-tool': {
    setup: `mkdir -p scripts logs
cat > logs/access.log <<'EOF'
10.0.0.5 GET /index.html 200
10.0.0.7 GET /about.html 200
10.0.0.5 POST /login 302
10.0.0.9 GET /missing 404
10.0.0.5 GET /index.html 200
10.0.0.7 GET /api/data 500
10.0.0.9 GET /api/data 503
10.0.0.5 GET /about.html 200
10.0.0.7 GET /index.html 304
EOF
`,
    tasks: [
      {
        id: 'report',
        check: `${HELPERS}${LOGS}
need scripts/report.sh
[ "$(out scripts/report.sh "$tmp/log1")" = "$(printf 'Requests: 9\\nErrors: 2\\nTop IP: 10.0.0.5')" ] || fail "scripts/report.sh LOG should print three lines: Requests: N, Errors: N and Top IP: ADDRESS. For the test log: 9, 2 and 10.0.0.5."
[ "$(out scripts/report.sh "$tmp/log2")" = "$(printf 'Requests: 3\\nErrors: 1\\nTop IP: 2.2.2.2')" ] || fail "scripts/report.sh gave the wrong report for a second log."
[ "$(out scripts/report.sh "$tmp/log3")" = "$(printf 'Requests: 2\\nErrors: 0\\nTop IP: 3.3.3.3')" ] || fail "scripts/report.sh should report Errors: 0 for a log with no failed requests."`,
      },
      {
        id: 'usage',
        check: `${HELPERS}
need scripts/report.sh
timeout 5 scripts/report.sh >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "scripts/report.sh without arguments should exit with status 2 (it exited with $code)."
grep -qi usage "$tmp/e" || fail "scripts/report.sh without arguments should print a usage message to stderr."
timeout 5 scripts/report.sh "$tmp/does-not-exist" >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "scripts/report.sh with a file that does not exist should exit with status 1 (it exited with $code)."
[ -s "$tmp/e" ] || fail "scripts/report.sh should explain the problem on stderr when the file is missing."`,
      },
      {
        id: 'strict',
        check: `
[ -f scripts/report.sh ] || fail "scripts/report.sh does not exist yet."
grep -q 'set -euo pipefail' scripts/report.sh || fail "scripts/report.sh should turn on strict mode with the line: set -euo pipefail"`,
      },
      {
        id: 'save',
        check: `${HELPERS}
need scripts/report.sh
[ -f report.txt ] || fail "report.txt does not exist yet. Save the report of logs/access.log into it."
out scripts/report.sh logs/access.log > "$tmp/now"
[ -s "$tmp/now" ] || fail "scripts/report.sh logs/access.log printed nothing."
cmp -s report.txt "$tmp/now" || fail "report.txt does not match the output of: scripts/report.sh logs/access.log"`,
      },
    ],
  },

  'variables-and-quoting': {
    setup: `mkdir -p scripts
cat > scripts/child.sh <<'EOS'
#!/bin/bash
echo "Child sees: $SECRET"
EOS
chmod +x scripts/child.sh
`,
    tasks: [
      {
        id: 'quote',
        check: `${HELPERS}
need scripts/echoargs.sh
[ "$(out scripts/echoargs.sh "a b" c)" = "$(printf '<a b>\\n<c>')" ] || fail "scripts/echoargs.sh 'a b' c should print <a b> and <c> on separate lines. An argument with a space is ONE argument."
[ "$(out scripts/echoargs.sh "x  y")" = "<x  y>" ] || fail "The spaces inside an argument must stay exactly as they were. Put quotes around the variable."`,
      },
      {
        id: 'entries',
        check: `${HELPERS}
need scripts/files.sh
mkdir "$tmp/d" "$tmp/d/sub" "$tmp/empty"
touch "$tmp/d/one" "$tmp/d/two" "$tmp/d/.hidden"
[ "$(out scripts/files.sh "$tmp/d")" = "Entries: 3" ] || fail "scripts/files.sh DIR should print Entries: N, where N counts the files and folders directly inside DIR (hidden names are not counted). Here that is 3."
[ "$(out scripts/files.sh "$tmp/empty")" = "Entries: 0" ] || fail "scripts/files.sh on an empty folder should print: Entries: 0"`,
      },
      {
        id: 'export',
        check: `${HELPERS}
need scripts/child.sh
need scripts/runner.sh
grep -q SECRET scripts/child.sh || fail "scripts/child.sh should still print the SECRET variable. Do not change it. Write runner.sh instead."
[ "$(out scripts/runner.sh)" = "Child sees: swordfish" ] || fail "scripts/runner.sh should set SECRET to swordfish and run child.sh so that it prints: Child sees: swordfish"`,
      },
      {
        id: 'math',
        check: `${HELPERS}
need scripts/area.sh
[ "$(out scripts/area.sh 3 4)" = "$(printf 'Area: 12\\nPerimeter: 14')" ] || fail "scripts/area.sh 3 4 should print Area: 12 and Perimeter: 14 on two lines."
[ "$(out scripts/area.sh 10 7)" = "$(printf 'Area: 70\\nPerimeter: 34')" ] || fail "scripts/area.sh 10 7 should print Area: 70 and Perimeter: 34."`,
      },
    ],
  },

  'case-and-input': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'ext',
        check: `${HELPERS}
need scripts/ext.sh
set -- photo.jpg image a.png image song.mp3 audio b.wav audio notes.txt text README.md text archive.zip unknown Makefile unknown
while [ $# -gt 0 ]; do
  name=$1; want=$2; shift 2
  got=$(out scripts/ext.sh "$name")
  [ "$got" = "$want" ] || fail "scripts/ext.sh $name should print $want (it printed: $got)"
done`,
      },
      {
        id: 'askname',
        check: `${HELPERS}
need scripts/askname.sh
ask() { printf '%s\\n' "$1" | timeout 5 scripts/askname.sh 2>/dev/null; }
[ "$(ask Ada)" = "Nice to meet you, Ada!" ] || fail "When Ada is typed in, scripts/askname.sh should print: Nice to meet you, Ada!"
[ "$(ask "Grace Hopper")" = "Nice to meet you, Grace Hopper!" ] || fail "A name with a space must stay in one piece. Use read -r name and quote the variable."
[ "$(ask "")" = "Nice to meet you, stranger!" ] || fail "When nothing is typed (just Enter) it should print: Nice to meet you, stranger!"`,
      },
      {
        id: 'calc',
        check: `${HELPERS}
need scripts/calc.sh
set -- add 2 3 5 sub 10 4 6 mul 6 7 42 div 20 5 4 div 7 2 3
while [ $# -gt 0 ]; do
  op=$1; a=$2; b=$3; want=$4; shift 4
  got=$(out scripts/calc.sh "$op" "$a" "$b")
  [ "$got" = "$want" ] || fail "scripts/calc.sh $op $a $b should print $want (it printed: $got)"
done`,
      },
      {
        id: 'calc-errors',
        check: `${HELPERS}
need scripts/calc.sh
timeout 5 scripts/calc.sh div 5 0 >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "scripts/calc.sh div 5 0 should exit with status 1 (it exited with $code)."
[ ! -s "$tmp/o" ] || fail "The division error message belongs on stderr, not stdout."
[ -s "$tmp/e" ] || fail "scripts/calc.sh div 5 0 should explain the problem on stderr."
timeout 5 scripts/calc.sh pow 2 3 >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "An unknown operation like pow should exit with status 2 (it exited with $code)."
grep -qi usage "$tmp/e" || fail "An unknown operation should print a message starting with usage: on stderr."
timeout 5 scripts/calc.sh >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "scripts/calc.sh without arguments should exit with status 2 (it exited with $code)."`,
      },
      {
        id: 'confirm',
        check: `${HELPERS}
need scripts/confirm.sh
ans() { printf '%s\\n' "$1" | timeout 5 scripts/confirm.sh 2>/dev/null; }
for a in y Y yes Yes YES; do
  [ "$(ans "$a")" = "Continuing" ] || fail "Typing $a should print: Continuing"
done
for a in n N no No NO; do
  [ "$(ans "$a")" = "Stopped" ] || fail "Typing $a should print: Stopped"
done
printf 'maybe\\n' | timeout 5 scripts/confirm.sh >"$tmp/o" 2>"$tmp/e"
code=$?
[ "$code" = 1 ] || fail "Any other answer should exit with status 1 (it exited with $code)."
[ ! -s "$tmp/o" ] || fail "For an answer that is not yes or no, nothing should go to stdout."
[ -s "$tmp/e" ] || fail "For an answer that is not yes or no, print: Please answer yes or no to stderr."`,
      },
    ],
  },

  'arrays-and-words': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'fruits',
        check: `${HELPERS}
need scripts/fruits.sh
[ "$(out scripts/fruits.sh)" = "$(printf 'Count: 3\\napple\\nbanana\\ncherry')" ] || fail "scripts/fruits.sh should keep apple, banana and cherry in an array and print Count: 3 and then each fruit on its own line."
grep -q '(' scripts/fruits.sh || fail "Store the fruits in a Bash array, like: fruits=(apple banana cherry)"`,
      },
      {
        id: 'reverse',
        check: `${HELPERS}
need scripts/reverse.sh
[ "$(out scripts/reverse.sh a b c)" = "$(printf 'c\\nb\\na')" ] || fail "scripts/reverse.sh a b c should print c, b and a on separate lines."
[ "$(out scripts/reverse.sh "x y" z)" = "$(printf 'z\\nx y')" ] || fail "An argument with a space is one item. scripts/reverse.sh 'x y' z should print z and then x y."
[ "$(out scripts/reverse.sh one)" = "one" ] || fail "scripts/reverse.sh one should print: one"`,
      },
      {
        id: 'count',
        check: `${HELPERS}
need scripts/count.sh
[ "$(out scripts/count.sh pear apple pear fig apple pear)" = "$(printf 'apple 2\\nfig 1\\npear 3')" ] || fail "scripts/count.sh pear apple pear fig apple pear should print each different word with its count, sorted by word: apple 2, fig 1, pear 3."
[ "$(out scripts/count.sh x)" = "x 1" ] || fail "scripts/count.sh x should print: x 1"`,
      },
      {
        id: 'longest',
        check: `${HELPERS}
need scripts/longest.sh
[ "$(out scripts/longest.sh sun planet moon)" = "planet 6" ] || fail "scripts/longest.sh sun planet moon should print: planet 6"
[ "$(out scripts/longest.sh cat dog)" = "cat 3" ] || fail "When two words are equally long the first one wins: scripts/longest.sh cat dog should print: cat 3"
[ "$(out scripts/longest.sh a)" = "a 1" ] || fail "scripts/longest.sh a should print: a 1"`,
      },
    ],
  },

  'string-handling': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'len',
        check: `${HELPERS}
need scripts/len.sh
[ "$(out scripts/len.sh Devora)" = "Devora has 6 letters" ] || fail "scripts/len.sh Devora should print: Devora has 6 letters"
[ "$(out scripts/len.sh a)" = "a has 1 letters" ] || fail "scripts/len.sh a should print: a has 1 letters"`,
      },
      {
        id: 'title',
        check: `${HELPERS}
need scripts/title.sh
[ "$(out scripts/title.sh dEVORA)" = "Devora" ] || fail "scripts/title.sh dEVORA should print: Devora (first letter capital, the rest small)."
[ "$(out scripts/title.sh GRACE)" = "Grace" ] || fail "scripts/title.sh GRACE should print: Grace"
[ "$(out scripts/title.sh ada)" = "Ada" ] || fail "scripts/title.sh ada should print: Ada"`,
      },
      {
        id: 'rename',
        check: `${HELPERS}
need scripts/rename.sh
set -- notes.txt notes.md a.b.txt a.b.md readme readme draft.txt.bak draft.txt.bak
while [ $# -gt 0 ]; do
  name=$1; want=$2; shift 2
  got=$(out scripts/rename.sh "$name")
  [ "$got" = "$want" ] || fail "scripts/rename.sh $name should print $want (it printed: $got). Only a .txt at the very end changes to .md."
done`,
      },
      {
        id: 'parts',
        check: `${HELPERS}
need scripts/parts.sh
[ "$(out scripts/parts.sh /var/log/syslog.1.gz)" = "$(printf 'dir: /var/log\\nfile: syslog.1.gz\\next: gz')" ] || fail "scripts/parts.sh /var/log/syslog.1.gz should print three lines: dir: /var/log, file: syslog.1.gz and ext: gz."
[ "$(out scripts/parts.sh /a/b/report.txt)" = "$(printf 'dir: /a/b\\nfile: report.txt\\next: txt')" ] || fail "scripts/parts.sh /a/b/report.txt should print dir: /a/b, file: report.txt and ext: txt."`,
      },
      {
        id: 'slug',
        check: `${HELPERS}
need scripts/slug.sh
[ "$(out scripts/slug.sh "Hello World From DevoraCamp")" = "hello-world-from-devoracamp" ] || fail "scripts/slug.sh 'Hello World From DevoraCamp' should print: hello-world-from-devoracamp"
[ "$(out scripts/slug.sh "Learn Bash Fast")" = "learn-bash-fast" ] || fail "scripts/slug.sh 'Learn Bash Fast' should print: learn-bash-fast"
[ "$(out scripts/slug.sh One)" = "one" ] || fail "scripts/slug.sh One should print: one"`,
      },
    ],
  },

  'csv-processing': {
    setup: `mkdir -p scripts data
cat > data/sales.csv <<'EOS'
date,product,qty,price
2024-01-03,keyboard,2,25
2024-01-04,mouse,5,10
2024-01-05,keyboard,1,25
2024-01-07,monitor,1,150
2024-01-09,mouse,3,10
EOS
`,
    tasks: [
      {
        id: 'columns',
        check: `${HELPERS}${CSVS}
need scripts/columns.sh
[ "$(out scripts/columns.sh "$tmp/csv1")" = "$(printf '1: date\\n2: product\\n3: qty\\n4: price')" ] || fail "scripts/columns.sh CSV should print the column names of the first line, numbered like: 1: date"
[ "$(out scripts/columns.sh "$tmp/csv3")" = "$(printf '1: id\\n2: name')" ] || fail "scripts/columns.sh gave the wrong result for a second file. Read the names from the header line."`,
      },
      {
        id: 'revenue',
        check: `${HELPERS}${CSVS}
need scripts/revenue.sh
[ "$(out scripts/revenue.sh "$tmp/csv1")" = "Revenue: 305" ] || fail "scripts/revenue.sh CSV should print Revenue: N, the sum of qty times price over all rows (not the header). For the test file that is 305."
[ "$(out scripts/revenue.sh "$tmp/csv2")" = "Revenue: 50" ] || fail "scripts/revenue.sh gave the wrong total for a second file."`,
      },
      {
        id: 'units',
        check: `${HELPERS}${CSVS}
need scripts/units.sh
[ "$(out scripts/units.sh "$tmp/csv1")" = "$(printf 'keyboard 3\\nmonitor 1\\nmouse 8')" ] || fail "scripts/units.sh CSV should print every product with the total quantity sold, sorted by product, like: keyboard 3"
[ "$(out scripts/units.sh "$tmp/csv2")" = "$(printf 'notebook 4\\npen 15')" ] || fail "scripts/units.sh gave the wrong result for a second file."`,
      },
      {
        id: 'best',
        check: `${HELPERS}${CSVS}
need scripts/best.sh
[ "$(out scripts/best.sh "$tmp/csv1")" = "monitor" ] || fail "scripts/best.sh CSV should print the product with the highest revenue (qty times price, summed). For the test file that is monitor."
[ "$(out scripts/best.sh "$tmp/csv2")" = "pen" ] || fail "scripts/best.sh gave the wrong product for a second file."`,
      },
      {
        id: 'filter',
        check: `${HELPERS}${CSVS}
need scripts/only.sh
[ "$(out scripts/only.sh "$tmp/csv1" keyboard)" = "$(printf '2024-01-03,keyboard,2,25\\n2024-01-05,keyboard,1,25')" ] || fail "scripts/only.sh CSV PRODUCT should print the rows (not the header) whose product column is PRODUCT, exactly as they are in the file."
[ -z "$(out scripts/only.sh "$tmp/csv1" key)" ] || fail "scripts/only.sh must match the whole product name. key is not a product, so nothing should be printed."`,
      },
    ],
  },

  'cli-options': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'options',
        check: `${HELPERS}
need scripts/hi.sh
[ "$(out scripts/hi.sh)" = "Hello, world!" ] || fail "scripts/hi.sh without options should print: Hello, world!"
[ "$(out scripts/hi.sh -n Ada)" = "Hello, Ada!" ] || fail "scripts/hi.sh -n Ada should print: Hello, Ada!"
[ "$(out scripts/hi.sh -u -n Ada)" = "HELLO, ADA!" ] || fail "scripts/hi.sh -u -n Ada should print: HELLO, ADA!"
[ "$(out scripts/hi.sh -u)" = "HELLO, WORLD!" ] || fail "scripts/hi.sh -u should print: HELLO, WORLD!"
[ "$(out scripts/hi.sh -n "Grace Hopper" -u)" = "HELLO, GRACE HOPPER!" ] || fail "Options may come in any order, and a name with a space must stay in one piece."`,
      },
      {
        id: 'help-errors',
        check: `${HELPERS}
need scripts/hi.sh
timeout 5 scripts/hi.sh -h >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 0 ] || fail "scripts/hi.sh -h should exit with status 0 (it exited with $code)."
grep -qi '^usage' "$tmp/o" || fail "scripts/hi.sh -h should print a usage message on stdout, starting with usage:"
timeout 5 scripts/hi.sh -x >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "An unknown option like -x should exit with status 2 (it exited with $code)."
[ ! -s "$tmp/o" ] || fail "For a wrong option, the usage message belongs on stderr, not stdout."
[ -s "$tmp/e" ] || fail "For a wrong option, print a usage message on stderr."
timeout 5 scripts/hi.sh -n >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "-n without a name should exit with status 2 (it exited with $code)."`,
      },
      {
        id: 'head2',
        check: `${HELPERS}
need scripts/head2.sh
printf 'line1\\nline2\\nline3\\nline4\\nline5\\nline6\\n' > "$tmp/six"
[ "$(out scripts/head2.sh "$tmp/six")" = "$(printf 'line1\\nline2\\nline3')" ] || fail "scripts/head2.sh FILE should print the first 3 lines of FILE."
[ "$(out scripts/head2.sh -n 5 "$tmp/six")" = "$(printf 'line1\\nline2\\nline3\\nline4\\nline5')" ] || fail "scripts/head2.sh -n 5 FILE should print the first 5 lines."
[ "$(out scripts/head2.sh -n 1 "$tmp/six")" = "line1" ] || fail "scripts/head2.sh -n 1 FILE should print only the first line."`,
      },
      {
        id: 'copyfile',
        check: `${HELPERS}
need scripts/copyfile.sh
echo data > "$tmp/src.txt"
[ -z "$(out scripts/copyfile.sh "$tmp/src.txt" "$tmp/dst1.txt")" ] || fail "Without -v, scripts/copyfile.sh should copy quietly."
[ "$(cat "$tmp/dst1.txt" 2>/dev/null)" = "data" ] || fail "scripts/copyfile.sh SRC DEST should copy SRC to DEST."
[ "$(out scripts/copyfile.sh -v "$tmp/src.txt" "$tmp/dst2.txt")" = "copied $tmp/src.txt -> $tmp/dst2.txt" ] || fail "With -v it should print: copied SRC -> DEST (with the two names you gave)."
[ "$(cat "$tmp/dst2.txt" 2>/dev/null)" = "data" ] || fail "With -v the file must be copied too."
timeout 5 scripts/copyfile.sh "$tmp/nothing" "$tmp/dst3.txt" >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "A missing source should exit with status 1 (it exited with $code)."
[ -s "$tmp/e" ] || fail "A missing source should be explained on stderr."
timeout 5 scripts/copyfile.sh >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 2 ] || fail "scripts/copyfile.sh without SRC and DEST should exit with status 2 (it exited with $code)."`,
      },
    ],
  },

  'jobs-and-retries': {
    setup: `mkdir -p scripts
cat > scripts/slowjob.sh <<'EOS'
#!/bin/bash
sleep 1
echo "job $1 finished"
EOS
chmod +x scripts/slowjob.sh
`,
    tasks: [
      {
        id: 'retry',
        check: `${HELPERS}
need scripts/retry.sh
cat > "$tmp/flaky.sh" <<'EOS'
#!/bin/bash
n=$(cat "$1" 2>/dev/null || echo 0)
n=$((n + 1))
echo "$n" > "$1"
[ "$n" -ge 3 ]
EOS
chmod +x "$tmp/flaky.sh"
got=$(timeout 10 scripts/retry.sh 3 true 2>/dev/null </dev/null)
code=$?
[ "$got" = "attempt 1" ] && [ "$code" = 0 ] || fail "scripts/retry.sh 3 true should print attempt 1 and exit with status 0."
got=$(timeout 10 scripts/retry.sh 3 false 2>/dev/null </dev/null)
code=$?
[ "$got" = "$(printf 'attempt 1\\nattempt 2\\nattempt 3')" ] || fail "scripts/retry.sh 3 false should try 3 times and print attempt 1, attempt 2 and attempt 3."
[ "$code" = 1 ] || fail "When every attempt fails, scripts/retry.sh should exit with status 1 (it exited with $code)."
got=$(timeout 10 scripts/retry.sh 5 "$tmp/flaky.sh" "$tmp/count" 2>/dev/null </dev/null)
code=$?
[ "$got" = "$(printf 'attempt 1\\nattempt 2\\nattempt 3')" ] || fail "It should stop at the first success. A command that works on the third try should give attempt 1, 2 and 3 only."
[ "$code" = 0 ] || fail "When an attempt works, scripts/retry.sh should exit with status 0 (it exited with $code)."`,
      },
      {
        id: 'check',
        check: `${HELPERS}
need scripts/check.sh
touch "$tmp/f1" "$tmp/f2"
got=$(timeout 5 scripts/check.sh "$tmp/f1" "$tmp/f2" "$tmp/nope" 2>/dev/null </dev/null)
code=$?
[ "$got" = "$(printf 'ok %s\\nok %s\\nFAIL %s' "$tmp/f1" "$tmp/f2" "$tmp/nope")" ] || fail "scripts/check.sh FILE... should print ok FILE for each readable file and FAIL FILE for each one that is missing, in the order given."
[ "$code" = 1 ] || fail "With one missing file the exit status should be 1 (it exited with $code)."
timeout 5 scripts/check.sh "$tmp/nope" "$tmp/nope2" >/dev/null 2>&1 </dev/null
code=$?
[ "$code" = 2 ] || fail "With two missing files the exit status should be 2, the number of failures (it exited with $code)."
timeout 5 scripts/check.sh "$tmp/f1" "$tmp/f2" >/dev/null 2>&1 </dev/null || fail "When every file is fine the exit status should be 0."`,
      },
      {
        id: 'parallel',
        check: `${HELPERS}
need scripts/parallel.sh
[ -x scripts/slowjob.sh ] || fail "scripts/slowjob.sh is missing or not executable. Do not remove it."
s=$(date +%s)
got=$(timeout 10 scripts/parallel.sh 2>/dev/null </dev/null)
e=$(date +%s)
[ "$(echo "$got" | grep -c finished)" = 3 ] || fail "scripts/parallel.sh should run slowjob.sh 1, 2 and 3 so that three lines with finished are printed."
[ "$(echo "$got" | tail -n 1)" = "All done" ] || fail "The last line printed should be: All done"
[ $((e - s)) -le 2 ] || fail "The three jobs should run at the same time. Start each one with & and then use wait. Yours took $((e - s)) seconds."`,
      },
      {
        id: 'limit',
        check: `${HELPERS}
need scripts/limit.sh
got=$(timeout 10 scripts/limit.sh 1 sleep 3 2>/dev/null </dev/null)
code=$?
[ "$got" = "timed out" ] && [ "$code" = 1 ] || fail "scripts/limit.sh 1 sleep 3 should stop the command after 1 second, print timed out and exit with status 1."
got=$(timeout 10 scripts/limit.sh 3 true 2>/dev/null </dev/null)
code=$?
[ -z "$got" ] && [ "$code" = 0 ] || fail "scripts/limit.sh 3 true should print nothing and exit with status 0."
got=$(timeout 10 scripts/limit.sh 3 sh -c 'exit 7' 2>/dev/null </dev/null)
code=$?
[ -z "$got" ] && [ "$code" = 7 ] || fail "When the command ends by itself, scripts/limit.sh should exit with the status of that command (here 7)."`,
      },
    ],
  },

  'file-automation': {
    setup: `mkdir -p scripts config
cat > config/app.conf <<'EOS'
name=demo
port=8080
debug_port=1234
debug=false
EOS
`,
    tasks: [
      {
        id: 'lowerall',
        check: `${HELPERS}
need scripts/lowerall.sh
mkdir "$tmp/files"
touch "$tmp/files/A.TXT" "$tmp/files/Photo.JPG" "$tmp/files/ok.md" "$tmp/files/My File.PDF"
timeout 5 scripts/lowerall.sh "$tmp/files" >/dev/null 2>&1 </dev/null || fail "scripts/lowerall.sh DIR should exit with status 0. Files that are already lower case must not make it fail."
[ "$(ls "$tmp/files")" = "$(printf 'a.txt\\nmy file.pdf\\nok.md\\nphoto.jpg')" ] || fail "scripts/lowerall.sh DIR should rename every file in DIR to lower case. Names with spaces must work too."`,
      },
      {
        id: 'setconf',
        check: `${HELPERS}
need scripts/setconf.sh
printf 'name=demo\\nport=8080\\ndebug_port=1234\\ndebug=false\\n' > "$tmp/c.conf"
timeout 5 scripts/setconf.sh port 9090 "$tmp/c.conf" >/dev/null 2>&1 </dev/null || fail "scripts/setconf.sh KEY VALUE FILE should exit with status 0."
[ "$(grep -c . "$tmp/c.conf")" = 4 ] || fail "Changing an existing key must not add or remove lines."
grep -qx 'port=9090' "$tmp/c.conf" || fail "setconf.sh port 9090 FILE should change the line port=8080 to port=9090."
grep -qx 'debug_port=1234' "$tmp/c.conf" || fail "Only the key port may change. debug_port must stay as it was."
timeout 5 scripts/setconf.sh color blue "$tmp/c.conf" >/dev/null 2>&1 </dev/null
grep -qx 'color=blue' "$tmp/c.conf" || fail "A key that is not in the file yet should be added at the end as KEY=VALUE."
[ "$(grep -c . "$tmp/c.conf")" = 5 ] || fail "Adding a new key should add exactly one line."
timeout 5 scripts/setconf.sh name "My App" "$tmp/c.conf" >/dev/null 2>&1 </dev/null
grep -qx 'name=My App' "$tmp/c.conf" || fail "A value with a space must work: setconf.sh name 'My App' FILE gives name=My App."`,
      },
      {
        id: 'bigfiles',
        check: `${HELPERS}
need scripts/bigfiles.sh
mkdir -p "$tmp/d/sub"
head -c 10 /dev/zero > "$tmp/d/small"
head -c 200 /dev/zero > "$tmp/d/big"
head -c 500 /dev/zero > "$tmp/d/sub/huge"
[ "$(out scripts/bigfiles.sh "$tmp/d" 100)" = "$(printf '%s\\n%s' "$tmp/d/big" "$tmp/d/sub/huge")" ] || fail "scripts/bigfiles.sh DIR N should print the path of every file in DIR (also in sub-folders) that is bigger than N bytes, sorted."
[ "$(out scripts/bigfiles.sh "$tmp/d" 300)" = "$tmp/d/sub/huge" ] || fail "scripts/bigfiles.sh DIR 300 should only print the one file that is bigger than 300 bytes."`,
      },
      {
        id: 'rotate',
        check: `${HELPERS}
need scripts/rotate.sh
echo v1 > "$tmp/app.log"
timeout 5 scripts/rotate.sh "$tmp/app.log" >/dev/null 2>&1 </dev/null || fail "scripts/rotate.sh LOG should exit with status 0."
[ -f "$tmp/app.log" ] && [ ! -s "$tmp/app.log" ] || fail "After rotating, LOG should exist and be empty."
[ "$(cat "$tmp/app.log.1" 2>/dev/null)" = v1 ] || fail "After rotating, the old content should be in LOG.1."
echo v2 > "$tmp/app.log"
timeout 5 scripts/rotate.sh "$tmp/app.log" >/dev/null 2>&1 </dev/null
echo v3 > "$tmp/app.log"
timeout 5 scripts/rotate.sh "$tmp/app.log" >/dev/null 2>&1 </dev/null
[ "$(cat "$tmp/app.log.1" 2>/dev/null)" = v3 ] || fail "After three rotations, LOG.1 should hold the newest content."
[ "$(cat "$tmp/app.log.2" 2>/dev/null)" = v2 ] || fail "LOG.2 should hold the content from the rotation before."
[ ! -e "$tmp/app.log.3" ] || fail "Keep only LOG.1 and LOG.2. The oldest copy must be deleted."`,
      },
      {
        id: 'dated',
        check: `${HELPERS}
need scripts/stamp.sh
d=$(date +%F)
timeout 5 scripts/stamp.sh "$tmp/new/reports" >/dev/null 2>&1 </dev/null || fail "scripts/stamp.sh DIR should exit with status 0."
[ -f "$tmp/new/reports/report-$d.txt" ] || fail "scripts/stamp.sh DIR should create DIR/report-YYYY-MM-DD.txt with today's date (and create DIR if it does not exist)."
[ "$(cat "$tmp/new/reports/report-$d.txt")" = "Report for $d" ] || fail "The file should contain exactly one line: Report for YYYY-MM-DD, with today's date."`,
      },
    ],
  },

  'io-and-heredocs': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'split-streams',
        check: `${HELPERS}
need scripts/runlog.sh
home=$(pwd)
mkdir "$tmp/run"
(cd "$tmp/run" && timeout 5 "$home/scripts/runlog.sh" sh -c 'echo good; echo bad >&2' >"$tmp/screen" 2>&1 </dev/null)
[ "$(cat "$tmp/run/out.txt" 2>/dev/null)" = "good" ] || fail "runlog.sh COMMAND... should save what the command prints normally into out.txt in the current folder."
[ "$(cat "$tmp/run/err.txt" 2>/dev/null)" = "bad" ] || fail "runlog.sh COMMAND... should save the error messages of the command into err.txt, not into out.txt."
[ ! -s "$tmp/screen" ] || fail "runlog.sh itself should print nothing on the screen. Both streams go to the two files."`,
      },
      {
        id: 'tee',
        check: `${HELPERS}
need scripts/both.sh
got=$(printf 'a\\nb\\n' | timeout 5 scripts/both.sh "$tmp/copy.txt" 2>/dev/null)
[ "$got" = "$(printf 'a\\nb')" ] || fail "scripts/both.sh FILE should still print everything it reads from the pipe."
[ "$(cat "$tmp/copy.txt" 2>/dev/null)" = "$(printf 'a\\nb')" ] || fail "scripts/both.sh FILE should also save what it reads into FILE."
printf 'c\\n' | timeout 5 scripts/both.sh "$tmp/copy.txt" >/dev/null 2>&1
[ "$(cat "$tmp/copy.txt" 2>/dev/null)" = "c" ] || fail "A second run should replace the old content of FILE."`,
      },
      {
        id: 'heredoc',
        check: `${HELPERS}
need scripts/mkreport.sh
home=$(pwd)
mkdir "$tmp/hd"
(cd "$tmp/hd" && timeout 5 "$home/scripts/mkreport.sh" Ada >/dev/null 2>&1 </dev/null)
(cd "$tmp/hd" && timeout 5 "$home/scripts/mkreport.sh" Grace >/dev/null 2>&1 </dev/null)
[ "$(cat "$tmp/hd/Ada.txt" 2>/dev/null)" = "$(printf 'Report for Ada\\nStatus: OK\\nOwner: Ada')" ] || fail "scripts/mkreport.sh Ada should create Ada.txt in the current folder with three lines: Report for Ada, Status: OK and Owner: Ada."
[ "$(cat "$tmp/hd/Grace.txt" 2>/dev/null)" = "$(printf 'Report for Grace\\nStatus: OK\\nOwner: Grace')" ] || fail "The name must come from the argument: mkreport.sh Grace should create Grace.txt."
grep -q '<<' scripts/mkreport.sh || fail "Write the file with a here-document (cat > FILE <<EOF ... EOF)."`,
      },
      {
        id: 'skipcomments',
        check: `${HELPERS}
need scripts/skipcomments.sh
printf '# comment\\nfirst\\n\\n   # indented comment\\n   \\nsecond line\\n' > "$tmp/conf"
[ "$(out scripts/skipcomments.sh "$tmp/conf")" = "$(printf 'first\\nsecond line')" ] || fail "scripts/skipcomments.sh FILE should print the lines of FILE that are not empty and do not start with # (a # after spaces also makes a comment)."`,
      },
      {
        id: 'quiet',
        check: `${HELPERS}
need scripts/quiet.sh
[ "$(out scripts/quiet.sh true)" = "ok" ] || fail "scripts/quiet.sh true should print: ok"
[ "$(out scripts/quiet.sh false)" = "failed" ] || fail "scripts/quiet.sh false should print: failed"
[ "$(out scripts/quiet.sh sh -c 'echo noise; echo more >&2; exit 0')" = "ok" ] || fail "quiet.sh must hide everything the command prints, on stdout and on stderr. Only ok or failed may appear."
[ "$(out scripts/quiet.sh sh -c 'echo noise; exit 3')" = "failed" ] || fail "A command that exits with a non-zero status counts as failed."`,
      },
    ],
  },

  'debugging-scripts': {
    setup: `mkdir -p scripts
cat > scripts/sizes.sh <<'EOS'
#!/bin/bash
# Prints big for numbers above 10 and small for the rest.
n=$1
if [ "$n" -gt 10 ]; then
  echo big
else
  echo small
EOS
cat > scripts/total.sh <<'EOS'
#!/bin/bash
# Prints the sum of all arguments.
total=0
for n in "$@"; do
  total=$total+$n
done
echo "$total"
EOS
cat > scripts/lines.sh <<'EOS'
#!/bin/bash
# Prints how many lines the file given as the first argument has.
wc -l < $1
EOS
chmod +x scripts/sizes.sh scripts/total.sh scripts/lines.sh
`,
    tasks: [
      {
        id: 'syntax',
        check: `${HELPERS}
need scripts/sizes.sh
bash -n scripts/sizes.sh 2>/dev/null || fail "bash -n scripts/sizes.sh still reports a syntax error. Something is not closed."
[ "$(out scripts/sizes.sh 20)" = "big" ] || fail "scripts/sizes.sh 20 should print: big"
[ "$(out scripts/sizes.sh 11)" = "big" ] || fail "scripts/sizes.sh 11 should print: big"
[ "$(out scripts/sizes.sh 10)" = "small" ] || fail "scripts/sizes.sh 10 should print: small"
[ "$(out scripts/sizes.sh 5)" = "small" ] || fail "scripts/sizes.sh 5 should print: small"`,
      },
      {
        id: 'logic',
        check: `${HELPERS}
need scripts/total.sh
[ "$(out scripts/total.sh 1 2 3)" = "6" ] || fail "scripts/total.sh 1 2 3 should print 6. Right now it glues the numbers together instead of adding them."
[ "$(out scripts/total.sh 5 -2)" = "3" ] || fail "scripts/total.sh 5 -2 should print 3."
[ "$(out scripts/total.sh 10)" = "10" ] || fail "scripts/total.sh 10 should print 10."
[ "$(out scripts/total.sh)" = "0" ] || fail "scripts/total.sh without numbers should print 0."`,
      },
      {
        id: 'quoting',
        check: `${HELPERS}
need scripts/lines.sh
printf 'a\\nb\\nc\\n' > "$tmp/my file.txt"
printf 'x\\ny\\n' > "$tmp/plain.txt"
[ "$(out scripts/lines.sh "$tmp/my file.txt" | tr -d ' ')" = "3" ] || fail "scripts/lines.sh 'my file.txt' should print 3. A file name with a space breaks it. Quote the variable."
[ "$(out scripts/lines.sh "$tmp/plain.txt" | tr -d ' ')" = "2" ] || fail "scripts/lines.sh must still work for a file name without spaces."`,
      },
      {
        id: 'trace',
        check: `${HELPERS}
need scripts/traced.sh
timeout 5 scripts/traced.sh >"$tmp/o" 2>"$tmp/e" </dev/null
grep -qx 'hello' "$tmp/o" || fail "scripts/traced.sh should print hello and done on stdout."
grep -qx 'done' "$tmp/o" || fail "scripts/traced.sh should print hello and then done."
grep -q '^+ echo hello' "$tmp/e" || fail "The trace on stderr should show the line: + echo hello. Turn tracing on with set -x before that command."
grep -q '^+ echo done' "$tmp/e" && fail "Tracing should be off again when done is printed. Use set +x before echo done."
true`,
      },
      {
        id: 'dryrun',
        check: `${HELPERS}
need scripts/deploy.sh
home=$(pwd)
mkdir "$tmp/dr"
got=$(cd "$tmp/dr" && timeout 5 "$home/scripts/deploy.sh" -n 2>/dev/null </dev/null)
[ "$got" = "$(printf 'would run: mkdir -p out\\nwould run: touch out/ready')" ] || fail "scripts/deploy.sh -n should only print what it would do: would run: mkdir -p out and would run: touch out/ready."
[ ! -e "$tmp/dr/out" ] || fail "In dry-run mode (-n) nothing may be created."
got=$(cd "$tmp/dr" && timeout 5 "$home/scripts/deploy.sh" 2>/dev/null </dev/null)
[ -z "$got" ] || fail "Without -n the script should do the work quietly and print nothing."
[ -f "$tmp/dr/out/ready" ] || fail "Without -n the script should really create out/ready."`,
      },
    ],
  },

  'pattern-matching': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'isnum',
        check: `${HELPERS}
need scripts/isnum.sh
set -- 42 yes 0 yes 007 yes abc no 4a no -5 no 3.5 no
while [ $# -gt 0 ]; do
  v=$1; want=$2; shift 2
  got=$(out scripts/isnum.sh "$v")
  [ "$got" = "$want" ] || fail "scripts/isnum.sh $v should print $want (it printed: $got). Only digits make a whole number."
done
[ "$(out scripts/isnum.sh "")" = "no" ] || fail "An empty value is not a number: scripts/isnum.sh '' should print no."`,
      },
      {
        id: 'ip',
        check: `${HELPERS}
need scripts/ip.sh
set -- 192.168.1.1 valid 255.255.255.255 valid 0.0.0.0 valid 10.0.0.256 invalid 256.1.1.1 invalid 1.2.3 invalid 1.2.3.4.5 invalid a.b.c.d invalid 1.2.3. invalid
while [ $# -gt 0 ]; do
  v=$1; want=$2; shift 2
  got=$(out scripts/ip.sh "$v")
  [ "$got" = "$want" ] || fail "scripts/ip.sh $v should print $want (it printed: $got). An IPv4 address has four numbers from 0 to 255 separated by dots."
done`,
      },
      {
        id: 'email',
        check: `${HELPERS}
need scripts/email.sh
set -- a@b.co valid ada.l@mail.example.org valid a@b invalid @b.co invalid a@.co invalid a@@b.co invalid a@b@c.de invalid
while [ $# -gt 0 ]; do
  v=$1; want=$2; shift 2
  got=$(out scripts/email.sh "$v")
  [ "$got" = "$want" ] || fail "scripts/email.sh $v should print $want (it printed: $got)."
done
[ "$(out scripts/email.sh "a b@c.de")" = "invalid" ] || fail "An address with a space is not valid."`,
      },
      {
        id: 'capture',
        check: `${HELPERS}
need scripts/dateparts.sh
[ "$(out scripts/dateparts.sh 2024-05-17)" = "$(printf 'year: 2024\\nmonth: 05\\nday: 17')" ] || fail "scripts/dateparts.sh 2024-05-17 should print year: 2024, month: 05 and day: 17 on three lines."
[ "$(out scripts/dateparts.sh 1999-12-01)" = "$(printf 'year: 1999\\nmonth: 12\\nday: 01')" ] || fail "scripts/dateparts.sh 1999-12-01 gave the wrong result."
timeout 5 scripts/dateparts.sh 2024-5-17 >"$tmp/o" 2>"$tmp/e" </dev/null
code=$?
[ "$code" = 1 ] || fail "A date that is not written as YYYY-MM-DD should exit with status 1 (it exited with $code)."
[ ! -s "$tmp/o" ] || fail "For a bad date print nothing on stdout. The message goes to stderr."
[ -s "$tmp/e" ] || fail "For a bad date explain the problem on stderr."`,
      },
      {
        id: 'glob',
        check: `${HELPERS}
need scripts/countext.sh
mkdir "$tmp/g"
touch "$tmp/g/a.log" "$tmp/g/b.log" "$tmp/g/c.txt" "$tmp/g/.hidden.log"
[ "$(out scripts/countext.sh "$tmp/g" log)" = "2" ] || fail "scripts/countext.sh DIR EXT should print how many files in DIR end in .EXT. For log here that is 2 (hidden files are not counted)."
[ "$(out scripts/countext.sh "$tmp/g" txt)" = "1" ] || fail "scripts/countext.sh DIR txt should print 1."
[ "$(out scripts/countext.sh "$tmp/g" zip)" = "0" ] || fail "When nothing matches it should print 0. Without nullglob the pattern itself is left behind and counted."`,
      },
    ],
  },

  'signals-and-processes': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'trap-term',
        check: `${HELPERS}
need scripts/waiter.sh
scripts/waiter.sh >"$tmp/o" 2>&1 </dev/null &
pid=$!
( sleep 3; kill -KILL "$pid" 2>/dev/null ) >/dev/null 2>&1 &
guard=$!
sleep 1
kill -TERM "$pid" 2>/dev/null
wait "$pid"
code=$?
kill "$guard" 2>/dev/null
grep -qx 'waiting' "$tmp/o" || fail "scripts/waiter.sh should print waiting when it starts."
[ "$code" != 137 ] || fail "waiter.sh did not stop within 2 seconds after SIGTERM. Use trap, and sleep in short steps (a long sleep delays the trap)."
grep -q 'caught TERM' "$tmp/o" || fail "When it gets SIGTERM, waiter.sh should print: caught TERM"
[ "$code" = 0 ] || fail "After catching SIGTERM waiter.sh should exit with status 0 (it exited with $code)."`,
      },
      {
        id: 'lockfile',
        check: `${HELPERS}
need scripts/once.sh
lock="$tmp/job.lock"
got=$(timeout 5 scripts/once.sh "$lock" 2>/dev/null </dev/null)
code=$?
[ "$got" = "started" ] && [ "$code" = 0 ] || fail "scripts/once.sh LOCK should print started and exit with status 0 when LOCK does not exist."
[ ! -e "$lock" ] || fail "The lock file must be removed again when the script ends. Use a trap on EXIT."
touch "$lock"
got=$(timeout 5 scripts/once.sh "$lock" 2>/dev/null </dev/null)
code=$?
[ "$got" = "already running" ] || fail "When LOCK already exists, scripts/once.sh should print: already running"
[ "$code" = 1 ] || fail "When LOCK already exists the exit status should be 1 (it exited with $code)."
[ -e "$lock" ] || fail "A script that found the lock must not remove it. It belongs to the other run."`,
      },
      {
        id: 'subshell',
        check: `${HELPERS}
need scripts/scope.sh
home=$(pwd)
mkdir "$tmp/s"
here=$(cd "$tmp/s" && pwd)
got=$(cd "$tmp/s" && timeout 5 "$home/scripts/scope.sh" 2>/dev/null </dev/null)
[ "$got" = "$(printf '%s\\n/tmp\\n%s' "$here" "$here")" ] || fail "scripts/scope.sh should print the current folder, then /tmp (printed from inside a subshell that went there), then the current folder again. The subshell must not change where the script is."`,
      },
      {
        id: 'pidfile',
        check: `${HELPERS}
need scripts/pidfile.sh
scripts/pidfile.sh "$tmp/pid" >/dev/null 2>&1 </dev/null &
p=$!
sleep 1
got=$(cat "$tmp/pid" 2>/dev/null)
kill "$p" 2>/dev/null
[ -n "$got" ] || fail "scripts/pidfile.sh FILE should write its own process id into FILE."
[ "$got" = "$p" ] || fail "The number in FILE should be the process id of the script itself. The special variable \\$\\$ holds it."`,
      },
    ],
  },

  'health-check': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'diskwarn',
        check: `${HELPERS}
need scripts/diskwarn.sh
cat > "$tmp/df" <<'EOF'
Filesystem     1024-blocks    Used Available Capacity Mounted on
/dev/sda1          1000000  900000    100000      90% /
tmpfs               500000       0    500000       0% /dev/shm
/dev/sdb1          2000000 1500000    500000      75% /data
EOF
got=$(timeout 5 scripts/diskwarn.sh 80 < "$tmp/df" 2>/dev/null)
code=$?
[ "$got" = "WARN / 90%" ] || fail "With limit 80 only / (90%) is too full. scripts/diskwarn.sh 80 should read the df output on stdin and print: WARN / 90%"
[ "$code" = 1 ] || fail "When a warning was printed the exit status should be 1 (it exited with $code)."
got=$(timeout 5 scripts/diskwarn.sh 70 < "$tmp/df" 2>/dev/null)
[ "$got" = "$(printf 'WARN / 90%%\\nWARN /data 75%%')" ] || fail "With limit 70 both / and /data are warnings, in the order of the input."
got=$(timeout 5 scripts/diskwarn.sh 95 < "$tmp/df" 2>/dev/null)
code=$?
[ -z "$got" ] && [ "$code" = 0 ] || fail "When every filesystem is below the limit, print nothing and exit with status 0."
got=$(timeout 5 scripts/diskwarn.sh 90 < "$tmp/df" 2>/dev/null)
[ "$got" = "WARN / 90%" ] || fail "A filesystem that is exactly at the limit counts as a warning."`,
      },
      {
        id: 'uptime',
        check: `${HELPERS}
need scripts/uptime-human.sh
set -- 93784 "1d 2h 3m" 59 "0d 0h 0m" 3600 "0d 1h 0m" 86400 "1d 0h 0m" 172799 "1d 23h 59m"
while [ $# -gt 0 ]; do
  s=$1; want=$2; shift 2
  got=$(out scripts/uptime-human.sh "$s")
  [ "$got" = "$want" ] || fail "scripts/uptime-human.sh $s should print $want (it printed: $got)."
done`,
      },
      {
        id: 'services',
        check: `${HELPERS}
need scripts/svc.sh
mkdir "$tmp/run"
echo $$ > "$tmp/run/web.pid"
sleep 0 &
dead=$!
wait "$dead"
echo "$dead" > "$tmp/run/db.pid"
echo notapid > "$tmp/run/cache.pid"
echo hello > "$tmp/run/readme.txt"
[ "$(out scripts/svc.sh "$tmp/run")" = "$(printf 'cache: stopped\\ndb: stopped\\nweb: running')" ] || fail "scripts/svc.sh DIR should look at every NAME.pid file in DIR and print NAME: running when a process with that id exists, and NAME: stopped when not. Other files are ignored."`,
      },
      {
        id: 'memory',
        check: `${HELPERS}
need scripts/memreport.sh
printf 'MemTotal:        2000000 kB\\nMemFree:          100000 kB\\nMemAvailable:     500000 kB\\nBuffers:           20000 kB\\n' > "$tmp/mem1"
printf 'MemTotal:           1000 kB\\nMemFree:            1000 kB\\nMemAvailable:       1000 kB\\n' > "$tmp/mem2"
printf 'MemTotal:           3000 kB\\nMemFree:             100 kB\\nMemAvailable:        999 kB\\n' > "$tmp/mem3"
[ "$(out scripts/memreport.sh "$tmp/mem1")" = "Memory used: 75%" ] || fail "scripts/memreport.sh FILE should print Memory used: N%, where N = (MemTotal - MemAvailable) * 100 / MemTotal. For the first test file that is 75%."
[ "$(out scripts/memreport.sh "$tmp/mem2")" = "Memory used: 0%" ] || fail "scripts/memreport.sh gave the wrong result when no memory is used. It should print 0%."
[ "$(out scripts/memreport.sh "$tmp/mem3")" = "Memory used: 66%" ] || fail "Use whole-number division: (3000 - 999) * 100 / 3000 is 66."`,
      },
    ],
  },

  'json-with-jq': {
    setup: `mkdir -p scripts data
cat > data/users.json <<'EOS'
[
  {"id": 1, "name": "Ada", "role": "admin", "active": true, "langs": ["bash", "c"]},
  {"id": 2, "name": "Grace", "role": "dev", "active": true, "langs": ["cobol"]},
  {"id": 3, "name": "Linus", "role": "dev", "active": false, "langs": ["c", "git"]}
]
EOS
`,
    tasks: [
      {
        id: 'install',
        check: `command -v jq >/dev/null 2>&1 || fail "jq is not installed yet. Install it with: sudo apk add jq"`,
      },
      {
        id: 'names',
        check: `${HELPERS}${JSONS}
need scripts/names.sh
[ "$(out scripts/names.sh "$tmp/j1")" = "$(printf 'Ada\\nGrace\\nLinus')" ] || fail "scripts/names.sh FILE should print the name of every user, one per line and without quotes."
[ "$(out scripts/names.sh "$tmp/j2")" = "$(printf 'Zed\\nAmy\\nBo')" ] || fail "scripts/names.sh gave the wrong result for a second file."`,
      },
      {
        id: 'active',
        check: `${HELPERS}${JSONS}
need scripts/active.sh
[ "$(out scripts/active.sh "$tmp/j1")" = "$(printf 'Ada\\nGrace')" ] || fail "scripts/active.sh FILE should print the names of the users whose active value is true."
[ "$(out scripts/active.sh "$tmp/j2")" = "$(printf 'Amy\\nBo')" ] || fail "scripts/active.sh gave the wrong result for a second file."`,
      },
      {
        id: 'count-role',
        check: `${HELPERS}${JSONS}
need scripts/count-role.sh
[ "$(out scripts/count-role.sh "$tmp/j1" dev)" = "2" ] || fail "scripts/count-role.sh FILE ROLE should print how many users have that role. For dev in the first test file that is 2."
[ "$(out scripts/count-role.sh "$tmp/j1" admin)" = "1" ] || fail "scripts/count-role.sh FILE admin should print 1 for the first test file."
[ "$(out scripts/count-role.sh "$tmp/j2" ops)" = "2" ] || fail "scripts/count-role.sh gave the wrong number for a second file."
[ "$(out scripts/count-role.sh "$tmp/j2" boss)" = "0" ] || fail "A role nobody has should print 0."`,
      },
      {
        id: 'langs',
        check: `${HELPERS}${JSONS}
need scripts/langs.sh
[ "$(out scripts/langs.sh "$tmp/j1")" = "$(printf 'bash\\nc\\ncobol\\ngit')" ] || fail "scripts/langs.sh FILE should print every language that any user knows, once and sorted: bash, c, cobol and git for the first test file."
[ "$(out scripts/langs.sh "$tmp/j2")" = "$(printf 'go\\nrust')" ] || fail "scripts/langs.sh gave the wrong result for a second file."`,
      },
    ],
  },

  'portable-sh': {
    setup: `mkdir -p scripts
`,
    tasks: [
      {
        id: 'shebang',
        check: `${HELPERS}
need scripts/hello-sh.sh
head -n 1 scripts/hello-sh.sh | grep -Eq '^#!/bin/sh[[:space:]]*$' || fail "The first line of scripts/hello-sh.sh should be: #!/bin/sh"
[ "$(out scripts/hello-sh.sh)" = "portable" ] || fail "scripts/hello-sh.sh should print: portable"`,
      },
      {
        id: 'upper',
        check: `${HELPERS}
need scripts/up.sh
head -n 1 scripts/up.sh | grep -Eq '^#!/bin/sh[[:space:]]*$' || fail "The first line of scripts/up.sh should be: #!/bin/sh"
[ "$(out scripts/up.sh hello)" = "HELLO" ] || fail "scripts/up.sh hello should print: HELLO (Bash-only tricks like the caret substitution do not work in plain sh)."
[ "$(out scripts/up.sh DevoraCamp)" = "DEVORACAMP" ] || fail "scripts/up.sh DevoraCamp should print: DEVORACAMP"`,
      },
      {
        id: 'lastarg',
        check: `${HELPERS}
need scripts/lastarg.sh
head -n 1 scripts/lastarg.sh | grep -Eq '^#!/bin/sh[[:space:]]*$' || fail "The first line of scripts/lastarg.sh should be: #!/bin/sh"
[ "$(out scripts/lastarg.sh a b c)" = "c" ] || fail "scripts/lastarg.sh a b c should print: c"
[ "$(out scripts/lastarg.sh only)" = "only" ] || fail "scripts/lastarg.sh only should print: only"
[ "$(out scripts/lastarg.sh "x y" "z w")" = "z w" ] || fail "An argument with a space is one argument: scripts/lastarg.sh 'x y' 'z w' should print: z w"
[ -z "$(out scripts/lastarg.sh)" ] || fail "scripts/lastarg.sh without arguments should print nothing."`,
      },
      {
        id: 'table',
        check: `${HELPERS}
need scripts/table.sh
head -n 1 scripts/table.sh | grep -Eq '^#!/bin/sh[[:space:]]*$' || fail "The first line of scripts/table.sh should be: #!/bin/sh"
got=$(out scripts/table.sh | od -An -c | tr -d ' \\n')
want=$(printf 'name\\tqty\\napple\\t3\\npear\\t12\\n' | od -An -c | tr -d ' \\n')
[ "$got" = "$want" ] || fail "scripts/table.sh should print three lines with a TAB between the two columns: name and qty, apple and 3, pear and 12. printf is the portable way to write a tab."`,
      },
    ],
  },
};

const getLab = (slug) => (typeof slug === 'string' && Object.prototype.hasOwnProperty.call(LABS, slug) ? LABS[slug] : null);

module.exports = { LABS, getLab };
