import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import test from 'node:test';

import { expectedPilotErrorBody } from './local-pilot-error-response.mjs';

const compose = await readFile('infra/compose/docker-compose.local-pilot.yml', 'utf8');
const dockerfile = await readFile('infra/local-pilot/Dockerfile', 'utf8');
const dockerignore = await readFile('.dockerignore', 'utf8');
const closureScript = await readFile('infra/local-pilot/copy-production-closure.mjs', 'utf8');
const workspaceCopyScript = await readFile('infra/local-pilot/copy-runtime-workspaces.mjs', 'utf8');
const runtimePathPolicy = await readFile('infra/local-pilot/runtime-path-policy.mjs', 'utf8');
const runtimePackage = JSON.parse(await readFile('infra/local-pilot/runtime-package.json', 'utf8'));
const runtimeDatabasePackage = JSON.parse(
  await readFile('infra/local-pilot/runtime-db-package.json', 'utf8'),
);
const sourceDatabasePackage = JSON.parse(await readFile('packages/db/package.json', 'utf8'));
const repositoryPackage = JSON.parse(await readFile('package.json', 'utf8'));
const pgHba = await readFile('infra/local-pilot/pg_hba.conf', 'utf8');
const postgresqlConfig = await readFile('infra/local-pilot/postgresql.conf', 'utf8');
const postgresqlStart = await readFile('infra/local-pilot/start-postgresql.sh', 'utf8');
const bundleContract = await readFile('infra/local-pilot/bundle-contract.mjs', 'utf8');
const volumeContract = await readFile('infra/local-pilot/volume-contract.mjs', 'utf8');
const tcpIngress = await readFile('infra/local-pilot/tcp-ingress.mjs', 'utf8');
const controlScript = await readFile('scripts/local-pilot.mjs', 'utf8');
const liveE2eGate = await readFile('scripts/local-pilot-e2e.live.mjs', 'utf8');
const liveImageGate = await readFile('scripts/local-pilot-image-policy.live.mjs', 'utf8');
const liveNetworkGate = await readFile('scripts/local-pilot-network-boundary.live.mjs', 'utf8');
const liveSecretMountGate = await readFile('scripts/local-pilot-secret-mount.live.mjs', 'utf8');

const secretBasenames = [
  'database-url',
  'paf2-keyring.json',
  'proof-signing-key',
  'request-id-key',
  'session-signing-key',
  'tls-certificate.pem',
  'tls-private-key.pem',
];

const secretSources = [
  'local-pilot-database-url',
  'local-pilot-paf2-keyring',
  'local-pilot-proof-signing-key',
  'local-pilot-request-id-key',
  'local-pilot-session-signing-key',
  'local-pilot-tls-certificate',
  'local-pilot-tls-private-key',
];

const postgresqlHostInputs = [
  {
    path: 'infra/local-pilot/pg_hba.conf',
    bytes: 317,
    mode: 0o644,
    sha256: '7ea12c9fd710d59bc34b20c126679ea11749e22ea4bf76cf326953e466f816bb',
  },
  {
    path: 'infra/local-pilot/postgresql.conf',
    bytes: 485,
    mode: 0o644,
    sha256: 'c7d1520975a6e8c00d310d9ff5d7be4e15f7ae1782f8ba2db7eff64420435a66',
  },
  {
    path: 'infra/local-pilot/start-postgresql.sh',
    bytes: 7_946,
    mode: 0o644,
    sha256: 'c6cee5a5a6df08cbc69e404f24c01ebbf38fc1a00ccccbd703c4dd48dbefd23b',
  },
];

test('synthetic error checks accept only the expected fields and a generated request ID', () => {
  const code = 'unauthenticated';
  const message = 'Authentication required';
  const matches = expectedPilotErrorBody(code, message);
  const error = { code, message, requestId: 'req-a1' };
  assert.match(JSON.stringify(error), matches);
  for (const invalid of [
    JSON.stringify({ code, message }),
    JSON.stringify({ ...error, code: 'forbidden' }),
    JSON.stringify({ ...error, message: 'other' }),
    JSON.stringify({ ...error, requestId: 'client-supplied' }),
    JSON.stringify({ ...error, details: {} }),
    JSON.stringify(error).replace('}', ',"requestId":"req-b2"}'),
    JSON.stringify(error) + '\n',
  ]) {
    assert.doesNotMatch(invalid, matches);
  }
});

