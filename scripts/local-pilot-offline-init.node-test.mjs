import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import * as hostContract from '../infra/local-pilot-init/contract.mjs';
import * as initializerContract from '../apps/pilot-api/dist/offline-synthetic-contract.js';

const dockerfile = await readFile('infra/local-pilot-init/Dockerfile', 'utf8');
const entrypoint = await readFile('infra/local-pilot-init/entrypoint.sh', 'utf8');
const pgHba = await readFile('infra/local-pilot-init/pg_hba.conf', 'utf8');
const postgresqlConfig = await readFile('infra/local-pilot-init/postgresql.conf', 'utf8');
const initializer = await readFile('apps/pilot-api/src/offline-synthetic-initializer.ts', 'utf8');
const runtimeDockerfile = await readFile('infra/local-pilot/Dockerfile', 'utf8');
const runtimeCopier = await readFile('infra/local-pilot/copy-runtime-workspaces.mjs', 'utf8');
const initCopier = await readFile('infra/local-pilot-init/copy-init-workspaces.mjs', 'utf8');
const closure = await readFile('infra/local-pilot/copy-production-closure.mjs', 'utf8');
const initManifest = JSON.parse(
  await readFile('infra/local-pilot-init/runtime-package.json', 'utf8'),
);
const runtimeManifest = JSON.parse(
  await readFile('infra/local-pilot/runtime-package.json', 'utf8'),
);

const imageId = `sha256:${'c'.repeat(64)}`;
const nonce = 'a'.repeat(64);
const digest = 'b'.repeat(64);
const husbandExpiresAt = '2099-01-01T00:00:00.000Z';
const husbandUnusedExpiresAt = '2099-01-01T00:05:00.000Z';
const wifeExpiresAt = '2099-01-01T00:10:00.000Z';

test('host and initializer contract implementations render the same canonical evidence', () => {
  const hostReceipt = hostContract.renderReceipt(
    imageId,
    nonce,
    husbandExpiresAt,
    husbandUnusedExpiresAt,
    wifeExpiresAt,
  );
  const initializerReceipt = JSON.stringify(
    initializerContract.createLocalPilotOfflineReceipt(
      imageId,
      nonce,
      husbandExpiresAt,
      husbandUnusedExpiresAt,
      wifeExpiresAt,
    ),
  );
  assert.equal(initializerReceipt, hostReceipt);
  assert.deepEqual(
    initializerContract.parseLocalPilotOfflineReceipt(hostReceipt, imageId, nonce),
    hostContract.parseExactReceipt(hostReceipt, imageId, nonce),
  );
  assert.equal(
    initializerContract.localPilotReceiptSha256(hostReceipt),
    hostContract.receiptSha256(hostReceipt),
  );
  assert.equal(
    initializerContract.renderLocalPilotOutputComplete(imageId, nonce, digest),
    hostContract.renderOutputComplete(imageId, nonce, digest),
  );
  assert.equal(
    initializerContract.renderLocalPilotPgdataCompletionMarker(imageId, nonce, digest),
    hostContract.renderPgdataCompletionMarker(imageId, nonce, digest),
  );
  assert.equal(initializerContract.LOCAL_PILOT_OFFLINE_INIT_IMAGE, hostContract.OFFLINE_INIT_IMAGE);
  assert.equal(
    initializerContract.LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256,
    hostContract.SEALED_PGDATA_HBA_SHA256,
  );
  assert.equal(
    initializerContract.LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES,
    hostContract.SEALED_PGDATA_HBA_BYTES,
  );
  assert.equal(
    initializerContract.LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256,
    hostContract.SEALED_PGDATA_CONFIG_SHA256,
  );
  assert.equal(
    initializerContract.LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES,
    hostContract.SEALED_PGDATA_CONFIG_BYTES,
  );
});

test('root bind ownership compatibility accepts only complete requested or root pairs', () => {
  const compatible = initializerContract.isExactLocalPilotRootBindOwnership;
  assert.equal(compatible(501n, 20n, 501, 20), true);
  assert.equal(compatible(0n, 0n, 501, 20), true);
  for (const input of [
    [501n, 0n, 501, 20],
    [0n, 20n, 501, 20],
    [502n, 20n, 501, 20],
    [501n, 21n, 501, 20],
    [0n, 0n, 0, 20],
    [0n, 0n, 501, 0],
    [501, 20n, 501, 20],
    [501n, 20n, '501', 20],
  ]) {
    assert.equal(compatible(...input), false);
  }
});

