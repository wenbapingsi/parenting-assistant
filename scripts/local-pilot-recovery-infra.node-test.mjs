import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import process from 'node:process';
import test from 'node:test';

const composePath = 'infra/compose/docker-compose.local-pilot.yml';
const dockerignorePath = '.dockerignore';
const dockerfilePath = 'infra/local-pilot-recovery/Dockerfile';
const productionClosurePath = 'infra/local-pilot-recovery/copy-production-closure.mjs';
const copierPath = 'infra/local-pilot-recovery/copy-recovery-workspaces.mjs';
const entrypointPath = 'infra/local-pilot-recovery/entrypoint.sh';
const bridgePath = 'infra/local-pilot-recovery/invoke-recovery-runner.mjs';
const hbaPath = 'infra/local-pilot-recovery/pg_hba.conf';
const configPath = 'infra/local-pilot-recovery/postgresql.conf';
const runtimePackagePath = 'infra/local-pilot-recovery/runtime-package.json';

const [
  dockerignore,
  compose,
  dockerfile,
  productionClosure,
  copier,
  entrypoint,
  bridge,
  pgHba,
  postgresqlConfig,
  runtimePackageSource,
] = await Promise.all(
  [
    dockerignorePath,
    composePath,
    dockerfilePath,
    productionClosurePath,
    copierPath,
    entrypointPath,
    bridgePath,
    hbaPath,
    configPath,
    runtimePackagePath,
  ].map((path) => readFile(path, 'utf8')),
);
const runtimePackage = JSON.parse(runtimePackageSource);

const pinnedNodeImage =
  'node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d';
const pinnedPostgresImage =
  'pgvector/pgvector:0.8.1-pg17@sha256:3e8b3adfd27b5707128f60956f62a793c3c9326ea8cfaf0eab7adccb5d700b21';
const socketDirectory = '/run/parenting-pilot-recovery/postgresql';
const maintenanceRole = 'parenting_pilot_synthetic_maintenance_v1';
const databaseName = 'parenting_pilot_synthetic_v1';

const pinnedArtifacts = Object.freeze([
  Object.freeze({
    path: dockerfilePath,
    bytes: 2_846,
    sha256: '248860aab17294f71fe9ffee2a76319260c689f96907e242817a25fe33f92aaf',
  }),
  Object.freeze({
    path: productionClosurePath,
    bytes: 5_654,
    sha256: 'f54eece0cdb8c6267a8f37b2e6bc2eca625e4d02b922516be5ed36418440afe1',
  }),
  Object.freeze({
    path: copierPath,
    bytes: 5_064,
    sha256: 'ff20b8abc9b4f2fc6440fc94d961975ae92eab5ccca3f02090493b44c8c8eb6b',
  }),
  Object.freeze({
    path: entrypointPath,
    bytes: 6_976,
    sha256: 'dc877fc3386b81dfd463b064e1279a248980c30c8a8f76027ee172161d104654',
  }),
  Object.freeze({
    path: bridgePath,
    bytes: 6_137,
    sha256: 'ee64644c75ace718e083407b12655dcc02e0398f22021273718df26ac7d6dac9',
  }),
  Object.freeze({
    path: hbaPath,
    bytes: 246,
    sha256: 'e62e32f423e4ff6c60feef74cce97e4478e6bc192ecc60d85932f4baebee410c',
  }),
  Object.freeze({
    path: configPath,
    bytes: 575,
    sha256: '74851eda3946fd582998cb3eb298cb4842b7dea358144b973bb33ee487bcf6be',
  }),
  Object.freeze({
    path: runtimePackagePath,
    bytes: 225,
    sha256: '3fff7f72a2aa87b8d1d475ea5638ee65adcca251e118bfb1c2a5e028190a7df3',
  }),
]);