test('standalone pilot Compose seals the exact three-service runtime', () => {
  assert.match(compose, /^name: parenting-assistant-local-pilot-v1$/mu);
  assert.deepEqual(entryNames(topLevelSection(compose, 'services')), [
    'pilot-api',
    'pilot-ingress',
    'postgresql',
  ]);
  assert.doesNotMatch(compose, /(?:^|\s)(?:extends|include):/mu);
  assert.doesNotMatch(compose, /docker-compose\.(?:yml|local-durable\.yml)/u);

  const api = sectionEntry(topLevelSection(compose, 'services'), 'pilot-api');
  const ingress = sectionEntry(topLevelSection(compose, 'services'), 'pilot-ingress');
  const postgresql = sectionEntry(topLevelSection(compose, 'services'), 'postgresql');

  assert.match(api, /image: parenting-assistant-local-pilot:synthetic-v1/u);
  assert.match(api, /dockerfile: infra\/local-pilot\/Dockerfile/u);
  assert.match(api, /target: runtime/u);
  assert.match(api, /user: '10001:10001'/u);
  assert.doesNotMatch(api, /^ {4}(?:ports|environment|env_file|entrypoint|command|privileged):/mu);
  assert.doesNotMatch(api, /host\.docker\.internal|docker\.sock/u);

  assert.deepEqual(
    [...api.matchAll(/^ {6}- source: ([a-z0-9-]+)$/gmu)].map((match) => match[1]),
    secretSources,
  );
  assert.deepEqual(
    [...api.matchAll(/^ {8}target: ([a-z0-9.-]+)$/gmu)].map((match) => match[1]),
    secretBasenames,
  );
  assert.equal((api.match(/^ {8}uid: '10001'$/gmu) ?? []).length, 7);
  assert.equal((api.match(/^ {8}gid: '10001'$/gmu) ?? []).length, 7);
  assert.equal((api.match(/^ {8}mode: 0400$/gmu) ?? []).length, 7);

  assert.match(api, /^ {4}dns:\n {6}- 127\.0\.0\.1$/mu);
  assert.match(api, /^ {4}extra_hosts:\n {6}- 'postgresql:172\.30\.253\.2'$/mu);
  assert.match(
    api,
    /local-pilot-data:\n {8}ipv4_address: 172\.30\.253\.3\n {8}interface_name: eth0\n {8}priority: 1000/u,
  );
  assert.match(
    api,
    /local-pilot-app-ingress:\n {8}ipv4_address: 172\.30\.252\.2\n {8}interface_name: eth1\n {8}priority: 100/u,
  );
  assert.doesNotMatch(api, /local-pilot-frontend/u);
  assert.match(api, /path:'\/pilot\/v1\/synthetic-readiness'/u);
  assert.match(api, /readFileSync\('\/run\/secrets\/tls-certificate\.pem'\)/u);
  assert.doesNotMatch(api, /rejectUnauthorized\s*:\s*false/u);

  assert.match(ingress, /image: parenting-assistant-local-pilot-ingress:synthetic-v1/u);
  assert.match(ingress, /dockerfile: infra\/local-pilot\/Dockerfile/u);
  assert.match(ingress, /target: ingress/u);
  assert.match(ingress, /user: '10001:10001'/u);
  assert.match(ingress, /- '127\.0\.0\.1:3443:3443'/u);
  assert.match(ingress, /^ {4}init: true$/mu);
  assert.match(ingress, /^ {4}read_only: true$/mu);
  assert.match(ingress, /^ {4}cap_drop:\n {6}- ALL$/mu);
  assert.match(ingress, /^ {6}- no-new-privileges:true$/mu);
  assert.match(ingress, /^ {4}pids_limit: 64$/mu);
  assert.match(ingress, /^ {4}cpus: '0\.25'$/mu);
  assert.match(ingress, /^ {4}mem_limit: 128m$/mu);
  assert.match(ingress, /^ {8}soft: 512\n {8}hard: 512$/mu);
  assert.match(
    ingress,
    /local-pilot-frontend:\n {8}ipv4_address: 172\.30\.251\.2\n {8}interface_name: eth0\n {8}priority: 1000\n {8}gw_priority: 1/u,
  );
  assert.match(
    ingress,
    /local-pilot-app-ingress:\n {8}ipv4_address: 172\.30\.252\.3\n {8}interface_name: eth1\n {8}priority: 100\n {8}gw_priority: 0/u,
  );
  assert.match(ingress, /const tls=require\('node:tls'\)/u);
  assert.match(ingress, /host:'172\.30\.251\.2',port:3443/u);
  assert.match(ingress, /minVersion:'TLSv1\.3',maxVersion:'TLSv1\.3'/u);
  assert.match(ingress, /rejectUnauthorized:false/u);
  assert.match(ingress, /if\(!secure\)process\.exitCode=1/u);
  assert.doesNotMatch(
    ingress,
    /^ {4}(?:environment|env_file|secrets|volumes|tmpfs|entrypoint|command|privileged):/mu,
  );
  assert.doesNotMatch(ingress, /local-pilot-data|postgresql|\/run\/secrets|docker\.sock/u);

  assert.match(postgresql, /image: pgvector\/pgvector:0\.8\.1-pg17@sha256:[a-f0-9]{64}/u);
  assert.match(postgresql, /user: '999:999'/u);
  assert.match(postgresql, /source: local-pilot-postgresql-data/u);
  assert.match(postgresql, /target: \/var\/lib\/postgresql\/data/u);
  assert.match(postgresql, /nocopy: true/u);
  for (const path of ['pg_hba.conf', 'postgresql.conf', 'start-postgresql.sh']) {
    assert.match(postgresql, new RegExp(`source: ${escapeRegExp(`../local-pilot/${path}`)}`, 'u'));
    assert.match(postgresql, new RegExp(`target: /etc/parenting-pilot/${escapeRegExp(path)}`, 'u'));
  }
  assert.equal((postgresql.match(/create_host_path: false/gu) ?? []).length, 3);
  assert.match(
    postgresql,
    /entrypoint:\n {6}- \/bin\/sh\n {6}- \/etc\/parenting-pilot\/start-postgresql\.sh/u,
  );
  assert.match(
    postgresql,
    /local-pilot-data:\n {8}ipv4_address: 172\.30\.253\.2\n {8}interface_name: eth0/u,
  );
  assert.doesNotMatch(postgresql, /local-pilot-app-ingress|local-pilot-frontend/u);
  assert.match(postgresql, /^ {4}dns:\n {6}- 127\.0\.0\.1$/mu);
  assert.doesNotMatch(
    postgresql,
    /^ {4}(?:ports|environment|env_file|secrets|build|privileged):/mu,
  );

  assert.equal((compose.match(/^ {4}ports:$/gmu) ?? []).length, 1);
  assert.equal((compose.match(/^ {4}read_only: true$/gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {4}cap_drop:\n {6}- ALL$/gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {6}- no-new-privileges:true$/gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {4}pids_limit: /gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {4}cpus: /gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {4}mem_limit: /gmu) ?? []).length, 3);
  assert.equal((compose.match(/^ {4}restart: 'no'$/gmu) ?? []).length, 3);
});

