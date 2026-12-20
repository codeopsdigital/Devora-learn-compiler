// Docker labs: the setup and checks that run inside a student's terminal container.
//
// They work like the Linux labs in linux-labs.js and use the same terminal session. The `docker`
// command in the sandbox is a simulator (docker/linux/docker-sim.py), so the labs never need a
// real Docker daemon. What students read (titles, task text, hints) lives in the frontend, in
// Devora-learn/lib/labs/docker/catalog.ts. Lab slugs and task ids here must match it.
//
// setup:        sh script run as `student` in /home/student before the terminal is shown.
//               A failing `docker run` (for example a port conflict) must end in `|| true`.
// tasks[].check: sh script run as `student` in /home/student. Exit 0 means the task is done.
//               On failure, print one line that says what is still wrong. `fail "message"` does both.
//
// Every task is checked against the final state of the terminal, so a task must never fail
// because the student did a later task. Avoid `${...}` in these template strings: JavaScript
// would expand it.

// Shell helpers every check can use.
const HELPERS = `
exists() { docker inspect --type container "$1" >/dev/null 2>&1; }
status() { docker inspect --type container -f '{{.State.Status}}' "$1" 2>/dev/null; }
running() { [ "$(status "$1")" = running ]; }
need_running() {
  exists "$1" || fail "There is no container named $1 yet."
  running "$1" || fail "The container $1 exists but is not running."
}
has_image() { docker images --format '{{.Repository}}:{{.Tag}}' | grep -qx "$1"; }
host_port() { docker port "$1" "$2" 2>/dev/null | head -n 1 | cut -d: -f2; }
served() { curl -s "localhost:$1" 2>/dev/null | grep -q "$2"; }
`;

const task = (id, check) => ({ id, check: HELPERS + check });