test('root bind path compatibility is normalized and boundary exact', () => {
  const compatible = initializerContract.isExactLocalPilotRootBindPath;
  for (const path of [
    '/output',
    '/output/COMPLETE',
    '/output/recovery-secrets/database-url',
    '/output/runtime-secrets/database-url',
    '/published',
    '/published/receipt.json',
  ]) {
    assert.equal(compatible(path), true);
  }
  for (const path of [
    '/output/',
    '/output2',
    '/output/../published/receipt.json',
    '/output//receipt.json',
    '/published2',
    '/var/lib/postgresql/data',
    'output/receipt.json',
    '/output/receipt.json\0suffix',
    undefined,
  ]) {
    assert.equal(compatible(path), false);
  }
});

test('the pinned ordered migration ledger and minimal production closure cannot drift by profile', async () => {
  assert.deepEqual(
    hostContract.MIGRATIONS.map(({ name }) => name),
    [
      '0001_local_pilot_rls_contract.up.sql',
      '0002_local_pilot_deletion_stop_use.up.sql',
      '0003_local_pilot_purge_restore.up.sql',
      '0004_local_pilot_child_profiles.up.sql',
      '0005_local_pilot_conversations.up.sql',
      '0006_local_pilot_child_profile_lifecycle.up.sql',
      '0007_local_pilot_conversation_row_lock_privilege.up.sql',
      '0008_local_pilot_asq3_reports.up.sql',
      '0009_local_pilot_asq3_guided_workflow.up.sql',
      '0010_local_pilot_structured_document_kinds.up.sql',
      '0011_local_pilot_asq3_report_deletion.up.sql',
      '0012_local_pilot_child_toys_and_books.up.sql',
      '0013_local_pilot_child_resource_owner_privileges.up.sql',
      '0014_local_pilot_health_exam_deletion.up.sql',
      '0015_local_pilot_presentation_failure_code.up.sql',
      '0016_local_pilot_child_growth_journals.up.sql',
      '0017_local_pilot_structured_document_lineage.up.sql',
      '0018_local_pilot_review_work_items.up.sql',
      '0019_local_pilot_member_authority.up.sql',
      '0020_local_pilot_report_authority.up.sql',
      '0021_local_pilot_growth_authority.up.sql',
      '0022_local_pilot_member_governance.up.sql',
      '0023_local_pilot_member_accounts.up.sql',
      '0024_local_pilot_account_claims.up.sql',
      '0025_local_pilot_web_passkeys.up.sql',
      '0026_local_pilot_admin_conversation_review.up.sql',
      '0027_local_pilot_web_account_recovery.up.sql',
      '0028_local_pilot_report_source_locations.up.sql',
      '0029_local_pilot_report_object_writes.up.sql',
      '0030_local_pilot_knowledge_catalog.up.sql',
      '0031_local_pilot_background_jobs.up.sql',
      '0032_local_pilot_report_uploads.up.sql',
      '0033_local_pilot_report_review.up.sql',
      '0034_local_pilot_push_subscriptions.up.sql',
      '0035_local_pilot_push_dispatch.up.sql',
      '0036_local_pilot_web_rate_limit.up.sql',
    ],
  );
  for (const migration of hostContract.MIGRATIONS) {
    const source = await readFile(`packages/db/pilot-migrations/${migration.name}`);
    assert.equal(createHash('sha256').update(source).digest('hex'), migration.sha256);
  }
  assert.deepEqual(initManifest.dependencies, runtimeManifest.dependencies);
  assert.match(
    closure,
    /profile === 'offline-init'[\s\S]*infra\/local-pilot-init\/runtime-package\.json/u,
  );
  assert.match(closure, /runtimeManifestSourceText !== copiedRuntimeManifestText/u);
  assert.match(dockerfile, /copy-production-closure\.mjs offline-init/u);
});

