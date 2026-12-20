// Verifies the Bash labs in src/labs/bash-labs.js against real sandbox containers.
// For each lab: run its setup, check that no task passes yet, run the reference solution below,
// then check that every task passes.
//
//   node src/test-bash-labs.js                 all labs
//   node src/test-bash-labs.js networks        one lab
//   DEBUG=1 node src/test-bash-labs.js ...     also print what the solution commands printed
//
// Needs Docker. Builds the compiler-linux image the first time.

const { LABS } = require('./labs/bash-labs');
const linux = require('./services/linux.service');

// What a student would type to finish each lab. Written as files with heredocs, the way a student
// would save them from the editor. `\${` keeps JavaScript from expanding shell parameter syntax.
const SOLUTIONS = {
  'hello-script': `
cat > scripts/hello.sh <<'EOF'
#!/bin/bash
echo "Hello, DevoraCamp!"
EOF
chmod +x scripts/hello.sh
scripts/hello.sh > hello.txt
`,
  arguments: `
cd scripts
cat > greet.sh <<'EOF'
#!/bin/bash
name=\${1:-stranger}
echo "Hello, $name!"
EOF
cat > args.sh <<'EOF'
#!/bin/bash
echo "You gave $# arguments"
EOF
cat > shout.sh <<'EOF'
#!/bin/bash
echo "$@" | tr '[:lower:]' '[:upper:]'
EOF
chmod +x greet.sh args.sh shout.sh
`,
  decisions: `
cd scripts
cat > kind.sh <<'EOF'
#!/bin/bash
if [ -f "$1" ]; then echo file
elif [ -d "$1" ]; then echo directory
else echo missing
fi
EOF
cat > grade.sh <<'EOF'
#!/bin/bash
if [ "$1" -ge 90 ]; then echo A
elif [ "$1" -ge 80 ]; then echo B
elif [ "$1" -ge 70 ]; then echo C
else echo F
fi
EOF
cat > needname.sh <<'EOF'
#!/bin/bash
if [ $# -eq 0 ]; then
  echo "usage: needname.sh NAME" >&2
  exit 1
fi
echo "Name: $1"
EOF
cat > evenodd.sh <<'EOF'
#!/bin/bash
if [ $(( $1 % 2 )) -eq 0 ]; then echo even; else echo odd; fi
EOF
chmod +x kind.sh grade.sh needname.sh evenodd.sh
`,
  loops: `
cd scripts
cat > countdown.sh <<'EOF'
#!/bin/bash
i=$1
while [ "$i" -ge 1 ]; do
  echo "$i"
  i=$((i - 1))
done
echo "Liftoff!"
EOF
cat > listjpg.sh <<'EOF'
#!/bin/bash
for f in "$1"/*.jpg; do
  basename "$f"
done
EOF
cat > sum.sh <<'EOF'
#!/bin/bash
total=0
for n in "$@"; do
  total=$((total + n))
done
echo "$total"
EOF
cat > numbered.sh <<'EOF'
#!/bin/bash
n=1
while IFS= read -r line; do
  echo "$n: $line"
  n=$((n + 1))
done < "$1"
EOF
chmod +x countdown.sh listjpg.sh sum.sh numbered.sh
`,
  functions: `
cd scripts
cat > mathlib.sh <<'EOF'
add() { echo $(( $1 + $2 )); }
square() { echo $(( $1 * $1 )); }
is_even() { [ $(( $1 % 2 )) -eq 0 ]; }
max() {
  local m=$1; shift
  for n in "$@"; do
    if [ "$n" -gt "$m" ]; then m=$n; fi
  done
  echo "$m"
}
EOF
cat > useit.sh <<'EOF'
#!/bin/bash
source "$(dirname "$0")/mathlib.sh"
echo "Sum: $(add 2 3)"
echo "Square: $(square 4)"
EOF
chmod +x useit.sh
`,
  'log-analysis': `
cd scripts
cat > errors.sh <<'EOF'
#!/bin/bash
awk '$4 ~ /^5/ {c++} END {print c+0}' "$1"
EOF
cat > topip.sh <<'EOF'
#!/bin/bash
awk '{print $1}' "$1" | sort | uniq -c | sort -rn | head -n 1 | awk '{print $2}'
EOF
cat > statuses.sh <<'EOF'
#!/bin/bash
awk '{print $4}' "$1" | sort | uniq -c | awk '{print $2, $1}'
EOF
cat > paths.sh <<'EOF'
#!/bin/bash
awk '{print $3}' "$1" | sort -u
EOF
chmod +x errors.sh topip.sh statuses.sh paths.sh
`,
  'safe-scripts': `
cd scripts
cat > clean.sh <<'EOF'
#!/bin/bash
set -euo pipefail
# Clears the cache folder of a deployment.
echo "Cleaning cache in $DEPLOY_DIR/cache"
rm -rf "$DEPLOY_DIR/cache"
echo "Cleared $DEPLOY_DIR/cache"
EOF
cat > backup.sh <<'EOF'
#!/bin/bash
if [ $# -ne 2 ]; then
  echo "usage: backup.sh SRC DEST" >&2
  exit 2
fi
if [ ! -d "$1" ]; then
  echo "backup.sh: $1 is not a folder" >&2
  exit 1
fi
mkdir -p "$2"
tar czf "$2/backup.tar.gz" -C "$1" .
EOF
cat > tmpwork.sh <<'EOF'
#!/bin/bash
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "$tmp"
echo data > "$tmp/work.txt"
if [ "$1" = fail ]; then exit 1; fi
EOF
chmod +x clean.sh backup.sh tmpwork.sh
`,
  'report-tool': `
cat > scripts/report.sh <<'EOF'
#!/bin/bash
set -euo pipefail
if [ $# -ne 1 ]; then
  echo "usage: report.sh LOG" >&2
  exit 2
fi
if [ ! -f "$1" ]; then
  echo "report.sh: cannot read $1" >&2
  exit 1
fi
echo "Requests: $(wc -l < "$1" | tr -d ' ')"
echo "Errors: $(awk '$4 ~ /^5/ {c++} END {print c+0}' "$1")"
echo "Top IP: $(awk '{c[$1]++} END {m=0; for (i in c) if (c[i] > m) {m=c[i]; ip=i}; print ip}' "$1")"
EOF
chmod +x scripts/report.sh
scripts/report.sh logs/access.log > report.txt
`,
  'variables-and-quoting': `
cd scripts
cat > echoargs.sh <<'EOF'
#!/bin/bash
for a in "$@"; do
  echo "<$a>"
done
EOF
cat > files.sh <<'EOF'
#!/bin/bash
echo "Entries: $(ls "$1" | wc -l | tr -d ' ')"
EOF
cat > runner.sh <<'EOF'
#!/bin/bash
export SECRET=swordfish
"$(dirname "$0")/child.sh"
EOF
cat > area.sh <<'EOF'
#!/bin/bash
echo "Area: $(( $1 * $2 ))"
echo "Perimeter: $(( 2 * ($1 + $2) ))"
EOF
chmod +x echoargs.sh files.sh runner.sh area.sh
`,
  'case-and-input': `
cd scripts
cat > ext.sh <<'EOF'
#!/bin/bash
case "$1" in
  *.jpg|*.png) echo image ;;
  *.mp3|*.wav) echo audio ;;
  *.txt|*.md) echo text ;;
  *) echo unknown ;;
esac
EOF
cat > askname.sh <<'EOF'
#!/bin/bash
read -r name
echo "Nice to meet you, \${name:-stranger}!"
EOF
cat > calc.sh <<'EOF'
#!/bin/bash
if [ $# -ne 3 ]; then echo "usage: calc.sh add|sub|mul|div A B" >&2; exit 2; fi
case "$1" in
  add) echo $(( $2 + $3 )) ;;
  sub) echo $(( $2 - $3 )) ;;
  mul) echo $(( $2 * $3 )) ;;
  div)
    if [ "$3" -eq 0 ]; then echo "calc.sh: cannot divide by zero" >&2; exit 1; fi
    echo $(( $2 / $3 )) ;;
  *) echo "usage: calc.sh add|sub|mul|div A B" >&2; exit 2 ;;
esac
EOF
cat > confirm.sh <<'EOF'
#!/bin/bash
read -r answer
case "\${answer,,}" in
  y|yes) echo Continuing ;;
  n|no) echo Stopped ;;
  *) echo "Please answer yes or no" >&2; exit 1 ;;
esac
EOF
chmod +x ext.sh askname.sh calc.sh confirm.sh
`,
  'arrays-and-words': `
cd scripts
cat > fruits.sh <<'EOF'
#!/bin/bash
fruits=(apple banana cherry)
echo "Count: \${#fruits[@]}"
for f in "\${fruits[@]}"; do echo "$f"; done
EOF
cat > reverse.sh <<'EOF'
#!/bin/bash
items=("$@")
for (( i=\${#items[@]}-1; i>=0; i-- )); do
  echo "\${items[$i]}"
done
EOF
cat > count.sh <<'EOF'
#!/bin/bash
declare -A seen
for w in "$@"; do
  seen[$w]=$(( \${seen[$w]:-0} + 1 ))
done
for w in "\${!seen[@]}"; do
  echo "$w \${seen[$w]}"
done | sort
EOF
cat > longest.sh <<'EOF'
#!/bin/bash
best=""
for w in "$@"; do
  if [ "\${#w}" -gt "\${#best}" ]; then best=$w; fi
done
echo "$best \${#best}"
EOF
chmod +x fruits.sh reverse.sh count.sh longest.sh
`,
  'string-handling': `
cd scripts
cat > len.sh <<'EOF'
#!/bin/bash
echo "$1 has \${#1} letters"
EOF
cat > title.sh <<'EOF'
#!/bin/bash
w=\${1,,}
echo "\${w^}"
EOF
cat > rename.sh <<'EOF'
#!/bin/bash
case "$1" in
  *.txt) echo "\${1%.txt}.md" ;;
  *) echo "$1" ;;
esac
EOF
cat > parts.sh <<'EOF'
#!/bin/bash
p=$1
f=\${p##*/}
echo "dir: \${p%/*}"
echo "file: $f"
echo "ext: \${f##*.}"
EOF
cat > slug.sh <<'EOF'
#!/bin/bash
s=\${1,,}
echo "\${s// /-}"
EOF
chmod +x len.sh title.sh rename.sh parts.sh slug.sh
`,
  'csv-processing': `
cd scripts
cat > columns.sh <<'EOF'
#!/bin/bash
head -n 1 "$1" | tr ',' '\\n' | awk '{print NR ": " $0}'
EOF
cat > revenue.sh <<'EOF'
#!/bin/bash
awk -F, 'NR > 1 {t += $3 * $4} END {print "Revenue: " t+0}' "$1"
EOF
cat > units.sh <<'EOF'
#!/bin/bash
awk -F, 'NR > 1 {u[$2] += $3} END {for (p in u) print p, u[p]}' "$1" | sort
EOF
cat > best.sh <<'EOF'
#!/bin/bash
awk -F, 'NR > 1 {r[$2] += $3 * $4} END {for (p in r) print r[p], p}' "$1" | sort -rn | head -n 1 | awk '{print $2}'
EOF
cat > only.sh <<'EOF'
#!/bin/bash
awk -F, -v p="$2" 'NR > 1 && $2 == p' "$1"
EOF
chmod +x columns.sh revenue.sh units.sh best.sh only.sh
`,
  'cli-options': `
cd scripts
cat > hi.sh <<'EOF'
#!/bin/bash
name=world
upper=0
usage() { echo "usage: hi.sh [-u] [-n NAME]"; }
while getopts ":un:h" opt; do
  case "$opt" in
    u) upper=1 ;;
    n) name=$OPTARG ;;
    h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done
msg="Hello, $name!"
if [ "$upper" -eq 1 ]; then msg=\${msg^^}; fi
echo "$msg"
EOF
cat > head2.sh <<'EOF'
#!/bin/bash
count=3
while getopts ":n:" opt; do
  case "$opt" in
    n) count=$OPTARG ;;
    *) echo "usage: head2.sh [-n COUNT] FILE" >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
head -n "$count" "$1"
EOF
cat > copyfile.sh <<'EOF'
#!/bin/bash
verbose=0
while getopts ":v" opt; do
  case "$opt" in
    v) verbose=1 ;;
    *) echo "usage: copyfile.sh [-v] SRC DEST" >&2; exit 2 ;;
  esac
done
shift $((OPTIND - 1))
if [ $# -ne 2 ]; then echo "usage: copyfile.sh [-v] SRC DEST" >&2; exit 2; fi
if [ ! -f "$1" ]; then echo "copyfile.sh: $1 not found" >&2; exit 1; fi
cp "$1" "$2"
if [ "$verbose" -eq 1 ]; then echo "copied $1 -> $2"; fi
EOF
chmod +x hi.sh head2.sh copyfile.sh
`,
  'jobs-and-retries': `
cd scripts
cat > retry.sh <<'EOF'
#!/bin/bash
max=$1; shift
for (( n=1; n<=max; n++ )); do
  echo "attempt $n"
  if "$@" >/dev/null 2>&1; then exit 0; fi
done
exit 1
EOF
cat > check.sh <<'EOF'
#!/bin/bash
bad=0
for f in "$@"; do
  if [ -r "$f" ]; then echo "ok $f"; else echo "FAIL $f"; bad=$((bad + 1)); fi
done
exit "$bad"
EOF
cat > parallel.sh <<'EOF'
#!/bin/bash
dir=$(dirname "$0")
for i in 1 2 3; do
  "$dir/slowjob.sh" "$i" &
done
wait
echo "All done"
EOF
cat > limit.sh <<'EOF'
#!/bin/bash
secs=$1; shift
code=0
timeout "$secs" "$@" || code=$?
if [ "$code" -eq 124 ] || [ "$code" -eq 143 ]; then echo "timed out"; exit 1; fi
exit "$code"
EOF
chmod +x retry.sh check.sh parallel.sh limit.sh
`,
  'file-automation': `
cd scripts
cat > lowerall.sh <<'EOF'
#!/bin/bash
for f in "$1"/*; do
  [ -f "$f" ] || continue
  name=$(basename "$f")
  lower=$(echo "$name" | tr '[:upper:]' '[:lower:]')
  if [ "$name" != "$lower" ]; then mv "$f" "$1/$lower"; fi
done
EOF
cat > setconf.sh <<'EOF'
#!/bin/bash
key=$1; value=$2; file=$3
if grep -q "^$key=" "$file"; then
  awk -F= -v k="$key" -v v="$value" 'BEGIN{OFS="="} $1 == k {print k, v; next} {print}' "$file" > "$file.new" && mv "$file.new" "$file"
else
  echo "$key=$value" >> "$file"
fi
EOF
cat > bigfiles.sh <<'EOF'
#!/bin/bash
find "$1" -type f -size +"$2"c | sort
EOF
cat > rotate.sh <<'EOF'
#!/bin/bash
log=$1
if [ -e "$log.1" ]; then mv "$log.1" "$log.2"; fi
mv "$log" "$log.1"
: > "$log"
EOF
cat > stamp.sh <<'EOF'
#!/bin/bash
d=$(date +%F)
mkdir -p "$1"
echo "Report for $d" > "$1/report-$d.txt"
EOF
chmod +x lowerall.sh setconf.sh bigfiles.sh rotate.sh stamp.sh
`,
  'io-and-heredocs': `
cd scripts
cat > runlog.sh <<'EOF'
#!/bin/bash
"$@" > out.txt 2> err.txt
EOF
cat > both.sh <<'EOF'
#!/bin/bash
tee "$1"
EOF
cat > mkreport.sh <<'EOF'
#!/bin/bash
cat > "$1.txt" <<EOT
Report for $1
Status: OK
Owner: $1
EOT
EOF
cat > skipcomments.sh <<'EOF'
#!/bin/bash
grep -Ev '^[[:space:]]*(#|$)' "$1"
EOF
cat > quiet.sh <<'EOF'
#!/bin/bash
if "$@" >/dev/null 2>&1; then echo ok; else echo failed; fi
EOF
chmod +x runlog.sh both.sh mkreport.sh skipcomments.sh quiet.sh
`,
  'debugging-scripts': `
cd scripts
cat > sizes.sh <<'EOF'
#!/bin/bash
# Prints big for numbers above 10 and small for the rest.
n=$1
if [ "$n" -gt 10 ]; then
  echo big
else
  echo small
fi
EOF
cat > total.sh <<'EOF'
#!/bin/bash
# Prints the sum of all arguments.
total=0
for n in "$@"; do
  total=$((total + n))
done
echo "$total"
EOF
cat > lines.sh <<'EOF'
#!/bin/bash
# Prints how many lines the file given as the first argument has.
wc -l < "$1"
EOF
cat > traced.sh <<'EOF'
#!/bin/bash
set -x
echo hello
set +x
echo done
EOF
cat > deploy.sh <<'EOF'
#!/bin/bash
dry=0
if [ "$1" = "-n" ]; then dry=1; fi
run() {
  if [ "$dry" -eq 1 ]; then echo "would run: $*"; else "$@"; fi
}
run mkdir -p out
run touch out/ready
EOF
chmod +x traced.sh deploy.sh
`,
  'pattern-matching': `
cd scripts
cat > isnum.sh <<'EOF'
#!/bin/bash
if [[ $1 =~ ^[0-9]+$ ]]; then echo yes; else echo no; fi
EOF
cat > ip.sh <<'EOF'
#!/bin/bash
re='^([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3})\\.([0-9]{1,3})$'
ok=no
if [[ $1 =~ $re ]]; then
  ok=yes
  for i in 1 2 3 4; do
    if [ "\${BASH_REMATCH[$i]}" -gt 255 ]; then ok=no; fi
  done
fi
if [ "$ok" = yes ]; then echo valid; else echo invalid; fi
EOF
cat > email.sh <<'EOF'
#!/bin/bash
re='^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$'
if [[ $1 =~ $re ]]; then echo valid; else echo invalid; fi
EOF
cat > dateparts.sh <<'EOF'
#!/bin/bash
re='^([0-9]{4})-([0-9]{2})-([0-9]{2})$'
if [[ $1 =~ $re ]]; then
  echo "year: \${BASH_REMATCH[1]}"
  echo "month: \${BASH_REMATCH[2]}"
  echo "day: \${BASH_REMATCH[3]}"
else
  echo "dateparts.sh: expected YYYY-MM-DD" >&2
  exit 1
fi
EOF
cat > countext.sh <<'EOF'
#!/bin/bash
shopt -s nullglob
files=("$1"/*."$2")
echo "\${#files[@]}"
EOF
chmod +x isnum.sh ip.sh email.sh dateparts.sh countext.sh
`,
  'signals-and-processes': `
cd scripts
cat > waiter.sh <<'EOF'
#!/bin/bash
trap 'echo "caught TERM"; exit 0' TERM
echo waiting
while true; do
  sleep 1
done
EOF
cat > once.sh <<'EOF'
#!/bin/bash
lock=$1
if [ -e "$lock" ]; then echo "already running"; exit 1; fi
touch "$lock"
trap 'rm -f "$lock"' EXIT
echo started
EOF
cat > scope.sh <<'EOF'
#!/bin/bash
pwd
( cd /tmp && pwd )
pwd
EOF
cat > pidfile.sh <<'EOF'
#!/bin/bash
echo $$ > "$1"
sleep 2
EOF
chmod +x waiter.sh once.sh scope.sh pidfile.sh
`,
  'health-check': `
cd scripts
cat > diskwarn.sh <<'EOF'
#!/bin/bash
awk -v t="$1" 'NR > 1 {p = $5; sub("%", "", p); if (p + 0 >= t) {print "WARN", $6, $5; n++}} END {exit (n > 0 ? 1 : 0)}'
EOF
cat > uptime-human.sh <<'EOF'
#!/bin/bash
s=$1
echo "$((s / 86400))d $((s % 86400 / 3600))h $((s % 3600 / 60))m"
EOF
cat > svc.sh <<'EOF'
#!/bin/bash
for f in "$1"/*.pid; do
  [ -e "$f" ] || continue
  name=$(basename "$f" .pid)
  pid=$(cat "$f")
  if kill -0 "$pid" 2>/dev/null; then echo "$name: running"; else echo "$name: stopped"; fi
done
EOF
cat > memreport.sh <<'EOF'
#!/bin/bash
awk '/^MemTotal:/ {t = $2} /^MemAvailable:/ {a = $2} END {printf "Memory used: %d%%\\n", (t - a) * 100 / t}' "$1"
EOF
chmod +x diskwarn.sh uptime-human.sh svc.sh memreport.sh
`,
  'json-with-jq': `
sudo apk add jq >/dev/null 2>&1
cd scripts
cat > names.sh <<'EOF'
#!/bin/bash
jq -r '.[].name' "$1"
EOF
cat > active.sh <<'EOF'
#!/bin/bash
jq -r '.[] | select(.active) | .name' "$1"
EOF
cat > count-role.sh <<'EOF'
#!/bin/bash
jq --arg r "$2" '[.[] | select(.role == $r)] | length' "$1"
EOF
cat > langs.sh <<'EOF'
#!/bin/bash
jq -r '[.[].langs[]] | unique | .[]' "$1"
EOF
chmod +x names.sh active.sh count-role.sh langs.sh
`,
  'portable-sh': `
cd scripts
cat > hello-sh.sh <<'EOF'
#!/bin/sh
echo portable
EOF
cat > up.sh <<'EOF'
#!/bin/sh
echo "$1" | tr '[:lower:]' '[:upper:]'
EOF
cat > lastarg.sh <<'EOF'
#!/bin/sh
last=""
for a in "$@"; do
  last=$a
done
if [ $# -gt 0 ]; then echo "$last"; fi
EOF
cat > table.sh <<'EOF'
#!/bin/sh
printf '%s\\t%s\\n' name qty
printf '%s\\t%s\\n' apple 3
printf '%s\\t%s\\n' pear 12
EOF
chmod +x hello-sh.sh up.sh lastarg.sh table.sh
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