const LABS = {
  'first-containers': {
    setup: '',
    tasks: [
      task('pull', `
has_image alpine:3.20 || fail "The alpine:3.20 image is not on this machine yet."`),
      task('hello', `
[ -f hello.txt ] || fail "hello.txt does not exist yet."
grep -q 'Hello from Docker!' hello.txt || fail "hello.txt does not have the output of the hello-world container."`),
      task('greeting', `
[ -f greeting.txt ] || fail "greeting.txt does not exist yet."
[ "$(cat greeting.txt)" = "Hello from Docker" ] || fail "greeting.txt should contain exactly: Hello from Docker"`),
      task('os', `
[ -f os.txt ] || fail "os.txt does not exist yet."
grep -q 'PRETTY_NAME="Alpine Linux v3.20"' os.txt || fail "os.txt should have the contents of /etc/os-release from the alpine:3.20 image."`),
      task('images', `
[ -f images.txt ] || fail "images.txt does not exist yet."
docker images --format '{{.Repository}}' | while read r; do grep -qw "$r" images.txt || exit 1; done \\
  || fail "images.txt does not list every image. Save the output of the command that lists images."`),
    ],
  },

  'background-services': {
    setup: '',
    tasks: [
      task('web', `
need_running web
docker inspect --type container -f '{{.Config.Image}}' web | grep -q '^nginx' || fail "web should run an nginx image."
[ "$(host_port web 80)" = 8080 ] || fail "Host port 8080 should lead to port 80 of web."`),
      task('fetch', `
[ -f page.txt ] || fail "page.txt does not exist yet."
grep -q 'Welcome to nginx' page.txt || fail "page.txt does not have the nginx welcome page. Request localhost:8080 with curl."`),
      task('logs', `
[ -f web-logs.txt ] || fail "web-logs.txt does not exist yet."
[ "$(wc -l < web-logs.txt | tr -d ' ')" = 3 ] || fail "web-logs.txt should have exactly 3 lines."
docker logs web > /tmp/all-logs 2>&1
while read l; do grep -qF "$l" /tmp/all-logs || exit 1; done < web-logs.txt || fail "The lines in web-logs.txt are not from the logs of web."`),
      task('cache', `
need_running cache
docker inspect --type container -f '{{.Config.Image}}' cache | grep -q '^redis' || fail "cache should run a redis image."
[ -z "$(docker port cache)" ] || fail "cache should not publish any port."`),
      task('running', `
[ -f running.txt ] || fail "running.txt does not exist yet."
grep -qx web running.txt || fail "running.txt does not list web."
grep -qx cache running.txt || fail "running.txt does not list cache."
docker ps --format '{{.Names}}' | while read n; do grep -qx "$n" running.txt || exit 1; done \\
  || fail "running.txt should list only the names of the running containers."`),
    ],
  },

  'container-lifecycle': {
    setup: `
docker run -d --name api alpine:3.20 sleep 3600 >/dev/null 2>&1 || true
docker run -d --name worker alpine:3.20 sleep 3600 >/dev/null 2>&1 || true
docker stop worker >/dev/null 2>&1 || true
docker run --name job alpine:3.20 echo "batch done" >/dev/null 2>&1 || true
docker run -d --name old-cache alpine:3.20 sleep 3600 >/dev/null 2>&1 || true
docker inspect --type container -f '{{.State.StartedAt}}' old-cache > .old-cache-started
`,
    tasks: [
      task('start', `
exists worker || fail "The container worker is gone. Start it, do not remove it."
running worker || fail "worker is still stopped."`),
      task('stop', `
exists api || fail "The container api is gone. Stop it, do not remove it."
[ "$(status api)" = exited ] || fail "api is still running."`),
      task('restart', `
n=cache
exists cache || n=old-cache
exists $n || fail "The old-cache container is gone."
running $n || fail "old-cache is not running."
[ "$(docker inspect --type container -f '{{.State.StartedAt}}' $n)" != "$(cat .old-cache-started)" ] || fail "old-cache has not been restarted yet."`),
      task('remove', `
! exists job || fail "The container job still exists."`),
      task('rename', `
exists cache || fail "There is no container named cache yet."
! exists old-cache || fail "There is still a container named old-cache."`),
    ],
  },

  'ports-and-environment': {
    setup: `
docker run -d --name blog -p 8080:80 nginx:alpine >/dev/null 2>&1 || true
docker run -d --name shop-web -p 8080:80 nginx:alpine >/dev/null 2>&1 || true
printf 'APP_MODE=production\\nLOG_LEVEL=debug\\n' > app.env
`,
    tasks: [
      task('database', `
need_running db
docker inspect --type container -f '{{.Config.Image}}' db | grep -q '^postgres' || fail "db should run a postgres image."
env=$(docker inspect --type container -f '{{.Config.Env}}' db)
echo "$env" | grep -q 'POSTGRES_PASSWORD=secret' || fail "db needs the environment variable POSTGRES_PASSWORD=secret."
echo "$env" | grep -q 'POSTGRES_DB=shop' || fail "db needs the environment variable POSTGRES_DB=shop."
[ "$(host_port db 5432)" = 5432 ] || fail "Host port 5432 should lead to port 5432 of db."`),
      task('port-conflict', `
need_running blog
[ "$(host_port blog 80)" = 8080 ] || fail "blog should keep host port 8080."
need_running shop-web
[ "$(host_port shop-web 80)" = 8081 ] || fail "shop-web should be published on host port 8081."`),
      task('env-file', `
[ -f env-out.txt ] || fail "env-out.txt does not exist yet."
grep -qx 'APP_MODE=production' env-out.txt || fail "env-out.txt does not show APP_MODE=production."
grep -qx 'LOG_LEVEL=debug' env-out.txt || fail "env-out.txt does not show LOG_LEVEL=debug."`),
      task('restart-policy', `
need_running session
docker inspect --type container -f '{{.Config.Image}}' session | grep -q '^redis' || fail "session should run a redis image."
[ "$(docker inspect --type container -f '{{.HostConfig.RestartPolicy.Name}}' session)" = unless-stopped ] || fail "session should have the restart policy unless-stopped."`),
      task('random-port', `
need_running auto
p=$(host_port auto 80)
[ -n "$p" ] || fail "auto has no published port. Publish its ports to random host ports."
[ -f auto-port.txt ] || fail "auto-port.txt does not exist yet."
[ "$(tr -d ' \\n' < auto-port.txt)" = "$p" ] || fail "auto-port.txt should contain only the host port of auto (now $p)."`),
    ],
  },

  'exec-and-inspect': {
    setup: `
docker run -d --name web -p 8080:80 nginx:alpine >/dev/null 2>&1 || true
docker run -d --name app -e APP_ENV=staging -e APP_VERSION=2.4 alpine:3.20 sleep 3600 >/dev/null 2>&1 || true
`,
    tasks: [
      task('list-files', `
[ -f html-files.txt ] || fail "html-files.txt does not exist yet."
grep -qx index.html html-files.txt || fail "html-files.txt should list the files in /usr/share/nginx/html of web."`),
      task('create-file', `
need_running app
docker exec app ls /tmp | grep -qx ready || fail "There is no /tmp/ready file inside app yet."`),
      task('ip', `
[ -f ip.txt ] || fail "ip.txt does not exist yet."
ip=$(docker inspect --type container -f '{{.NetworkSettings.IPAddress}}' web)
[ "$(tr -d ' \\n' < ip.txt)" = "$ip" ] || fail "ip.txt should contain only the IP address of web."`),
      task('version', `
[ -f version.txt ] || fail "version.txt does not exist yet."
[ "$(tr -d ' \\n' < version.txt)" = "2.4" ] || fail "version.txt should contain only the value of APP_VERSION inside app."`),
      task('copy-out', `
[ -f nginx.conf ] || fail "nginx.conf does not exist in your home directory yet."
grep -q 'worker_processes' nginx.conf || fail "nginx.conf does not look like the nginx configuration file from web."`),
    ],
  },

  'building-images': {
    setup: `
mkdir -p hello-app
printf '#!/bin/sh\\necho "Hello from my image"\\n' > hello-app/hello.sh
`,
    tasks: [
      task('dockerfile', `
f=hello-app/Dockerfile
[ -f $f ] || fail "hello-app/Dockerfile does not exist yet."
grep -qi '^FROM alpine' $f || fail "The Dockerfile should start from an alpine image."
grep -qi '^COPY' $f || fail "The Dockerfile has no COPY instruction."
grep -qi '^CMD' $f || fail "The Dockerfile has no CMD instruction."`),
      task('build', `
has_image hello-app:1.0 || fail "The image hello-app:1.0 does not exist yet."`),
      task('run', `
[ -f hello-out.txt ] || fail "hello-out.txt does not exist yet."
[ "$(cat hello-out.txt)" = "Hello from my image" ] || fail "hello-out.txt should have the output of a container from hello-app:1.0."`),
      task('tag', `
has_image hello-app:1.0 || fail "The image hello-app:1.0 does not exist yet."
has_image hello-app:latest || fail "The image hello-app:latest does not exist yet."
[ "$(docker images -q hello-app:latest)" = "$(docker images -q hello-app:1.0)" ] || fail "hello-app:latest should be the same image as hello-app:1.0."`),
      task('image-id', `
[ -f image-id.txt ] || fail "image-id.txt does not exist yet."
id=$(docker images -q hello-app:1.0)
[ -n "$id" ] || fail "The image hello-app:1.0 does not exist yet."
[ "$(tr -d ' \\n' < image-id.txt)" = "$id" ] || fail "image-id.txt should contain only the ID of hello-app:1.0."`),
    ],
  },

  'dockerfile-instructions': {
    setup: `
mkdir -p webapp
echo '<h1>Docker Lab</h1>' > webapp/index.html
printf 'FROM nginx:alpine\\nCOPY index.html /usr/share/nginx/html/index.html\\n' > webapp/Dockerfile
`,
    tasks: [
      task('env', `
grep -q '^ENV SITE_NAME=devora' webapp/Dockerfile || fail "The Dockerfile has no ENV SITE_NAME=devora line yet."
has_image webapp:v1 || fail "Build the image webapp:v1 so the setting is part of it."
docker inspect --type image -f '{{.Config.Env}}' webapp:v1 | grep -q 'SITE_NAME=devora' || fail "webapp:v1 was built before you added the ENV line. Build it again."`),
      task('workdir', `
grep -q '^WORKDIR /usr/share/nginx/html' webapp/Dockerfile || fail "The Dockerfile has no WORKDIR /usr/share/nginx/html line yet."
has_image webapp:v1 || fail "Build the image webapp:v1 so the setting is part of it."
[ "$(docker inspect --type image -f '{{.Config.WorkingDir}}' webapp:v1)" = /usr/share/nginx/html ] || fail "webapp:v1 was built before you added the WORKDIR line. Build it again."`),
      task('label', `
grep -q '^LABEL course=docker' webapp/Dockerfile || fail "The Dockerfile has no LABEL course=docker line yet."
has_image webapp:v1 || fail "Build the image webapp:v1 so the label is part of it."
docker inspect --type image -f '{{.Config.Labels}}' webapp:v1 | grep -q 'course:docker' || fail "webapp:v1 was built before you added the LABEL line. Build it again."`),
      task('build', `
has_image webapp:v1 || fail "The image webapp:v1 does not exist yet."`),
      task('serve', `
need_running site
[ "$(host_port site 80)" = 8082 ] || fail "Host port 8082 should lead to port 80 of site."
docker inspect --type container -f '{{.Config.Image}}' site | grep -q '^webapp:v1$' || fail "site should run the image webapp:v1."
served 8082 'Docker Lab' || fail "The page on localhost:8082 is not your index.html."`),
    ],
  },

  'volumes-and-bind-mounts': {
    setup: `
mkdir -p site
echo '<h1>Version 1</h1>' > site/index.html
`,
    tasks: [
      task('volume', `
docker volume ls -q | grep -qx notes || fail "There is no volume named notes yet."`),
      task('write', `
docker volume ls -q | grep -qx notes || fail "There is no volume named notes yet."
docker run --rm -v notes:/data alpine:3.20 cat /data/todo.txt 2>/dev/null | grep -qx saved || fail "The notes volume has no todo.txt file with the text saved."`),
      task('persist', `
! exists writer || fail "The container writer still exists. Remove it."
docker run --rm -v notes:/data alpine:3.20 cat /data/todo.txt 2>/dev/null | grep -qx saved || fail "The data in the notes volume is gone."`),
      task('bind', `
need_running live
docker inspect --type container -f '{{json .Mounts}}' live | grep -q '"Type":"bind"' || fail "live should use a bind mount for the site folder."
[ "$(host_port live 80)" = 8083 ] || fail "Host port 8083 should lead to port 80 of live."
served 8083 'Version' || fail "localhost:8083 does not show your site."`),
      task('edit', `
need_running live
served 8083 'Version 2' || fail "localhost:8083 does not show Version 2 yet. Edit site/index.html."`),
    ],
  },

  networks: {
    setup: '',
    tasks: [
      task('network', `
docker network ls --format '{{.Name}}' | grep -qx appnet || fail "There is no network named appnet yet."`),
      task('members', `
need_running api
need_running cache
docker inspect --type container -f '{{.Config.Image}}' cache | grep -q '^redis' || fail "cache should run a redis image."
docker inspect --type container -f '{{json .NetworkSettings.Networks}}' api | grep -q appnet || fail "api is not connected to appnet."
docker inspect --type container -f '{{json .NetworkSettings.Networks}}' cache | grep -q appnet || fail "cache is not connected to appnet."`),
      task('ping', `
[ -f ping.txt ] || fail "ping.txt does not exist yet."
grep -q '1 packets received' ping.txt || fail "ping.txt should show a successful ping from api to cache."`),
      task('isolated', `
exists outsider || fail "There is no container named outsider yet."
[ -f outsider.txt ] || fail "outsider.txt does not exist yet."
grep -q 'bad address' outsider.txt || fail "outsider.txt should have the error from outsider trying to reach cache."`),
      task('connect', `
need_running outsider
docker inspect --type container -f '{{json .NetworkSettings.Networks}}' outsider | grep -q appnet || fail "outsider is not connected to appnet yet."
[ -f ping2.txt ] || fail "ping2.txt does not exist yet."
grep -q '1 packets received' ping2.txt || fail "ping2.txt should show a successful ping from outsider to cache."`),
    ],
  },

  'compose-basics': {
    setup: `
mkdir -p shop/html
echo '<h1>Welcome to the shop</h1>' > shop/html/index.html
`,
    tasks: [
      task('file', `
f=$(ls shop/docker-compose.yml shop/docker-compose.yaml shop/compose.yml shop/compose.yaml 2>/dev/null | head -n 1)
[ -n "$f" ] || fail "There is no Compose file in the shop folder yet."
grep -q 'web:' $f || fail "The Compose file has no web service."
grep -q 'nginx' $f || fail "The web service should use an nginx image."`),
      task('up', `
need_running shop-web-1
[ "$(host_port shop-web-1 80)" = 8084 ] || fail "Host port 8084 should lead to port 80 of the web service."`),
      task('page', `
[ -f shop/page.txt ] || fail "shop/page.txt does not exist yet."
grep -q 'Welcome to the shop' shop/page.txt || fail "shop/page.txt does not have your shop page. Request localhost:8084 with curl."`),
      task('cache', `
need_running shop-cache-1
docker inspect --type container -f '{{.Config.Image}}' shop-cache-1 | grep -q '^redis' || fail "The cache service should use a redis image."`),
      task('services', `
[ -f shop/services.txt ] || fail "shop/services.txt does not exist yet."
grep -qx web shop/services.txt || fail "shop/services.txt does not list web."
grep -qx cache shop/services.txt || fail "shop/services.txt does not list cache."`),
    ],
  },

  'compose-stack': {
    setup: `
mkdir -p stack/html
echo '<h1>Stack is up</h1>' > stack/html/index.html
`,
    tasks: [
      task('file', `
f=$(ls stack/docker-compose.yml stack/docker-compose.yaml stack/compose.yml stack/compose.yaml 2>/dev/null | head -n 1)
[ -n "$f" ] || fail "There is no Compose file in the stack folder yet."
for s in web db cache; do grep -q "$s:" $f || fail "The Compose file has no $s service."; done`),
      task('up', `
need_running stack-web-1
need_running stack-db-1
need_running stack-cache-1`),
      task('volume', `
docker volume ls -q | grep -qx stack_dbdata || fail "There is no volume named dbdata in the stack project yet."
docker inspect --type container -f '{{json .Mounts}}' stack-db-1 | grep -q stack_dbdata || fail "The db service does not use the dbdata volume."`),
      task('password', `
exists stack-db-1 || fail "There is no db container yet."
docker inspect --type container -f '{{.Config.Env}}' stack-db-1 | grep -q 'POSTGRES_PASSWORD=[^] ]' || fail "The db service needs a POSTGRES_PASSWORD environment variable with a value."`),
      task('depends', `
f=$(ls stack/docker-compose.yml stack/docker-compose.yaml stack/compose.yml stack/compose.yaml 2>/dev/null | head -n 1)
[ -n "$f" ] || fail "There is no Compose file in the stack folder yet."
grep -q 'depends_on' $f || fail "The web service has no depends_on yet."
grep -A4 'depends_on' $f | grep -q 'db' || fail "web should depend on db."
grep -A4 'depends_on' $f | grep -q 'cache' || fail "web should depend on cache."`),
      task('restart', `
exists stack-web-1 || fail "There is no web container yet."
[ "$(docker inspect --type container -f '{{.HostConfig.RestartPolicy.Name}}' stack-web-1)" = unless-stopped ] || fail "The web service should have restart: unless-stopped."`),
      task('page', `
served 8085 'Stack is up' || fail "localhost:8085 does not show your page. Publish port 8085 and mount stack/html."`),
    ],
  },

  cleanup: {
    setup: `
docker run --name tmp1 alpine:3.20 echo one >/dev/null 2>&1 || true
docker run --name tmp2 alpine:3.20 echo two >/dev/null 2>&1 || true
docker run -d --name keeper -v keeper-data:/data nginx:alpine >/dev/null 2>&1 || true
docker pull busybox >/dev/null 2>&1 || true
docker pull ubuntu:22.04 >/dev/null 2>&1 || true
docker volume create unused1 >/dev/null 2>&1 || true
docker volume create unused2 >/dev/null 2>&1 || true
docker network create old-net >/dev/null 2>&1 || true
`,
    tasks: [
      task('containers', `
need_running keeper
[ -z "$(docker ps -aq --filter status=exited)" ] || fail "There are still stopped containers."
[ -z "$(docker ps -aq --filter status=created)" ] || fail "There are still containers that were created but never started."`),
      task('images', `
! has_image busybox:latest || fail "The busybox image is still on this machine."
! has_image ubuntu:22.04 || fail "The ubuntu:22.04 image is still on this machine."
has_image nginx:alpine || fail "The nginx:alpine image is gone. keeper still needs it."`),
      task('volumes', `
! docker volume ls -q | grep -qx unused1 || fail "The volume unused1 still exists."
! docker volume ls -q | grep -qx unused2 || fail "The volume unused2 still exists."
docker volume ls -q | grep -qx keeper-data || fail "The volume keeper-data is gone. keeper still uses it."`),
      task('network', `
! docker network ls --format '{{.Name}}' | grep -qx old-net || fail "The network old-net still exists."`),
      task('usage', `
[ -f usage.txt ] || fail "usage.txt does not exist yet."
grep -q 'Images' usage.txt || fail "usage.txt does not have the disk usage summary of Docker."
grep -q 'Containers' usage.txt || fail "usage.txt does not have the disk usage summary of Docker."`),
    ],
  },

  'capstone-portfolio': {
    setup: `
mkdir -p portfolio
echo '<h1>My Portfolio</h1>' > portfolio/index.html
echo '<h1>About me</h1>' > portfolio/about.html
`,
    tasks: [
      task('dockerfile', `
f=portfolio/Dockerfile
[ -f $f ] || fail "portfolio/Dockerfile does not exist yet."
grep -qi '^FROM nginx' $f || fail "The Dockerfile should start from an nginx image."
grep -qi '^COPY' $f || fail "The Dockerfile has no COPY instruction."`),
      task('image', `
has_image portfolio:1.0 || fail "The image portfolio:1.0 does not exist yet."
has_image portfolio:latest || fail "The image portfolio:latest does not exist yet."`),
      task('container', `
need_running portfolio
[ "$(host_port portfolio 80)" = 8086 ] || fail "Host port 8086 should lead to port 80 of portfolio."
[ "$(docker inspect --type container -f '{{.HostConfig.RestartPolicy.Name}}' portfolio)" = unless-stopped ] || fail "portfolio should have the restart policy unless-stopped."`),
      task('verify', `
[ -f about-check.txt ] || fail "about-check.txt does not exist yet."
grep -q 'About me' about-check.txt || fail "about-check.txt does not have your about page. Request localhost:8086/about.html with curl."`),
      task('update', `
has_image portfolio:2.0 || fail "The image portfolio:2.0 does not exist yet."
need_running portfolio
[ "$(docker inspect --type container -f '{{.Config.Image}}' portfolio)" = portfolio:2.0 ] || fail "The portfolio container is not running portfolio:2.0 yet."
served 8086 'Portfolio v2' || fail "localhost:8086 does not show the new heading yet."`),
    ],
  },
};

const getLab = (slug) => (typeof slug === 'string' && Object.prototype.hasOwnProperty.call(LABS, slug) ? LABS[slug] : null);

module.exports = { LABS, getLab };
