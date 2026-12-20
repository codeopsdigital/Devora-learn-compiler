// Verifies the Docker labs in src/labs/docker-labs.js against real sandbox containers.
// For each lab: run its setup, check that no task passes yet, run the reference solution below,
// then check that every task passes.
//
//   node src/test-docker-labs.js                 all labs
//   node src/test-docker-labs.js networks        one lab
//   DEBUG=1 node src/test-docker-labs.js ...     also print what the solution commands printed
//
// Needs Docker. Builds the compiler-linux image the first time.

const { LABS } = require('./labs/docker-labs');
const linux = require('./services/linux.service');

// What a student would type to finish each lab.
const SOLUTIONS = {
  'first-containers': `
docker pull alpine:3.20
docker run hello-world > hello.txt
docker run alpine:3.20 echo "Hello from Docker" > greeting.txt
docker run alpine:3.20 cat /etc/os-release > os.txt
docker images > images.txt
`,
  'background-services': `
docker run -d --name web -p 8080:80 nginx:alpine
curl -s localhost:8080 > page.txt
docker logs --tail 3 web > web-logs.txt
docker run -d --name cache redis:7-alpine
docker ps --format '{{.Names}}' > running.txt
`,
  'container-lifecycle': `
docker start worker
docker stop api
docker restart old-cache
docker rm job
docker rename old-cache cache
`,
  'ports-and-environment': `
docker run -d --name db -e POSTGRES_PASSWORD=secret -e POSTGRES_DB=shop -p 5432:5432 postgres:16-alpine
docker rm shop-web
docker run -d --name shop-web -p 8081:80 nginx:alpine
docker run --name printer --env-file app.env alpine:3.20 env > env-out.txt
docker run -d --name session --restart unless-stopped redis:7-alpine
docker run -d --name auto -P nginx:alpine
docker port auto 80 | head -n 1 | cut -d: -f2 > auto-port.txt
`,
  'exec-and-inspect': `
docker exec web ls /usr/share/nginx/html > html-files.txt
docker exec app touch /tmp/ready
docker inspect -f '{{.NetworkSettings.IPAddress}}' web > ip.txt
docker exec app printenv APP_VERSION > version.txt
docker cp web:/etc/nginx/nginx.conf ./nginx.conf
`,
  'building-images': `
printf 'FROM alpine:3.20\\nCOPY hello.sh /hello.sh\\nCMD ["sh", "/hello.sh"]\\n' > hello-app/Dockerfile
docker build -t hello-app:1.0 hello-app
docker run --rm hello-app:1.0 > hello-out.txt
docker tag hello-app:1.0 hello-app:latest
docker images -q hello-app:1.0 > image-id.txt
`,
  'dockerfile-instructions': `
printf 'FROM nginx:alpine\\nWORKDIR /usr/share/nginx/html\\nENV SITE_NAME=devora\\nLABEL course=docker\\nCOPY index.html /usr/share/nginx/html/index.html\\n' > webapp/Dockerfile
docker build -t webapp:v1 webapp
docker run -d --name site -p 8082:80 webapp:v1
`,
  'volumes-and-bind-mounts': `
docker volume create notes
docker run --name writer -v notes:/data alpine:3.20 sh -c "echo saved > /data/todo.txt"
docker rm writer
docker run -d --name live -p 8083:80 -v $(pwd)/site:/usr/share/nginx/html:ro nginx:alpine
echo '<h1>Version 2</h1>' > site/index.html
`,
  networks: `
docker network create appnet
docker run -d --name api --network appnet alpine:3.20 sleep 3600
docker run -d --name cache --network appnet redis:7-alpine
docker exec api ping -c 1 cache > ping.txt
docker run -d --name outsider alpine:3.20 sleep 3600
docker exec outsider ping -c 1 cache 2> outsider.txt || true
docker network connect appnet outsider
docker exec outsider ping -c 1 cache > ping2.txt
`,
  'compose-basics': `
cd shop
cat > docker-compose.yml <<'YAML'
services:
  web:
    image: nginx:alpine
    ports:
      - "8084:80"
    volumes:
      - ./html:/usr/share/nginx/html:ro
  cache:
    image: redis:7-alpine
YAML
docker compose up -d
curl -s localhost:8084 > page.txt
docker compose ps --services > services.txt
`,
  'compose-stack': `
cd stack
cat > docker-compose.yml <<'YAML'
services:
  web:
    image: nginx:alpine
    ports:
      - "8085:80"
    volumes:
      - ./html:/usr/share/nginx/html:ro
    restart: unless-stopped
    depends_on:
      - db
      - cache
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_PASSWORD: secret
    volumes:
      - dbdata:/var/lib/postgresql/data
  cache:
    image: redis:7-alpine
volumes:
  dbdata:
YAML
docker compose up -d
`,
  cleanup: `
docker container prune -f
docker rmi busybox ubuntu:22.04
docker volume rm unused1 unused2
docker network rm old-net
docker system df > usage.txt
`,
  'capstone-portfolio': `
printf 'FROM nginx:alpine\\nCOPY . /usr/share/nginx/html/\\n' > portfolio/Dockerfile
docker build -t portfolio:1.0 -t portfolio:latest portfolio
docker run -d --name portfolio -p 8086:80 --restart unless-stopped portfolio:1.0
curl -s localhost:8086/about.html > about-check.txt
echo '<h1>My Portfolio v2</h1>' > portfolio/index.html
docker build -t portfolio:2.0 portfolio
docker rm -f portfolio
docker run -d --name portfolio -p 8086:80 --restart unless-stopped portfolio:2.0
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