test('recovery image is pinned, one-shot, non-serving and read-only-root compatible', () => {
  assert.deepEqual(
    [...dockerfile.matchAll(/^FROM (\S+)(?: AS [a-z-]+)?$/gmu)].map((match) => match[1]),
    [pinnedNodeImage, 'node-base', pinnedPostgresImage],
  );
  for (const required of [
    'npm ci --ignore-scripts --no-audit',
    'npm run build --workspace @parenting-assistant/pilot-api',
    'node infra/local-pilot-recovery/copy-recovery-workspaces.mjs',
    'node infra/local-pilot-recovery/copy-production-closure.mjs',
    'COPY --from=node-base /usr/local/bin/node /usr/local/bin/node',
    'COPY --from=build /runtime/workspace /workspace',
    'com.parenting-assistant.runtime-profile="local-pilot-synthetic-recovery-v1"',
    'com.parenting-assistant.serving="false"',
    'install -d -o 999 -g 999 -m 0700 /run/parenting-pilot-recovery',
    'ENTRYPOINT ["/usr/local/bin/parenting-pilot-recovery"]',
    'CMD ["replay"]',
  ]) {
    assert.match(dockerfile, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.match(dockerfile, /not a serving image/u);
  assert.doesNotMatch(dockerfile, /\b(?:EXPOSE|HEALTHCHECK)\b|(?:^|\s)--network[= ]host\b/mu);
  assert.doesNotMatch(
    dockerfile,
    /recovery-secrets|runtime-secrets|one-time-proofs|(?:PGPASSWORD|DATABASE_URL)=/u,
  );
  assert.equal((dockerfile.match(/^COPY \. \.$/gmu) ?? []).length, 1);
});

test('recovery production closure copies only reviewed pilot recovery modules', () => {
  for (const basename of [
    'offline-cold-archive.js',
    'offline-cold-backup.js',
    'offline-purge-fence.js',
    'offline-purge-orchestrator.js',
    'offline-purge-recovery-runner.js',
    'offline-purge-root-binding.js',
    'offline-purge-watermark.js',
    'offline-quarantine-restore.js',
    'offline-synthetic-contract.js',
  ]) {
    assert.match(copier, new RegExp(`'${escapeRegExp(basename)}'`, 'u'));
    assert.match(
      dockerfile,
      new RegExp(`node --check apps/pilot-api/dist/${escapeRegExp(basename)}`, 'u'),
    );
  }
  assert.match(copier, /isProhibitedRuntimeArtifactPath\(nested\)/u);
  assert.match(copier, /entry\.isSymbolicLink\(\)/u);
  assert.match(copier, /copyFile\(source, destination, 0\)/u);
  assert.match(copier, /stats\.nlink !== 1/u);
  assert.match(copier, /writeSyntheticPilotApiManifest/u);
  assert.match(
    copier,
    /source\.dependencies\['@parenting-assistant\/local-alpha-core'\] !== '0\.1\.0'/u,
  );
  assert.match(copier, /\['@parenting-assistant\/config', '@parenting-assistant\/db'\]\.map/u);
  assert.doesNotMatch(
    copier,
    /synthetic-https|offline-synthetic-index|offline-synthetic-initializer|tcp-ingress/u,
  );
  assert.deepEqual(runtimePackage.dependencies, { pg: '8.23.0', zod: '4.4.3' });
  for (const required of [
    "const expected = Object.freeze({ pg: '8.23.0', zod: '4.4.3' })",
    'runtimeManifestSource !== copiedRuntimeManifest',
    'assertNoCopiedSymlinks(canonicalRoot)',
    '!isProhibitedRuntimeArtifactPath(nested)',
    "for (const name of ['config', 'contracts', 'db', 'domain'])",
    "flag: 'wx'",
  ]) {
    assert.match(productionClosure, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(productionClosure, /fastify|ioredis|bullmq|pg-cloudflare/u);
});

test('recovery PostgreSQL has no listener and admits only direct maintenance SCRAM', () => {
  const effectiveHba = pgHba
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  assert.deepEqual(effectiveHba, [
    `local ${databaseName} ${maintenanceRole} scram-sha-256`,
    'local all all reject',
    'host all all 0.0.0.0/0 reject',
    'host all all ::/0 reject',
  ]);
  assert.doesNotMatch(pgHba, /\b(?:trust|peer|ident|password|md5|cert)\b/u);

  for (const exact of [
    "data_directory = '/var/lib/postgresql/data'",
    "hba_file = '/run/parenting-pilot-recovery/pg_hba.conf'",
    "listen_addresses = ''",
    "password_encryption = 'scram-sha-256'",
    'ssl = off',
    "shared_preload_libraries = ''",
    `unix_socket_directories = '${socketDirectory}'`,
    'unix_socket_permissions = 0700',
    "log_statement = 'none'",
    'log_min_error_statement = panic',
  ]) {
    assert.match(postgresqlConfig, new RegExp(`^${escapeRegExp(exact)}$`, 'mu'));
  }
  assert.doesNotMatch(postgresqlConfig, /^\s*(?:include|include_dir|include_if_exists)\b/mu);
  assert.equal((postgresqlConfig.match(/^listen_addresses = ''$/gmu) ?? []).length, 1);
});

test('entrypoint requires Docker network-none and starts PostgreSQL only as OS postgres', () => {
  for (const required of [
    '[ "$#" = \'1\' ]',
    '[ "$1" = \'replay\' ]',
    '/sys/class/net/lo',
    '[ "${interface_path##*/}" = \'lo\' ]',
    '[ "${interface_count}" = \'1\' ]',
    'wc -l </proc/net/route',
    '/proc/net/ipv6_route',
    '[ "$(id -u)" = \'0\' ]',
    'gosu postgres env -i',
    '"${postgres_bin}" -D "${pgdata}" -c "config_file=${config_file}"',
    'postgresql.auto.conf',
    "'999:999:600:1:0'",
    'uids != "999:999:999:999"',
    'gids != "999:999:999:999"',
    `socket_root=\${run_root}/postgresql`,
    `database_name=${databaseName}`,
    `maintenance_role=${maintenanceRole}`,
    '--host="${socket_root}"',
    '--dbname="${database_name}"',
    '--username="${maintenance_role}"',
    'HOME=/nonexistent',
    '/usr/local/bin/node "${runner_bridge}"',
  ]) {
    assert.match(entrypoint, new RegExp(escapeRegExp(required), 'u'));
  }
  for (const forbiddenEnvironment of [
    'DATABASE_URL',
    'PGPASSWORD',
    'PGPASSFILE',
    'PGSERVICE',
    'PGSERVICEFILE',
  ]) {
    assert.match(
      entrypoint,
      new RegExp(`\\[ "\\$\\{${forbiddenEnvironment}\\+x\\}" != 'x' \\]`, 'u'),
    );
  }
  assert.match(
    entrypoint,
    /install -o 999 -g 999 -m 0600 "\$\{hba_template\}" "\$\{effective_hba\}"/u,
  );
  assert.doesNotMatch(
    entrypoint,
    /\bpsql\b|\bcreateuser\b|ALTER ROLE|SET ROLE|SESSION AUTHORIZATION|--password|postgresql:\/\//iu,
  );
  assert.equal((entrypoint.match(/\/run\/secrets\/database-url/gu) ?? []).length, 1);
  assert.doesNotMatch(entrypoint, /cat\s+[^\n]*database-url|<[^\n]*database-url/u);
});

test('entrypoint removes effective HBA, socket and owned transient output before success', () => {
  for (const required of [
    '/usr/bin/truncate --size=0 "${postgres_log}"',
    '/usr/bin/sync -d "${postgres_log}"',
    'rm -f -- "${postgres_log}"',
    'rm -f -- "${effective_hba}"',
    'rmdir "${socket_root}"',
    'rmdir "${postgres_tmp}"',
    '/usr/bin/sync -d "${run_root}"',
    '[ "$(ls -A "${run_root}")" = \'\' ]',
    'LOCAL_PILOT_RECOVERY_OK',
    'LOCAL_PILOT_RECOVERY_FAILED',
  ]) {
    assert.match(entrypoint, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.match(entrypoint, /exec 1>\/dev\/null 2>&1/u);
  assert.match(entrypoint, /trap 'failed' HUP INT TERM EXIT/u);
});

test('runner bridge reads one read-only secret stably and validates the exact socket DSN', () => {
  for (const required of [
    "const DATABASE_URL_PATH = '/run/secrets/database-url'",
    `const SOCKET_DIRECTORY = '${socketDirectory}'`,
    `const DATABASE_NAME = '${databaseName}'`,
    `const MAINTENANCE_ROLE = '${maintenanceRole}'`,
    'constants.O_RDONLY | constants.O_NOFOLLOW',
    "await readFile('/proc/self/mountinfo', 'utf8')",
    "match.options.includes('ro')",
    "match.options.includes('rw')",
    '(stats.mode & 0o7777n) !== 0o400n',
    'stats.nlink !== 1n',
    'stats.uid === 999n',
    'assertSameStableFile(before, after)',
    '(await realpath(DATABASE_URL_PATH)) !== DATABASE_URL_PATH',
    "url.protocol !== 'postgresql:'",
    'url.username !== MAINTENANCE_ROLE',
    "url.hostname !== 'localhost'",
    "url.port !== ''",
    'url.pathname !== `/${DATABASE_NAME}`',
    'url.searchParams.size !== 1',
    "url.searchParams.get('host') !== SOCKET_DIRECTORY",
    'passwordBytes?.fill(0)',
    'secretBytes?.fill(0)',
  ]) {
    assert.match(bridge, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(bridge, /\.pgpass|console\.|JSON\.stringify|process\.stdout/u);
});

test('runner bridge fails closed unless the exact compiled export attests completion', () => {
  for (const required of [
    "const RUNNER_PATH = '/workspace/apps/pilot-api/dist/offline-purge-recovery-runner.js'",
    'constants.O_RDONLY | constants.O_NOFOLLOW',
    "typeof module.runLocalPilotRecovery !== 'function'",
    'Object.freeze({ databaseUrl: url, socketDirectory: SOCKET_DIRECTORY })',
    'result !== SUCCESS',
    "const SUCCESS = 'LOCAL_PILOT_RECOVERY_RUNNER_OK'",
  ]) {
    assert.match(bridge, new RegExp(escapeRegExp(required), 'u'));
  }

  const failed = spawnSync(process.execPath, [bridgePath, 'unexpected-argument'], {
    encoding: 'utf8',
    env: { HOME: '/nonexistent', NODE_ENV: 'production' },
  });
  assert.equal(failed.status, 70);
  assert.equal(failed.stdout, '');
  assert.equal(failed.stderr, 'LOCAL_PILOT_RECOVERY_RUNNER_FAILED\n');
});

test('ordinary synthetic Compose remains exactly three services with no recovery authority', () => {
  assert.deepEqual(entryNames(topLevelSection(compose, 'services')), [
    'pilot-api',
    'pilot-ingress',
    'postgresql',
  ]);
  assert.doesNotMatch(
    compose,
    /local-pilot-recovery|recovery-secrets|purge-watermark|archive-key|parenting_pilot_synthetic_maintenance_v1/iu,
  );
  assert.equal((compose.match(/^ {4}ports:$/gmu) ?? []).length, 1);
});

test('recovery, watermark and archive custody roots cannot enter an image build context', () => {
  const effective = dockerignore
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  for (const exact of [
    '**/recovery-secrets',
    '**/purge-watermark',
    '**/cold-archive',
    '**/archive-key',
    '**/cold-archive-key',
  ]) {
    assert.equal(effective.includes(exact), true);
  }
});

test('recovery image inputs are exact byte-pinned regular repository files', async () => {
  for (const expected of pinnedArtifacts) {
    const [bytes, metadata] = await Promise.all([readFile(expected.path), stat(expected.path)]);
    assert.equal(metadata.isFile(), true);
    assert.equal(metadata.isSymbolicLink(), false);
    assert.equal(metadata.mode & 0o7777, 0o644);
    assert.equal(bytes.byteLength, expected.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256);
  }
});

function topLevelSection(source, name) {
  const match = new RegExp(
    `^${escapeRegExp(name)}:\\n([\\s\\S]*?)(?=^[a-z][a-z0-9-]*:)`,
    'mu',
  ).exec(source);
  assert.notEqual(match, null, `missing top-level Compose section ${name}`);
  return match[1];
}

function entryNames(section) {
  return [...section.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gmu)].map((match) => match[1]);
}

function escapeRegExp(value) {
  return value.replaceAll(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