test('bootstrap identities can traverse only the intended private temp roots', () => {
  for (const exact of [
    'install -d -o root -g root -m 0711 "${run_root}"',
    'install -d -o root -g root -m 0777 "${socket_root}"',
    'install -d -o 999 -g 999 -m 0700 "${postgres_tmp}"',
    '"${tls_root}" "${worker_tmp}"',
    'TMPDIR="${postgres_tmp}"',
    'TMPDIR="${worker_tmp}"',
  ]) {
    assert.match(entrypoint, new RegExp(escapeRegExp(exact), 'u'));
  }
  assert.equal((entrypoint.match(/TMPDIR="\$\{postgres_tmp\}"/gu) ?? []).length, 2);
  assert.equal((entrypoint.match(/TMPDIR="\$\{worker_tmp\}"/gu) ?? []).length, 3);
  assert.match(entrypoint, /unix socket mode is configured outside this script|socket_root/u);
  assert.match(postgresqlConfig, /^unix_socket_permissions = 0777$/mu);
  assert.match(postgresqlConfig, /^unix_socket_directories = '.+\/socket'$/mu);
  const bootstrap = functionBody(entrypoint, 'bootstrap');
  assert.ok(
    bootstrap.indexOf('normalize_initdb_auto_config') < bootstrap.indexOf('"${postgres_bin}"'),
  );
  assert.ok(bootstrap.indexOf('"${pg_ctl_bin}"') < bootstrap.indexOf('seal-output'));
  assert.match(entrypoint, /function postgres_is_running|postgres_is_running\(\)/u);
  assert.match(entrypoint, /\/proc\/\$\{postgres_pid\}\/status/u);
  assert.match(entrypoint, /uids != "999:999:999:999"/u);
  assert.match(entrypoint, /gids != "999:999:999:999"/u);
  assert.doesNotMatch(entrypoint, /kill -0/u);
});

test('initdb auto configuration is accepted only by exact pinned evidence before truncation', () => {
  for (const exact of [
    '0874e665ecf5c0a6135a73158ea1b71a959dafb809574810da5c9cc28c0c63ed',
    "'999:999:600:1:88'",
    'sha256sum --check --strict --status',
    'gosu postgres /usr/bin/truncate --size=0',
    'gosu postgres /usr/bin/sync -d',
    "'999:999:600:1:0'",
  ]) {
    assert.match(entrypoint, new RegExp(escapeRegExp(exact), 'u'));
  }
  const normalize = functionBody(entrypoint, 'normalize_initdb_auto_config');
  assert.ok(normalize.indexOf("'999:999:600:1:88'") < normalize.indexOf('/usr/bin/truncate'));
  assert.ok(normalize.indexOf('/usr/bin/truncate') < normalize.indexOf('/usr/bin/sync'));
  assert.ok(normalize.indexOf('/usr/bin/sync') < normalize.indexOf("'999:999:600:1:0'"));
});

test('temporary PostgreSQL admits only exact direct roles and suppresses statement leakage', () => {
  const effectiveHba = pgHba
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  assert.deepEqual(effectiveHba, [
    'local all postgres trust',
    'local parenting_pilot_synthetic_v1 parenting_pilot_synthetic_migrator_v1 scram-sha-256',
    'local parenting_pilot_synthetic_v1 parenting_pilot_synthetic_issuer_v1 scram-sha-256',
    'local parenting_pilot_synthetic_v1 parenting_pilot_synthetic_maintenance_v1 scram-sha-256',
    'local parenting_pilot_synthetic_v1 parenting_pilot_synthetic_runtime_v1 scram-sha-256',
    'local all all reject',
    'host all all 0.0.0.0/0 reject',
    'host all all ::/0 reject',
  ]);
  assert.match(postgresqlConfig, /^listen_addresses = ''$/mu);
  assert.match(postgresqlConfig, /^log_statement = 'none'$/mu);
  assert.match(postgresqlConfig, /^log_min_error_statement = panic$/mu);
  assert.match(postgresqlConfig, /^log_min_messages = panic$/mu);
  assert.doesNotMatch(postgresqlConfig, /^\s*(?:include|include_dir|include_if_exists)\b/mu);
  const networkAssertion = functionBody(entrypoint, 'assert_offline_network_namespace');
  assert.match(networkAssertion, /\[ -d \/sys\/class\/net\/lo \]/u);
  assert.match(networkAssertion, /interface_state.*'down'/su);
  assert.match(networkAssertion, /interface_flags & 1/u);
  assert.match(networkAssertion, /wc -l < \/proc\/net\/route/u);
  assert.match(networkAssertion, /\$NF != "lo".*\/proc\/net\/ipv6_route/su);
});

