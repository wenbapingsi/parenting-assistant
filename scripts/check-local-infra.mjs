import { readFile } from 'node:fs/promises';
import process from 'node:process';

const compose = await readFile('infra/compose/docker-compose.yml', 'utf8');
const durableCompose = await readFile('infra/compose/docker-compose.local-durable.yml', 'utf8');
const dockerfile = await readFile('Dockerfile', 'utf8');
const dockerignore = await readFile('.dockerignore', 'utf8');
const localDurableScript = await readFile('scripts/local-durable.mjs', 'utf8');
const localTcpGateway = await readFile('scripts/local-tcp-gateway.mjs', 'utf8');
const postgresInit = await readFile('infra/compose/postgres/init/001_extensions.sql', 'utf8');
const objectStorageInit = await readFile('infra/compose/object-storage/initialize.sh', 'utf8');

const requiredComposeFragments = [
  'pgvector/pgvector:',
  'redis:',
  'minio/minio:',
  'minio/mc:',
  '127.0.0.1:5432:5432',
  '127.0.0.1:6379:6379',
  '127.0.0.1:9000:9000',
  './postgres/init:/docker-entrypoint-initdb.d:ro',
  './object-storage:/init:ro',
  'OBJECT_STORAGE_BUCKET: parenting-private',
];

const violations = [];
for (const fragment of requiredComposeFragments) {
  if (!compose.includes(fragment)) {
    violations.push(`compose is missing required fragment: ${fragment}`);
  }
}

if (/image:\s*\S+:latest(?:\s|$)/m.test(compose)) {
  violations.push('local infrastructure images must use pinned tags');
}

const requiredDurableFragments = [
  "PA_LOCAL_DURABLE: 'true'",
  'PA_LOCAL_DURABLE_DEPLOYMENT: compose',
  "'127.0.0.1:3000:3000'",
  "'127.0.0.1:3212:3212'",
  "'127.0.0.1:3213:3213'",
  'local-durable-internal:',
  'internal: true',
  'local-durable-ingress:',
  'ports: !override []',
  'stop_grace_period: 30s',
  'condition: service_completed_successfully',
  "['node', 'apps/local-ops/dist/index.js', 'migrate', 'up']",
  "['node', 'apps/local-ops/dist/index.js', 'seed']",
  "['node', 'apps/api/dist/local-durable-index.js']",
  "['node', 'apps/worker/dist/local-durable-index.js']",
  "['node', 'apps/mock-channel/dist/index.js']",
  "['node', 'scripts/local-tcp-gateway.mjs']",
  'read_only: true',
  'no-new-privileges:true',
  'cap_drop:',
  'pids_limit: 64',
];
for (const fragment of requiredDurableFragments) {
  if (!durableCompose.includes(fragment)) {
    violations.push(`durable compose is missing required fragment: ${fragment}`);
  }
}

if (/['"]0\.0\.0\.0:\d+:/u.test(durableCompose)) {
  violations.push('durable compose must never publish an application port on all interfaces');
}

for (const serviceName of ['postgres', 'redis', 'api', 'worker', 'mock-channel']) {
  const service = getComposeService(durableCompose, serviceName);
  if (/^\s+- ['"]127\.0\.0\.1:\d+:\d+['"]$/mu.test(service)) {
    violations.push(`durable ${serviceName} must not publish ports directly`);
  }
}

if ((durableCompose.match(/ports: !override \[\]/gu) ?? []).length !== 2) {
  violations.push('durable PostgreSQL and Redis must both clear inherited host port bindings');
}

const gateway = getComposeService(durableCompose, 'gateway');
for (const port of [3000, 3212, 3213, 5432, 6379]) {
  if (!gateway.includes(`'127.0.0.1:${port}:${port}'`)) {
    violations.push(`durable gateway is missing loopback port ${port}`);
  }
}

for (const network of ['local-durable-internal', 'local-durable-ingress']) {
  if (!gateway.includes(`- ${network}`)) {
    violations.push(`durable gateway must join ${network}`);
  }
}

for (const serviceName of ['api', 'worker', 'mock-channel', 'postgres', 'redis']) {
  for (const network of getComposeService(durableCompose, serviceName).matchAll(
    /- (local-durable-[\w-]+)/gu,
  )) {
    if (network[1] !== 'local-durable-internal') {
      violations.push(`durable ${serviceName} must stay exclusively on the internal network`);
    }
  }
}

if (localTcpGateway.includes('process.env')) {
  violations.push('local TCP gateway must not consume environment variables or secrets');
}

for (const destination of [
  "targetHost: 'api', targetPort: 3000",
  "targetHost: 'worker', targetPort: 3212",
  "targetHost: 'mock-channel',",
  "targetHost: 'postgres', targetPort: 5432",
  "targetHost: 'redis', targetPort: 6379",
]) {
  if (!localTcpGateway.includes(destination)) {
    violations.push(`local TCP gateway is missing fixed destination: ${destination}`);
  }
}

if (/\b(?:latest|edge)\b/u.test(dockerfile) || !dockerfile.includes('node:24.18.0-')) {
  violations.push('application image must use the pinned repository Node 24 runtime');
}

for (const fragment of ['USER node', 'STOPSIGNAL SIGTERM', 'npm ci --ignore-scripts']) {
  if (!dockerfile.includes(fragment)) {
    violations.push(`application image is missing required fragment: ${fragment}`);
  }
}

for (const fragment of [
  'node_modules',
  '.env',
  '.git',
  '.npmrc',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
]) {
  if (!dockerignore.includes(fragment)) {
    violations.push(`dockerignore is missing required fragment: ${fragment}`);
  }
}

for (const prohibited of ['down -v', 'FLUSHDB', 'DROP DATABASE', 'docker volume rm']) {
  if (localDurableScript.includes(prohibited)) {
    violations.push(`local durable control script contains prohibited cleanup: ${prohibited}`);
  }
}

if (!/CREATE EXTENSION IF NOT EXISTS vector;/i.test(postgresInit)) {
  violations.push('PostgreSQL initialization must enable pgvector');
}

if (!objectStorageInit.includes('mc mb --ignore-existing')) {
  violations.push('object storage initialization must be idempotent');
}

if (!objectStorageInit.includes('mc anonymous set none')) {
  violations.push('object storage initialization must keep the bucket private');
}

function getComposeService(source, serviceName) {
  const match = new RegExp(
    `^  ${serviceName}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:\\n|^networks:)`,
    'mu',
  ).exec(source);
  if (match?.[0] === undefined) {
    violations.push(`durable compose is missing service: ${serviceName}`);
    return '';
  }
  return match[0];
}

if (violations.length > 0) {
  process.stderr.write(`Local infrastructure check failed:\n${violations.join('\n')}\n`);
  process.exitCode = 1;
}
