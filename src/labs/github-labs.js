// GitHub labs: the setup and checks that run inside a student's terminal container.
//
// They work like the Linux and Docker labs and use the same terminal session. The "GitHub" the
// student pushes to is a bare repository, ~/remote.git, in the same container: there is no network
// in the sandbox, so nothing ever leaves it. What students read (titles, task text, hints) lives in
// the frontend, in Devora-learn/lib/labs/github/catalog.ts. Lab slugs and task ids here must match it.
//
// setup:        sh script run as `student` in /home/student before the terminal is shown.
// tasks[].check: sh script run as `student` in /home/student. Exit 0 means the task is done.
//               On failure, print one line that says what is still wrong. `fail "message"` does both.
//
// Every task is checked against the final state of the terminal, so a task must never fail
// because the student did a later task. Avoid `${...}` in these template strings: JavaScript
// would expand it.

// Every lab starts with the same git identity, so `git commit` works right away.
const IDENTITY = `
git config --global user.name "Student"
git config --global user.email "student@example.com"
git config --global init.defaultBranch main
git config --global pull.rebase false
`;

const LABS = {
  'first-commit': {
    setup: `${IDENTITY}
mkdir my-project
echo '<h1>My Project</h1>' > my-project/index.html
echo 'build output' > my-project/debug.log
`,
    tasks: [
      {
        id: 'init',
        check: `[ -d my-project/.git ] || fail "my-project is not a Git repository yet."`,
      },
      {
        id: 'commit',
        check: `
[ -d my-project/.git ] || fail "my-project is not a Git repository yet."
git -C my-project ls-files --error-unmatch index.html >/dev/null 2>&1 || fail "index.html is not committed yet."
git -C my-project log --format=%s 2>/dev/null | grep -qx 'Add homepage' || fail "There is no commit with the message: Add homepage"`,
      },
      {
        id: 'readme',
        check: `
[ -d my-project/.git ] || fail "my-project is not a Git repository yet."
git -C my-project ls-files --error-unmatch README.md >/dev/null 2>&1 || fail "README.md is not committed yet."
[ -s my-project/README.md ] || fail "README.md is empty. Write a line in it."`,
      },
      {
        id: 'ignore',
        check: `
[ -d my-project/.git ] || fail "my-project is not a Git repository yet."
git -C my-project ls-files --error-unmatch .gitignore >/dev/null 2>&1 || fail ".gitignore is not committed yet."
grep -qx '*.log' my-project/.gitignore || fail ".gitignore should contain the line *.log"
git -C my-project ls-files | grep -qx 'debug.log' && fail "debug.log is still tracked by Git."
true`,
      },
      {
        id: 'clean',
        check: `
[ -d my-project/.git ] || fail "my-project is not a Git repository yet."
git -C my-project rev-parse -q --verify HEAD >/dev/null || fail "There are no commits yet."
[ -z "$(git -C my-project status --porcelain)" ] || fail "There are still changes that are not committed. Run git status to see them."`,
      },
    ],
  },

  'branches-and-merging': {
    setup: `${IDENTITY}
mkdir site
git -C site init -q
echo '<h1>Site</h1>' > site/index.html
git -C site add index.html
git -C site commit -q -m 'Initial site'
`,
    tasks: [
      {
        id: 'branch',
        check: `git -C site reflog 2>/dev/null | grep -q 'moving from main to feature/navbar' || fail "You have not switched to a new branch called feature/navbar yet."`,
      },
      {
        id: 'commit',
        check: `
c=$(git -C site log --all --format=%H --grep='^Add navigation bar$' 2>/dev/null | head -n 1)
[ -n "$c" ] || fail "There is no commit with the message: Add navigation bar"
git -C site show "$c:index.html" 2>/dev/null | grep -q '<nav' || fail "That commit should add a <nav> element to index.html."`,
      },
      {
        id: 'merge',
        check: `
c=$(git -C site log --all --format=%H --grep='^Add navigation bar$' 2>/dev/null | head -n 1)
[ -n "$c" ] || fail "There is no commit with the message: Add navigation bar"
git -C site merge-base --is-ancestor "$c" main 2>/dev/null || fail "main does not have the navigation bar commit yet. Merge your branch into main."`,
      },
      {
        id: 'history',
        check: `
[ -f history.txt ] || fail "history.txt does not exist yet."
grep -q 'Add navigation bar' history.txt || fail "history.txt does not show your commits. Save the output of git log --oneline there."
grep -q 'Initial site' history.txt || fail "history.txt does not show the whole history."`,
      },
    ],
  },

  'remote-and-push': {
    setup: `${IDENTITY}
git init -q --bare remote.git
mkdir app
git -C app init -q
echo '# App' > app/README.md
git -C app add README.md
git -C app commit -q -m 'Initial app'
git -C app remote add origin /home/student/remote.git
`,
    tasks: [
      {
        id: 'push-main',
        check: `
r=$(git --git-dir=remote.git rev-parse -q --verify refs/heads/main 2>/dev/null) || fail "The remote has no main branch yet. Push your commits to origin."
git -C app merge-base --is-ancestor "$r" main 2>/dev/null || fail "The main branch on the remote does not match your main branch."`,
      },
      {
        id: 'feature',
        check: `git --git-dir=remote.git rev-parse -q --verify refs/heads/feature/login >/dev/null 2>&1 || fail "The remote has no branch called feature/login yet."`,
      },
      {
        id: 'feature-commit',
        check: `
git --git-dir=remote.git rev-parse -q --verify refs/heads/feature/login >/dev/null 2>&1 || fail "The remote has no branch called feature/login yet."
git --git-dir=remote.git log feature/login --format=%s 2>/dev/null | grep -qx 'Add login page' || fail "feature/login on the remote has no commit with the message: Add login page"`,
      },
      {
        id: 'upstream',
        check: `[ "$(git -C app config --get branch.feature/login.remote)" = origin ] || fail "feature/login does not track origin/feature/login yet. Push it with the -u option."`,
      },
      {
        id: 'clone',
        check: `
[ -d teammate/.git ] || fail "There is no teammate directory with a clone yet."
git -C teammate remote get-url origin 2>/dev/null | grep -q 'remote.git$' || fail "teammate should be a clone of remote.git."`,
      },
    ],
  },

  'merge-conflicts': {
    setup: `${IDENTITY}
mkdir team-site
cd team-site
git init -q
echo 'Hello, world' > greeting.txt
git add greeting.txt
git commit -q -m 'Add greeting'
git checkout -q -b feature/friendly
echo 'Hello, DevoraCamp students!' > greeting.txt
git commit -q -am 'Make the greeting friendly'
git checkout -q main
echo 'Welcome to DevoraCamp!' > greeting.txt
git commit -q -am 'Make the greeting official'
`,
    tasks: [
      {
        id: 'merge',
        check: `[ "$(git -C team-site rev-list --merges --count main 2>/dev/null)" -ge 1 ] || fail "main has no merge commit yet. Merge feature/friendly into main."`,
      },
      {
        id: 'markers',
        check: `
[ "$(git -C team-site rev-list --merges --count main 2>/dev/null)" -ge 1 ] || fail "Merge feature/friendly into main first."
[ -f team-site/greeting.txt ] || fail "greeting.txt is missing."
grep -qE '^(<<<<<<<|=======|>>>>>>>)' team-site/greeting.txt && fail "greeting.txt still has conflict markers (<<<<<<<, ======= or >>>>>>>)."
true`,
      },
      {
        id: 'both',
        check: `
grep -qx 'Welcome to DevoraCamp!' team-site/greeting.txt || fail "greeting.txt should keep the line: Welcome to DevoraCamp!"
grep -qx 'Hello, DevoraCamp students!' team-site/greeting.txt || fail "greeting.txt should keep the line: Hello, DevoraCamp students!"`,
      },
      {
        id: 'clean',
        check: `
[ "$(git -C team-site rev-list --merges --count main 2>/dev/null)" -ge 1 ] || fail "The merge is not finished yet."
[ -z "$(git -C team-site status --porcelain)" ] || fail "There are still changes that are not committed. Run git status to see them."`,
      },
    ],
  },
};

const getLab = (slug) => (typeof slug === 'string' && Object.prototype.hasOwnProperty.call(LABS, slug) ? LABS[slug] : null);

module.exports = { LABS, getLab };