test('the output publish boundary and marker are fail-closed and atomically ordered', () => {
  assert.match(
    initializer,
    /const PROOF_BASENAMES = Object\.freeze\(\[\s*'husband-unused\.proof',\s*'husband\.proof',\s*'wife\.proof',?\s*\] as const\)/u,
  );
  for (const required of [
    'codec.verify',
    'matchesEntirePattern(PROOF_PATTERN, proof)',
    'proof.not_before <= statement_timestamp()',
    'proof.expires_at = $10::timestamptz',
    'proof.expires_at = $16::timestamptz',
    'proof.expires_at = $22::timestamptz',
    'count(DISTINCT proof.jti_fingerprint) = 3',
    "'husband-unused.proof'",
    'new Set([husband.proof, husbandUnused.proof, wife.proof]).size !== 3',
    'count(*) = 0',
    'ALTER ROLE ${sqlIdentifier(POSTGRES_ADMIN_ROLE)} NOLOGIN PASSWORD NULL',
    'PUBLISHED_COMPLETE_PATH',
    'renderLocalPilotOutputComplete',
    'await link(temporaryPath, markerPath)',
    'await unlink(temporaryPath)',
    'await fsyncDirectory(PGDATA)',
  ]) {
    assert.match(initializer, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.doesNotMatch(initializer, /rename\(temporaryPath, markerPath\)/u);
  const markerWriter = functionBody(initializer, 'writeAtomicPgdataMarker');
  assert.ok(markerWriter.indexOf('writePrivateFile') < markerWriter.indexOf('await link'));
  assert.ok(markerWriter.indexOf('await link') < markerWriter.indexOf('await unlink'));
  assert.ok(markerWriter.indexOf('await unlink') < markerWriter.lastIndexOf('fsyncDirectory'));
  const privateWriter = functionBody(initializer, 'writePrivateFile');
  assert.ok(privateWriter.indexOf('handle.chown') < privateWriter.lastIndexOf('handle.sync'));
  assert.ok(privateWriter.indexOf('handle.chmod') < privateWriter.lastIndexOf('handle.sync'));
  assert.match(initializer, /fsyncDirectory\(RUNTIME_SECRET_ROOT\)/u);
  assert.match(initializer, /fsyncDirectory\(PROOF_ROOT\)/u);

  const prepare = functionBody(initializer, 'prepareLocalPilotSyntheticOfflineInitialization');
  assert.match(prepare, /assertExactDirectory\(OUTPUT_ROOT,/u);
  assert.doesNotMatch(prepare, /RootBind/u);
  const seal = functionBody(initializer, 'sealLocalPilotSyntheticOfflineOutput');
  assert.match(seal, /assertPreparedOutputFromRootBind/u);
  assert.match(seal, /writeRootBindPrivateFile\(\s*COMPLETE_PATH,/u);
  const marker = functionBody(initializer, 'writeLocalPilotSyntheticPgdataCompletionMarker');
  assert.match(marker, /assertExactRootBindDirectory\(PUBLISHED_ROOT,/u);
  assert.match(marker, /readStableExactRootBindFile\(\s*PUBLISHED_RECEIPT_PATH,/u);
  assert.match(marker, /readStableExactRootBindFile\(\s*PUBLISHED_COMPLETE_PATH,/u);
  assert.doesNotMatch(marker, /writeRootBindPrivateFile/u);
  const preparedContents = functionBody(initializer, 'assertPreparedOutputContents');
  assert.match(preparedContents, /assertExactDirectory\(RUNTIME_SECRET_ROOT,/u);
  assert.match(preparedContents, /assertExactDirectory\(PROOF_ROOT,/u);
  assert.doesNotMatch(preparedContents, /RootBind/u);
  const rootPreparedContents = functionBody(
    initializer,
    'assertPreparedOutputContentsFromRootBind',
  );
  assert.match(rootPreparedContents, /assertExactRootBindDirectory\(RUNTIME_SECRET_ROOT,/u);
  assert.match(rootPreparedContents, /assertExactRootBindDirectory\(PROOF_ROOT,/u);
  assert.match(rootPreparedContents, /assertExactRootBindFile/u);
  assert.match(rootPreparedContents, /readStableExactRootBindFile/u);
  const rootBindCompatibility = functionBody(initializer, 'assertRootBindCompatibility');
  for (const required of [
    'assertRootMarkerWriter()',
    'assertOutputIdentity(uid, gid)',
    '!isExactLocalPilotRootBindPath(path)',
  ]) {
    assert.match(rootBindCompatibility, new RegExp(escapeRegExp(required), 'u'));
  }
  const rootBindDirectory = functionBody(initializer, 'assertExactRootBindDirectory');
  for (const required of [
    '!isExactLocalPilotRootBindOwnership(stats.uid, stats.gid, uid, gid)',
    '(stats.mode & 0o7777n) !== BigInt(mode)',
    'mode !== 0o700',
    '(await realpath(path)) !== path',
    "actual.join('\\n') !== [...expectedEntries].sort().join('\\n')",
  ]) {
    assert.match(rootBindDirectory, new RegExp(escapeRegExp(required), 'u'));
  }
  const rootBindFileMetadata = functionBody(initializer, 'assertRootBindFileMetadata');
  for (const required of [
    '!stats.isFile()',
    'stats.isSymbolicLink()',
    'stats.nlink !== 1n',
    '!isExactLocalPilotRootBindOwnership(stats.uid, stats.gid, uid, gid)',
    '(stats.mode & 0o7777n) !== BigInt(mode)',
    'stats.size > BigInt(maxBytes)',
  ]) {
    assert.match(rootBindFileMetadata, new RegExp(escapeRegExp(required), 'u'));
  }
  const rootBindRead = functionBody(initializer, 'readStableExactRootBindFile');
  assert.match(rootBindRead, /constants\.O_RDONLY \| constants\.O_NOFOLLOW/u);
  assert.match(rootBindRead, /assertSameStableFile\(linked, before\)/u);
  assert.match(rootBindRead, /assertSameStableFile\(before, after\)/u);
  assert.doesNotMatch(rootBindRead, /BigInt\(uid\)|BigInt\(gid\)/u);
  const rootBindWrite = functionBody(initializer, 'writeRootBindPrivateFile');
  assert.match(rootBindWrite, /path !== COMPLETE_PATH/u);
  assert.match(rootBindWrite, /constants\.O_EXCL \| constants\.O_NOFOLLOW/u);
  assert.match(rootBindWrite, /handle\.chown\(uid, gid\)/u);
  assert.match(rootBindWrite, /assertRootBindFileMetadata/u);
  assert.match(rootBindWrite, /assertExactRootBindFile/u);
  const pgdataMarker = functionBody(initializer, 'writeAtomicPgdataMarker');
  assert.match(
    pgdataMarker,
    /writePrivateFile\(temporaryPath, marker, POSTGRES_UID, POSTGRES_GID\)/u,
  );
  assert.doesNotMatch(pgdataMarker, /RootBind/u);
  const cleanPgdata = functionBody(initializer, 'assertCleanStoppedPgdata');
  assert.doesNotMatch(cleanPgdata, /RootBind/u);
});

test('fresh initdb defaults are replaced only after clean stop with sealed exact evidence', () => {
  for (const required of [
    '370b5193c366173c8746e4275450e1b8797042fc1990b37b5f0ad299604ec0ce',
    '1132bd00e74089857ae5ce58648baf0969a5311774c1ace5faedbffa796f5a88',
    'await writePrivateFile(temporaryPath, sealed, POSTGRES_UID, POSTGRES_GID, 0o600)',
    'await rename(temporaryPath, finalPath)',
    "hba_file = '/var/lib/postgresql/data/pg_hba.conf'",
    "unix_socket_directories = '/run/parenting-pilot-sealed-disabled'",
    'local all all reject\\n',
  ]) {
    assert.match(initializer, new RegExp(escapeRegExp(required), 'u'));
  }
  assert.equal(
    hostContract.SEALED_PGDATA_HBA_SHA256,
    'cd13bc626fbd0273256ca91d1f3034ac9b14c35e26f68c9462a732d28ed2bce3',
  );
  assert.equal(
    hostContract.SEALED_PGDATA_CONFIG_SHA256,
    'efe1c866a207e1279c6daa2281913504ce03c66856c7df13776d9f3242f7fef0',
  );
  const sealOutput = functionBody(initializer, 'sealLocalPilotSyntheticOfflineOutput');
  assert.ok(
    sealOutput.indexOf('assertCleanStoppedPgdata') <
      sealOutput.indexOf('sealFreshInitdbDefaultConfiguration'),
  );
  assert.ok(
    sealOutput.indexOf('sealFreshInitdbDefaultConfiguration') <
      sealOutput.indexOf('writeRootBindPrivateFile'),
  );
  const replace = functionBody(initializer, 'replaceExactFreshInitdbFile');
  assert.ok(replace.indexOf('assertExactFileDigest') < replace.indexOf('writePrivateFile'));
  assert.ok(replace.indexOf('writePrivateFile') < replace.indexOf('rename'));
  assert.ok(replace.indexOf('rename') < replace.lastIndexOf('fsyncDirectory'));
});

test('offline initializer code and migrations cannot enter the runtime image', () => {
  assert.ok(
    runtimeCopier.includes('const pilotApiOfflineAuthority = /^offline-[a-z0-9-]+\\.js$/u;'),
  );
  assert.match(runtimeCopier, /pilotApiOfflineAuthority\.test\(nested\)/u);
  assert.match(runtimeCopier, /pilotApiRealTextAlphaAuthority\.test\(nested\)/u);
  assert.match(initCopier, /apps\/pilot-api/u);
  assert.match(initCopier, /pilotApiRealTextAlphaAuthority\.test\(nested\)/u);
  assert.match(closure, /writeSyntheticPilotApiManifest/u);
  assert.match(closure, /name !== '@parenting-assistant\/local-alpha-core'/u);
  assert.doesNotMatch(runtimeDockerfile, /pilot-migrations/u);
  assert.match(dockerfile, /cp -a packages\/db\/pilot-migrations/u);
  assert.match(dockerfile, /node --version/u);
  assert.match(dockerfile, /process\.version !== 'v24\.18\.0'/u);
  assert.match(dockerfile, /offline-synthetic-initializer\.js/u);
  assert.match(dockerfile, /com\.parenting-assistant\.data-class="synthetic-only"/u);
  assert.match(dockerfile, /ENTRYPOINT \["\/usr\/local\/bin\/parenting-pilot-offline-init"\]/u);
});

test('entrypoint exposes only fixed success and failure output codes', () => {
  const stdout = [...entrypoint.matchAll(/^\s*printf '%s\\n' '([^']+)'\s*$/gmu)].map(
    (match) => match[1],
  );
  assert.deepEqual(stdout, ['LOCAL_PILOT_OFFLINE_INIT_OK', 'LOCAL_PILOT_OFFLINE_MARKER_OK']);
  assert.equal(
    (entrypoint.match(/printf '%s\\n' 'LOCAL_PILOT_OFFLINE_INIT_FAILED' >&3/gu) ?? []).length,
    1,
  );
  assert.match(entrypoint, /exec 2>\/tmp\/parenting-pilot-offline-init-internal\.log/u);
  assert.match(entrypoint, /marker\.log" 2>&1/u);
  assert.doesNotMatch(
    entrypoint,
    /proof-signing-key|migratorPassword|issuerPassword|runtimePassword/u,
  );
  assert.match(entrypoint, /PA_LOCAL_PILOT_INIT_IMAGE_ID/u);
  assert.match(entrypoint, /sha256:\*/u);
});

function functionBody(source, name) {
  const match = new RegExp(`(?:async )?function ${name}\\([^)]*\\)(?::[^\\{]+)? \\{`, 'u').exec(
    source,
  );
  if (match === null) {
    const shellMatch = new RegExp(`^${name}\\(\\) \\{([\\s\\S]*?)^\\}`, 'mu').exec(source);
    assert.notEqual(shellMatch, null, `missing function ${name}`);
    return shellMatch[1];
  }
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