test('candidate network and storage boundaries segment data, ingress and host publication', () => {
  const networks = topLevelSection(compose, 'networks');
  assert.deepEqual(entryNames(networks), [
    'local-pilot-data',
    'local-pilot-app-ingress',
    'local-pilot-frontend',
  ]);
  const dataNetwork = sectionEntry(networks, 'local-pilot-data');
  const appIngressNetwork = sectionEntry(networks, 'local-pilot-app-ingress');
  const frontendNetwork = sectionEntry(networks, 'local-pilot-frontend');
  for (const [network, name, subnet, gateway] of [
    [dataNetwork, 'parenting-assistant-local-pilot-data-v1', '172.30.253.0/29', '172.30.253.1'],
    [
      appIngressNetwork,
      'parenting-assistant-local-pilot-app-ingress-v1',
      '172.30.252.0/29',
      '172.30.252.1',
    ],
  ]) {
    assert.match(network, new RegExp(`name: ${escapeRegExp(name)}`, 'u'));
    assert.match(network, /internal: true/u);
    assert.match(network, /attachable: false/u);
    assert.match(network, /com\.docker\.network\.bridge\.enable_ip_masquerade: 'false'/u);
    assert.match(network, /com\.docker\.network\.bridge\.enable_icc: 'true'/u);
    assert.match(network, /com\.docker\.network\.bridge\.gateway_mode_ipv4: isolated/u);
    assert.match(network, new RegExp(`subnet: ${escapeRegExp(subnet)}`, 'u'));
    assert.match(network, new RegExp(`gateway: ${escapeRegExp(gateway)}`, 'u'));
  }
  assert.match(frontendNetwork, /name: parenting-assistant-local-pilot-frontend-v1/u);
  assert.match(frontendNetwork, /internal: false/u);
  assert.match(frontendNetwork, /attachable: false/u);
  assert.match(frontendNetwork, /com\.docker\.network\.bridge\.enable_ip_masquerade: 'false'/u);
  assert.match(frontendNetwork, /com\.docker\.network\.bridge\.enable_icc: 'false'/u);
  assert.match(frontendNetwork, /com\.docker\.network\.bridge\.gateway_mode_ipv4: nat/u);
  assert.match(frontendNetwork, /subnet: 172\.30\.251\.0\/29/u);
  assert.match(frontendNetwork, /gateway: 172\.30\.251\.1/u);

  const volumes = topLevelSection(compose, 'volumes');
  assert.deepEqual(entryNames(volumes), ['local-pilot-postgresql-data']);
  const volume = sectionEntry(volumes, 'local-pilot-postgresql-data');
  assert.match(volume, /name: parenting-assistant-local-pilot-postgresql-data-v1/u);
  assert.match(volume, /external: true/u);
  assert.doesNotMatch(compose, /parenting-postgres|parenting-assistant-local-durable/u);

  const secrets = topLevelSection(compose, 'secrets');
  assert.deepEqual(entryNames(secrets), secretSources);
  assert.equal((secrets.match(/\$\{PA_LOCAL_PILOT_SECRET_SOURCE_ROOT:\?/gu) ?? []).length, 7);
  for (const basename of secretBasenames) {
    assert.match(secrets, new RegExp(`/` + escapeRegExp(basename) + `$`, 'mu'));
    assert.match(dockerignore, new RegExp(`^\\*\\*/` + escapeRegExp(basename) + `$`, 'mu'));
  }

  for (const prohibited of [
    'REDIS_URL',
    'DATABASE_URL:',
    'OPENAI_API_KEY',
    'GENERATION_PROVIDER',
    'POSTGRES_PASSWORD',
    'POSTGRES_USER',
    'POSTGRES_HOST_AUTH_METHOD',
  ]) {
    assert.doesNotMatch(compose, new RegExp(escapeRegExp(prohibited), 'u'));
  }
});

test('PostgreSQL admits only the runtime role and rejects volume config drift', () => {
  const effectiveHba = pgHba
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  assert.deepEqual(effectiveHba, [
    'host parenting_pilot_synthetic_v1 parenting_pilot_synthetic_runtime_v1 172.30.253.3/32 scram-sha-256',
    'host all all 0.0.0.0/0 reject',
    'host all all ::/0 reject',
    'local all all reject',
  ]);
  assert.doesNotMatch(pgHba, /\b(?:trust|peer|ident|password|md5|cert)\b/u);

  for (const exact of [
    "data_directory = '/var/lib/postgresql/data'",
    "hba_file = '/etc/parenting-pilot/pg_hba.conf'",
    "listen_addresses = '172.30.253.2'",
    "password_encryption = 'scram-sha-256'",
    'ssl = off',
    "shared_preload_libraries = ''",
  ]) {
    assert.match(postgresqlConfig, new RegExp(`^${escapeRegExp(exact)}$`, 'mu'));
  }
  assert.doesNotMatch(postgresqlConfig, /^\s*(?:include|include_dir|include_if_exists)\b/mu);

  for (const exact of [
    "stat -c '%u:%g:%a'",
    "'999:999:700'",
    "stat -c '%u:%g:%a:%h'",
    "'999:999:600:1'",
    "stat -c '%u:%g:%a:%h:%s'",
    "'999:999:600:1:0'",
    'postgresql.auto.conf',
    "!= '17'",
    'exec postgres -D',
    'config_file=/etc/parenting-pilot/postgresql.conf',
  ]) {
    assert.match(postgresqlStart, new RegExp(escapeRegExp(exact), 'u'));
  }
  assert.doesNotMatch(postgresqlStart, /(?:rm|mv|cp|chmod|chown|truncate|tee)\b/u);
});

test('runtime PostgreSQL host inputs are byte-pinned and read through a stable descriptor', async () => {
  for (const expected of postgresqlHostInputs) {
    const [bytes, metadata] = await Promise.all([readFile(expected.path), stat(expected.path)]);
    assert.equal(bytes.byteLength, expected.bytes);
    assert.equal(metadata.mode & 0o7777, expected.mode);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
    for (const value of [expected.path, expected.sha256]) {
      assert.match(controlScript, new RegExp(escapeRegExp(value), 'u'));
    }
    assert.match(
      controlScript,
      new RegExp(`bytes: ${String(expected.bytes).split('').join('_?')}`, 'u'),
    );
  }
  for (const required of [
    'constants.O_RDONLY | constants.O_NOFOLLOW',
    'const before = fstatSync(descriptor, { bigint: true })',
    'const after = fstatSync(descriptor, { bigint: true })',
    'before.dev !== after.dev',
    'before.ino !== after.ino',
    'before.mtimeNs !== after.mtimeNs',
    'before.ctimeNs !== after.ctimeNs',
    "createHash('sha256').update(bytes).digest('hex') !== expected.sha256",
    'realpathSync(path) !== path',
    'bytes?.fill(0)',
  ]) {
    assert.match(controlScript, new RegExp(escapeRegExp(required), 'u'));
  }
});

test('dedicated image is pinned, production-only and non-root', () => {
  const pinnedBase =
    'node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d';
  assert.equal((dockerfile.match(new RegExp(escapeRegExp(pinnedBase), 'gu')) ?? []).length, 3);
  assert.match(dockerfile, /npm ci --ignore-scripts --no-audit/u);
  assert.match(dockerfile, /npm run build --workspace @parenting-assistant\/pilot-api/u);
  assert.match(dockerfile, /node infra\/local-pilot\/copy-production-closure\.mjs/u);
  assert.match(dockerfile, /node infra\/local-pilot\/copy-runtime-workspaces\.mjs/u);
  assert.match(
    dockerfile,
    /cp infra\/local-pilot\/runtime-db-package\.json \/runtime\/workspace\/packages\/db\/package\.json/u,
  );
  assert.deepEqual(runtimeDatabasePackage.exports, { '.': { default: './dist/index.js' } });
  for (const [name, version] of Object.entries(runtimeDatabasePackage.dependencies)) {
    assert.equal(sourceDatabasePackage.dependencies[name], version);
  }
  assert.equal(JSON.stringify(runtimeDatabasePackage).includes('local-pilot-purge'), false);
  assert.doesNotMatch(dockerfile, /cp -R node_modules/u);
  assert.doesNotMatch(dockerfile, /cp -R .*\/dist/u);
  assert.match(dockerfile, /ENV NODE_ENV=production/u);
  assert.match(dockerfile, /com\.parenting-assistant\.data-class="synthetic-only"/u);
  assert.match(dockerfile, /USER 10001:10001/u);
  assert.match(dockerfile, /STOPSIGNAL SIGTERM/u);
  assert.match(
    dockerfile,
    /ENTRYPOINT \["node", "apps\/pilot-api\/dist\/synthetic-https-index\.js"\]/u,
  );
  assert.match(dockerfile, /^CMD \[\]$/mu);
  const ingressStageStart = dockerfile.indexOf(`FROM ${pinnedBase} AS ingress`);
  const runtimeStageStart = dockerfile.indexOf(`FROM ${pinnedBase} AS runtime`);
  assert.ok(ingressStageStart > 0);
  assert.ok(runtimeStageStart > ingressStageStart);
  const ingressStage = dockerfile.slice(ingressStageStart, runtimeStageStart);
  assert.match(
    ingressStage,
    /com\.parenting-assistant\.runtime-profile="local-pilot-synthetic-ingress-v1"/u,
  );
  assert.match(
    ingressStage,
    /^COPY --chown=10001:10001 infra\/local-pilot\/tcp-ingress\.mjs \/app\/tcp-ingress\.mjs$/mu,
  );
  assert.equal((ingressStage.match(/^COPY /gmu) ?? []).length, 1);
  assert.match(ingressStage, /^WORKDIR \/app$/mu);
  assert.match(ingressStage, /^USER 10001:10001$/mu);
  assert.match(ingressStage, /^ENTRYPOINT \["node", "tcp-ingress\.mjs"\]$/mu);
  assert.match(ingressStage, /^CMD \[\]$/mu);
  assert.doesNotMatch(
    ingressStage,
    /(?:COPY \. \.|--from=build|\/run\/secrets|\/workspace|apps\/|packages\/|node_modules)/u,
  );
  const runtimeStage = dockerfile.slice(dockerfile.lastIndexOf('\nFROM '));
  assert.doesNotMatch(runtimeStage, /COPY \. \./u);
  assert.doesNotMatch(dockerfile, /\b(?:latest|edge)\b/u);

  assert.deepEqual(runtimePackage.dependencies, {
    '@fastify/helmet': '13.1.0',
    '@fastify/rate-limit': '10.3.0',
    fastify: '5.12.0',
    pg: '8.23.0',
    zod: '4.4.3',
  });
  assert.match(closureScript, /const directPackages = Object\.freeze/u);
  for (const prohibited of ['@alicloud', 'bullmq', 'ioredis', 'pg-cloudflare']) {
    assert.match(closureScript, new RegExp(escapeRegExp(prohibited), 'u'));
    assert.equal(Object.hasOwn(runtimePackage.dependencies, prohibited), false);
  }
  for (const excludedWorkspace of ['agent', 'channels', 'providers', 'queue']) {
    assert.doesNotMatch(
      dockerfile,
      new RegExp(`packages/${escapeRegExp(excludedWorkspace)}(?:/|\\s)`, 'u'),
    );
  }
  assert.doesNotMatch(dockerfile, /apps\/worker(?:\/|\s)/u);
  assert.match(workspaceCopyScript, /isProhibitedRuntimeArtifactPath\(nested\)/u);
  assert.match(workspaceCopyScript, /writeSafetyRuntimeIndex/u);
  assert.match(workspaceCopyScript, /export \{ evaluateSafety \} from '\.\/control-plane\.js'/u);
  assert.match(workspaceCopyScript, /copyRuntimeJavaScript/u);
  assert.match(workspaceCopyScript, /pilotApiRealTextAlphaAuthority\.test\(nested\)/u);
  assert.match(closureScript, /isProhibitedRuntimeArtifactPath\(nested\)/u);
  assert.match(closureScript, /writeSyntheticPilotApiManifest/u);
  assert.match(closureScript, /name !== '@parenting-assistant\/local-alpha-core'/u);
  for (const artifact of [
    'tests?',
    'specs?',
    'live',
    'fixtures?',
    'harness',
    'testkits?',
    'bench',
    'benchmarks?',
    "endsWith('.map')",
    "endsWith('.d.ts')",
    "endsWith('.tsbuildinfo')",
  ]) {
    assert.match(runtimePathPolicy, new RegExp(escapeRegExp(artifact), 'u'));
  }
});

test('secret-free ingress is a fixed bounded opaque TCP relay', () => {
  assert.equal(tcpIngress.length, 3_154);
  assert.equal(
    createHash('sha256').update(tcpIngress).digest('hex'),
    '9da8c391c7a1ee24cb8a2f201d3a9afcb2d536a780661b096b5606944639e5ab',
  );
  for (const required of [
    "import { createServer, connect } from 'node:net'",
    "const LISTEN_HOST = '172.30.251.2'",
    'const LISTEN_PORT = 3443',
    "const UPSTREAM_HOST = '172.30.252.2'",
    'const UPSTREAM_PORT = 3443',
    'const MAX_CONNECTIONS = 64',
    'const IDLE_TIMEOUT_MS = 30_000',
    'process.argv.length !== 2',
    'process.execArgv.length !== 0',
    'pauseOnConnect: true',
    'server.maxConnections = MAX_CONNECTIONS',
    'client.pipe(upstream)',
    'upstream.pipe(client)',
    'client.resume()',
    "process.once('SIGTERM', shutdown)",
    'exclusive: true',
  ]) {
    assert.match(tcpIngress, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.equal((tcpIngress.match(/allowHalfOpen: true/gu) ?? []).length, 2);
  for (const prohibited of [
    'process.env',
    'node:fs',
    'node:http',
    'node:https',
    'node:tls',
    'node:dns',
    'node:child_process',
    'node:worker_threads',
    'eval(',
    'console.',
    '/run/secrets',
    'postgresql',
  ]) {
    assert.doesNotMatch(tcpIngress, new RegExp(escapeRegExp(prohibited), 'u'));
  }
});

test('runtime topology and post-up proof lifetime are re-attested exactly', () => {
  for (const required of [
    "!exactJson(imageInspection?.['Config']?.['Env'], contract.imageConfig.env)",
    "imageInspection?.['Config']?.['Entrypoint']",
    'contract.imageConfig.sourceEntrypoint',
    "!hasExactDockerCommand(imageInspection?.['Config']?.['Cmd'], contract.imageConfig.sourceCmd)",
    "(imageInspection?.['Config']?.['WorkingDir'] ?? '') !== contract.imageConfig.workingDir",
    "!exactJson(container?.['Config']?.['Env'], contract.imageConfig.env)",
    "!exactJson(container?.['Config']?.['Entrypoint'], contract.imageConfig.entrypoint)",
    "!hasExactDockerCommand(container?.['Config']?.['Cmd'], contract.imageConfig.cmd)",
    "container?.['Config']?.['WorkingDir'] !== contract.imageConfig.workingDir",
    "hostConfig?.['NetworkMode'] !== contract.primaryNetwork",
    "!isEmptyDockerList(hostConfig?.['ExtraHosts'])",
    "!isEmptyDockerRecord(hostConfig?.['Tmpfs'])",
    "!isDisabledDockerInit(hostConfig?.['Init'])",
    "hostConfig?.['SecurityOpt']?.join('\\n') !== 'no-new-privileges:true'",
    "hostConfig?.['LogConfig']?.['Type'] !== 'local'",
    '!hasExactDockerMountReadOnly(hostMount, false)',
    "mount['RW'] !== true",
    "'max-file': '2'",
    "'max-size': '5m'",
    "!isEmptyRecord(volume['Options'])",
    'networkState.configuredIds.add(attachment.networkId)',
    'if (attachment.attached) {',
    "networkState.endpoints.set(container['Id']",
    'state.configuredIds.size > 1',
    "!state.configuredIds.has(network?.['Id'])",
    "!exactJson(endpoint?.['IPAMConfig'], { IPv4Address: ipAddress })",
    "!exactJson(endpoint?.['DriverOpts']",
    "endpoint?.['GwPriority'] !== gwPriority",
    "container?.['State']?.['Running'] === true",
    "container?.['State']?.['Running'] === false",
    "endpoint?.['EndpointID'] === ''",
    "settings?.['SandboxID'] === ''",
    "if (requireCurrentImage && !attachment.attached) fail('DOWN_TARGETS_INVALID')",
    "containers[containerId]?.['EndpointID'] !== expected.endpointId",
    "containers[containerId]?.['IPv4Address'] !== `${expected.ipAddress}/29`",
    "containers[containerId]?.['MacAddress'] !== expected.macAddress",
    "capturedDocker(['container', 'port', container['Id'], '3443/tcp'])",
    "capturedDocker(['version', '--format', '{{json .Server.Version}}'])",
    'Number(match[1]) < 28',
  ]) {
    assert.match(controlScript, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.equal(
    functionBody(controlScript, 'hasExactDockerMountReadOnly').replace(/\s+/gu, ' ').trim(),
    "const observed = mount?.['ReadOnly']; return observed === expected || (expected === false && observed === undefined);",
  );
  assert.equal(
    functionBody(controlScript, 'hasExactDockerCommand').replace(/\s+/gu, ' ').trim(),
    'if (!Array.isArray(expected)) return false; if (expected.length !== 0) return exactJson(value, expected); return value === undefined || value === null || (Array.isArray(value) && value.length === 0);',
  );
  assert.equal(
    functionBody(controlScript, 'isEmptyDockerList').replace(/\s+/gu, ' ').trim(),
    'return value === undefined || value === null || (Array.isArray(value) && value.length === 0);',
  );
  assert.equal(
    functionBody(controlScript, 'isEmptyDockerRecord').replace(/\s+/gu, ' ').trim(),
    "return ( value === undefined || value === null || (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) );",
  );
  assert.equal(
    functionBody(controlScript, 'isDisabledDockerInit').replace(/\s+/gu, ' ').trim(),
    'return value === undefined || value === null || value === false;',
  );

  assert.match(controlScript, /const TOPOLOGY_STARTING_DEADLINE_MS = 30_000;/u);
  assert.match(controlScript, /const TOPOLOGY_STARTING_INTERVAL_MS = 250;/u);
  const topologySettlement = functionBody(controlScript, 'assertExactRunningStack');
  for (const required of [
    'const deadline = Date.now() + TOPOLOGY_STARTING_DEADLINE_MS',
    'const hasStartingHealth = assertExactRunningStackSample(expectedImageIds)',
    "if (Date.now() >= deadline) fail('TOPOLOGY_INVALID')",
    'await delay(TOPOLOGY_STARTING_INTERVAL_MS)',
  ]) {
    assert.match(topologySettlement, new RegExp(escapeRegExp(required), 'u'));
  }
  const topologySample = functionBody(controlScript, 'assertExactRunningStackSample');
  for (const required of [
    "!['healthy', 'starting'].includes(healthStatus)",
    "if (healthStatus === 'starting') hasStartingHealth = true",
    "capturedDocker(['container', 'port', container['Id'], '3443/tcp'])",
    '/^(?:DATABASE_URL|OPENAI_API_KEY|REDIS_URL|PA_LOCAL_PILOT_.*KEY)=/',
    'return hasStartingHealth',
  ]) {
    assert.match(topologySample, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(topologySample, /unhealthy/u);
  assert.ok(
    topologySample.indexOf("if (healthStatus === 'starting') hasStartingHealth = true") <
      topologySample.indexOf("capturedDocker(['container', 'port'"),
  );
  assert.ok(
    topologySample.indexOf("capturedDocker(['container', 'port'") <
      topologySample.indexOf('return hasStartingHealth'),
  );
  assert.equal([...controlScript.matchAll(/await assertExactRunningStack\(/gu)].length, 4);

  const upCaseStart = controlScript.indexOf("case 'up':");
  const upCaseEnd = controlScript.indexOf("case 'status':", upCaseStart);
  assert.notEqual(upCaseStart, -1);
  assert.notEqual(upCaseEnd, -1);
  const upCase = controlScript.slice(upCaseStart, upCaseEnd);
  const composeUp = upCase.indexOf("'--no-build'");
  const runningTopology = upCase.indexOf(
    'await assertExactRunningStack(provedImageIds)',
    composeUp,
  );
  const hostInputs = upCase.indexOf('assertExactPostgresqlHostInputs()', runningTopology);
  const postUpValidation = upCase.indexOf('validateSecretSourceRoot(true)', hostInputs);
  assert.ok(composeUp >= 0);
  assert.ok(runningTopology > composeUp);
  assert.ok(hostInputs > runningTopology);
  assert.ok(postUpValidation > hostInputs);
  for (const required of [
    'Date.parse(receipt.husbandExpiresAt) < Date.now() + 60_000',
    'Date.parse(receipt.husbandUnusedExpiresAt) < Date.now() + 60_000',
    'Date.parse(receipt.wifeExpiresAt) < Date.now() + 60_000',
    'postUpBundle.secretSourceRoot !== publishedBundle.secretSourceRoot',
    'postUpBundle.initializerImageId !== publishedBundle.initializerImageId',
    'postUpBundle.initializationNonce !== publishedBundle.initializationNonce',
    'postUpBundle.receiptSha256 !== publishedBundle.receiptSha256',
  ]) {
    assert.match(controlScript, new RegExp(escapeRegExp(required), 'u'));
  }
});

test('ops gates remain synthetic-only, non-provisioning and daemon-optional', () => {
  assert.equal(
    repositoryPackage.scripts['check:local-pilot'],
    'npm run build --workspace @parenting-assistant/pilot-api -- --force && node --test scripts/local-pilot-infra.node-test.mjs scripts/local-pilot-bootstrap.node-test.mjs scripts/local-pilot-offline-init.node-test.mjs scripts/local-pilot-recovery-infra.node-test.mjs',
  );
  assert.match(repositoryPackage.scripts.check, /npm run check:local-pilot/u);
  assert.deepEqual(
    Object.fromEntries(
      ['bootstrap', 'e2e', 'topology-audit'].map((command) => [
        command,
        repositoryPackage.scripts[`pilot:synthetic:${command}`],
      ]),
    ),
    {
      bootstrap: 'node scripts/local-pilot.mjs bootstrap',
      e2e: 'node scripts/local-pilot.mjs e2e',
      'topology-audit': 'node scripts/local-pilot.mjs topology-audit',
    },
  );
  for (const [name, command] of Object.entries(repositoryPackage.scripts)) {
    if (!name.startsWith('pilot:synthetic:')) continue;
    assert.match(command, /^node scripts\/local-pilot\.mjs(?: [a-z0-9-]+)?$/u);
    assert.doesNotMatch(command, /docker\s+compose/u);
  }
  for (const required of [
    'PA_LOCAL_PILOT_SYNTHETIC_ACK',
    'SYNTHETIC_ONLY',
    'LOCAL_PILOT_VOLUME_NAME',
    'LOCAL_PILOT_STATIC_VOLUME_LABELS',
    'LOCAL_PILOT_VOLUME_NONCE_LABEL',
    'parseLocalPilotVolumeMarker',
    'LOCAL_PILOT_SECRET_FILES',
    'assertNoSubnetOverlap',
    'validateSecretSourceRoot',
    'assertExactDownTargets',
    'assertVolumeNotAttached',
  ]) {
    assert.match(controlScript, new RegExp(escapeRegExp(required), 'u'));
  }
  for (const required of [
    'parenting-assistant-local-pilot-postgresql-data-v1',
    'com.parenting-assistant.local-pilot.data-class',
    'com.parenting-assistant.local-pilot.initialized-contract',
    'com.parenting-assistant.local-pilot.initialization-nonce',
  ]) {
    assert.match(volumeContract, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.match(bundleContract, /LOCAL_PILOT_SECRET_FILES/u);
  assert.match(
    bundleContract,
    /Object\.freeze\(\[\s*'husband-unused\.proof',\s*'husband\.proof',\s*'wife\.proof',?\s*\]\)/u,
  );
  assert.doesNotMatch(controlScript, /const SECRET_FILES/u);
  for (const prohibited of [
    'down -v',
    'volume create',
    'volume rm',
    'DROP DATABASE',
    'DROP ROLE',
    'rm -rf',
    'migrate',
    'seed',
    '--remove-orphans',
  ]) {
    assert.doesNotMatch(controlScript, new RegExp(escapeRegExp(prohibited), 'iu'));
  }

  assert.match(liveNetworkGate, /const dnsNetwork = networkIntent\('dns', true\)/u);
  assert.match(liveNetworkGate, /const controlNetwork = networkIntent\('host-gateway', false\)/u);
  assert.match(liveNetworkGate, /if \(intent\.internal\) args\.push\('--internal'\)/u);
  assert.match(liveNetworkGate, /network\?\.\['Internal'\] !== intent\.internal/u);
  assert.match(liveNetworkGate, /host\.docker\.internal:host-gateway/u);
  assert.match(liveNetworkGate, /const port = await listen\(loopback, '127\.0\.0\.1', 0\)/u);
  assert.match(liveNetworkGate, /const requestNonce = randomBytes\(32\)\.toString\('hex'\)/u);
  assert.match(liveNetworkGate, /const responseNonce = randomBytes\(32\)\.toString\('hex'\)/u);
  assert.match(liveNetworkGate, /await dockerAsync\(\[\s*'container',\s*'create'/u);
  assert.match(
    liveNetworkGate,
    /await dockerAsync\(\['container', 'start', '--attach', positive\.id\]\)/u,
  );
  assert.match(liveNetworkGate, /positiveOutput !== gatewayIpv4/u);
  assert.match(liveNetworkGate, /gatewayNegativeSource\(gatewayIpv4, port\)/u);
  assert.match(liveNetworkGate, /host:\$\{JSON\.stringify\(gatewayIpv4\)\}/u);
  assert.match(liveNetworkGate, /negativeOutput !== 'HOST_GATEWAY_BLOCKED'/u);
  assert.match(liveNetworkGate, /serverState\.connections !== 1/u);
  assert.doesNotMatch(liveNetworkGate, /172\.30\.253\.1/u);

  for (const required of [
    'dns.resolve4',
    "setServers(['127.0.0.11'])",
    'postgresql',
    '1.1.1.1',
    '169.254.169.254',
    '2606:4700:4700::1111',
    'api.openai.com',
    '/proc/net/route',
    "const expectedIpv4Routes = ['00FC1EAC','00FD1EAC']",
    'ipv4Routes.length !== expectedIpv4Routes.length',
    "route[2] !== '00000000'",
    "route[3] !== '0001'",
    "route[7] !== 'F8FFFFFF'",
    '/proc/net/ipv6_route',
    "destination.startsWith('fe80')",
    "prefix === '40'",
    'parenting_pilot_synthetic_issuer_v1',
    'parenting_pilot_synthetic_migrator_v1',
    'Promise.allSettled(listeners.map(closeServer))',
    'cleanupExactProbeContainerAsync',
    'cleanupAllNetworks()',
    "capturedDocker(['network', 'rm', id])",
    'reconcileExactNetworkId(intent) !== undefined',
    'reconcileExactContainerIdAsync(intent)) !== undefined',
    'runRemoteIngressBoundary(gatewayObservation.gatewayIpv4)',
    "observation !== 'REMOTE_INGRESS_AUTH_BOUNDARY_OK'",
    "path:'/pilot/v1/private-turns/00000000-0000-7000-8000-000000000000'",
    'const protocol=response.socket.getProtocol()',
    "unauthorized.test(body)?undefined:new Error('unexpected response')",
    "rejectTcp('172.30.252.2',3443)",
    "'pilot-ingress'",
    "ingressObservation !== 'LOCAL_PILOT_INGRESS_BOUNDARY_OK'",
    "['/run/secrets','/run/parenting-pilot/secrets']",
    "rejectTcp('172.30.253.2', 5432)",
    "rejectTcp('172.30.253.3', 3443)",
    "defaults[0][2] !== '01FB1EAC'",
    'assertHostNonLoopbackIngressBlocked()',
  ]) {
    assert.match(liveNetworkGate, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(liveNetworkGate, /docker volume/u);

  assert.match(liveImageGate, /--network=none/u);
  assert.match(liveImageGate, /LOCAL_PILOT_IMAGE_POLICY_OK/u);
  assert.match(liveImageGate, /LOCAL_PILOT_INGRESS_IMAGE_POLICY_OK/u);
  assert.match(liveImageGate, /parenting-assistant-local-pilot-ingress:synthetic-v1/u);
  assert.match(liveImageGate, /9da8c391c7a1ee24cb8a2f201d3a9afcb2d536a780661b096b5606944639e5ab/u);
  for (const prohibited of [
    '@alicloud',
    'bullmq',
    'ioredis',
    'pg-cloudflare',
    '@parenting-assistant/local-alpha-core',
  ]) {
    assert.match(liveImageGate, new RegExp(escapeRegExp(prohibited), 'u'));
  }

  assert.match(liveSecretMountGate, /user: '10001:10001'/u);
  assert.match(liveSecretMountGate, /mode: 0400/u);
  assert.match(liveSecretMountGate, /'--progress',\s*'quiet'/u);
  assert.match(liveSecretMountGate, /COMPOSE_IGNORED_SECRET_METADATA_WARNING/u);
  assert.match(liveSecretMountGate, /observation\?\.fileUid !== 10_001/u);
  assert.match(liveSecretMountGate, /observation\?\.fileMode !== 0o400/u);
  assert.match(liveSecretMountGate, /mount\?\.\['Type'\] !== 'bind'/u);
  assert.match(liveSecretMountGate, /mount\?\.\['RW'\] !== false/u);
  assert.match(liveSecretMountGate, /container\?\.\['Image'\] !== expectedImageId/u);
  assert.match(liveSecretMountGate, /assertNoSensitiveOutput\(result\.stderr, false\)/u);
  assert.match(liveSecretMountGate, /removalArgs\.push\('--force'\)/u);
  assert.match(liveSecretMountGate, /if \(exactProbeIds\(\)\.length !== 0\)/u);
  assert.match(liveSecretMountGate, /LOCAL_PILOT_SECRET_MOUNT_OK/u);
});

test('destructive full-stack evidence remains exact, synthetic-only and self-cleaning', () => {
  for (const required of [
    'CREATE_RUN_AND_DESTROY_SYNTHETIC_PILOT',
    "![undefined, 'false'].includes(process.env['PA_LOCAL_REAL_TEXT_PILOT'])",
    "runControl('bootstrap', bootstrapEnvironment())",
    "runControl('up', runtimeEnvironment)",
    "runControl('network-audit', runtimeEnvironment)",
    "runControl('down', runtimeEnvironment)",
    "tlsVersion: 'TLSv1.2'",
    'const tlsProtocol = response.socket.getProtocol?.() ?? null',
    'assertReceiptRunway(identity, 120_000)',
    "join(bundleIdentity.root, 'one-time-proofs', 'husband-unused.proof')",
    'assertUnusedProofRejectedAfterDeletion',
    'proof.fill(0)',
    'body.fill(0)',
    'response?.body.fill(0)',
    'for (const proofBasename of LOCAL_PILOT_PROOF_BASENAMES)',
    'proofSha256: createHash',
    "row.request_ciphertext.subarray(0, 4).toString('ascii') !== 'PAF2'",
    "row.reply_ciphertext.subarray(0, 4).toString('ascii') !== 'PAF2'",
    'row.id === expected.requestId',
    'row.id.slice(0, 13) !== expected.requestId.slice(0, 13)',
    'observedTurnIds.size !== 2',
    'pg_catalog.pg_auth_members',
    'no_public_database_acl',
    'no_public_schema_acl',
    'assertExactVolumeMarker()',
    'assertRecordedBundleIdentity()',
    'waitForStackAbsence()',
    'waitForFixedVolumeAbsence()',
    'waitForTargetAbsence()',
    "process.stdout.write('LOCAL_PILOT_E2E_OK\\n')",
    'DESTROY_EXACT_FAILED_SYNTHETIC_PILOT_EVIDENCE',
    "process.stdout.write('LOCAL_PILOT_E2E_RECOVERY_OK\\n')",
    'validateExistingTargetIntent',
    "const SERVICE_NAMES = Object.freeze(['pilot-api', 'pilot-ingress', 'postgresql'])",
    'parenting-assistant-local-pilot-data-v1',
    'parenting-assistant-local-pilot-app-ingress-v1',
    'parenting-assistant-local-pilot-frontend-v1',
    'parenting-assistant-local-pilot-ingress:synthetic-v1',
    'ids.length !== SERVICE_NAMES.length',
    "collectDockerArtifact(['image', 'inspect', INGRESS_IMAGE])",
    'for (const networkName of NETWORK_NAMES)',
    'for (const service of SERVICE_NAMES)',
  ]) {
    assert.match(liveE2eGate, new RegExp(escapeRegExp(required), 'u'));
  }

  const deletionCommit = liveE2eGate.indexOf('await assertDeletionStopUse(');
  const apiRestart = liveE2eGate.indexOf('restartExactPilotApiContainer()', deletionCommit);
  const unusedProofRejection = liveE2eGate.indexOf(
    'await assertUnusedProofRejectedAfterDeletion(',
    apiRestart,
  );
  assert.ok(deletionCommit >= 0);
  assert.ok(apiRestart > deletionCommit);
  assert.ok(unusedProofRejection > apiRestart);

  const exactRestart = functionBody(liveE2eGate, 'restartExactPilotApiContainer');
  assert.match(
    exactRestart,
    /spawnSync\('docker', \['container', 'restart', '--timeout=10', target\.id\]/u,
  );
  assert.doesNotMatch(exactRestart, /['"]--time=/u);
  for (const required of [
    'result.status !== 0',
    "result.stdout.toString('utf8') !== `${target.id}\\n`",
    'result.stderr.byteLength !== 0',
  ]) {
    assert.match(exactRestart, new RegExp(escapeRegExp(required), 'u'));
  }

  const audit = functionBody(liveE2eGate, 'databaseAuditSource');
  assert.doesNotMatch(audit, /JSON\.stringify\((?:FIXTURE|FIXED_REPLY)\)/u);
  assert.match(liveE2eGate, /JSON\.stringify\(\{ rows, fixture: FIXTURE, reply: FIXED_REPLY \}\)/u);
  assert.match(audit, /input\.rows\.length === 0[\s\S]*HUSBAND_ID[\s\S]*WIFE_ID/u);

  const controlRunner = functionBody(liveE2eGate, 'runControl');
  assert.doesNotMatch(controlRunner, /\btimeout\s*:/u);
  for (const child of [
    'local-pilot-bootstrap.live.mjs',
    'local-pilot-e2e.live.mjs',
    'local-pilot-image-policy.live.mjs',
    'local-pilot-secret-mount.live.mjs',
    'local-pilot-network-boundary.live.mjs',
  ]) {
    assert.match(
      controlScript,
      new RegExp(`${escapeRegExp(child)}'\\], [^\\n]+, true, null\\)`, 'u'),
    );
  }

  const successDown = liveE2eGate.indexOf("runControl('down', runtimeEnvironment)");
  const firstScan = liveE2eGate.indexOf('assertNoSensitiveArtifacts(', successDown);
  const volumeCleanup = liveE2eGate.indexOf('cleanupExactVolume()', firstScan);
  const bundleCleanup = liveE2eGate.indexOf('cleanupExactBundle()', volumeCleanup);
  assert.ok(successDown >= 0);
  assert.ok(firstScan > successDown);
  assert.ok(volumeCleanup > firstScan);
  assert.ok(bundleCleanup > volumeCleanup);

  const normalAcknowledgements = functionBody(liveE2eGate, 'assertAcknowledgements');
  assert.match(normalAcknowledgements, /PA_LOCAL_PILOT_E2E_RECOVERY_ACK/u);
  const recoveryAcknowledgements = functionBody(liveE2eGate, 'assertRecoveryAcknowledgements');
  for (const required of [
    'PA_LOCAL_PILOT_SYNTHETIC_ACK',
    'PA_LOCAL_PILOT_E2E_RECOVERY_ACK',
    'PA_LOCAL_PILOT_E2E_ACK',
    'PA_LOCAL_PILOT_BOOTSTRAP_ACK',
    'PA_LOCAL_PILOT_SECRET_SOURCE_ROOT',
    'PA_LOCAL_REAL_TEXT_PILOT',
    'NODE_OPTIONS',
  ]) {
    assert.match(recoveryAcknowledgements, new RegExp(escapeRegExp(required), 'u'));
  }
  const recovery = functionBody(liveE2eGate, 'recoverFailedRun');
  const recoveryStackAbsent = recovery.indexOf('assertStackAbsent()');
  const recoveryBundleRecord = recovery.indexOf('recordBundleIdentity', recoveryStackAbsent);
  const recoveryVolumeRecord = recovery.indexOf('recordVolumeIdentity', recoveryBundleRecord);
  const recoveryVolumeCleanup = recovery.indexOf('cleanupExactVolume()', recoveryVolumeRecord);
  const recoveryStackRecheck = recovery.indexOf('assertStackAbsent()', recoveryVolumeCleanup);
  const recoveryBundleCleanup = recovery.indexOf('cleanupExactBundle()', recoveryStackRecheck);
  assert.ok(recoveryStackAbsent >= 0);
  assert.ok(recoveryBundleRecord > recoveryStackAbsent);
  assert.ok(recoveryVolumeRecord > recoveryBundleRecord);
  assert.ok(recoveryVolumeCleanup > recoveryVolumeRecord);
  assert.ok(recoveryStackRecheck > recoveryVolumeCleanup);
  assert.ok(recoveryBundleCleanup > recoveryStackRecheck);
  assert.doesNotMatch(recovery, /runControl|bootstrap|\bup\b|\bdown\b/u);
  const existingTarget = functionBody(liveE2eGate, 'validateExistingTargetIntent');
  for (const required of [
    'validateTargetParentIntent(value)',
    'lstatSync(intent.root, { bigint: true })',
    'assertDirectoryStats(rootStats, intent.uid, intent.gid, 0o700n)',
    'realpathSync(intent.root) !== intent.root',
    'relative(REPOSITORY_ROOT, intent.root)',
  ]) {
    assert.match(existingTarget, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(existingTarget, /process\.cwd/u);
  assert.match(
    liveE2eGate,
    /const REPOSITORY_ROOT = realpathSync\(join\(dirname\(fileURLToPath\(import\.meta\.url\)\), '\.\.'\)\);/u,
  );
});

function topLevelSection(source, name) {
  const match = new RegExp(
    `^${escapeRegExp(name)}:\\n([\\s\\S]*?)(?=^[a-z][a-z0-9-]*:|(?![\\s\\S]))`,
    'mu',
  ).exec(source);
  assert.notEqual(match, null, `missing top-level section ${name}`);
  return match[1];
}

function entryNames(section) {
  return [...section.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gmu)].map((match) => match[1]);
}

function sectionEntry(section, name) {
  const match = new RegExp(
    `^  ${escapeRegExp(name)}:\\n([\\s\\S]*?)(?=^  [a-z][a-z0-9-]*:|(?![\\s\\S]))`,
    'mu',
  ).exec(section);
  assert.notEqual(match, null, `missing section entry ${name}`);
  return match[0];
}

function functionBody(source, name) {
  const match = new RegExp(`(?:async )?function ${name}\\([^)]*\\) \\{`, 'u').exec(source);
  assert.notEqual(match, null, `missing function ${name}`);
  const start = match.index + match[0].length;
  let depth = 1;
  for (let offset = start; offset < source.length; offset += 1) {
    if (source[offset] === '{') depth += 1;
    if (source[offset] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, offset);
  }
  assert.fail(`unterminated function ${name}`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
