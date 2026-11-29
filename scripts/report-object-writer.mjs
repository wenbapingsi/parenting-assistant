import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import { Pool } from 'pg';
import { parsePaf2Keyring } from '@parenting-assistant/config';
import { parseSidecarEndpoints } from '@parenting-assistant/config/sidecar-endpoints';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import {
  PgReportObjectWriter,
  assertReportWriterCatalog,
} from '@parenting-assistant/db/report-object-writes';
import {
  UnixReportObjectWriter,
  serveReportObjectSocket,
} from '@parenting-assistant/db/report-object-socket';

function reject() {
  throw new Error('REPORT_OBJECT_WRITER_UNAVAILABLE');
}

async function readPrivate(path) {
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    resolve(path) !== path ||
    /\p{Cc}/u.test(path) ||
    (await realpath(dirname(path))) !== dirname(path)
  )
    reject();
  const uid = process.geteuid?.();
  const parent = await lstat(dirname(path));
  if (!parent.isDirectory() || parent.uid !== uid || (parent.mode & 0o7777) !== 0o700) reject();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.uid !== uid ||
      stat.nlink !== 1 ||
      (stat.mode & 0o7777) !== 0o600 ||
      stat.size < 1 ||
      stat.size > 16384
    )
      reject();
    const buffer = Buffer.alloc(stat.size + 1);
    try {
      if ((await handle.read(buffer, 0, buffer.length, 0)).bytesRead !== stat.size) reject();
      return Buffer.from(buffer.subarray(0, stat.size));
    } finally {
      buffer.fill(0);
    }
  } finally {
    await handle.close();
  }
}

async function reclaimUploads(pool, binding, configPath) {
  const { readReportUploadSettings, separateUploadRoot } =
    await import('@parenting-assistant/config/report-upload-settings');
  const { ReportUploadGateway } = await import('@parenting-assistant/db/report-upload-transport');
  const settings = await readReportUploadSettings(process.env.PA_REPORT_UPLOAD_CONFIG);
  separateUploadRoot(settings.root, [binding.root, binding.socketPath, configPath]);
  if (settings.namespaceId !== binding.namespaceId) reject();
  let gateway;
  try {
    gateway = await ReportUploadGateway.open(settings);
  } finally {
    settings.signingKey.fill(0);
  }
  const {
    rows: [{ expired }],
  } = await pool.query('SELECT pa_upload_expire(64) AS expired');
  const { rows } = await pool.query('SELECT * FROM pa_upload_cleanup_due($1,$2,64)', [
    binding.backendId,
    binding.namespaceId,
  ]);
  let processed = 0,
    failed = 0,
    writer;
  for (const row of rows) {
    try {
      if (row.scope === 'stage') {
        const receipt = await gateway.reclaim(
          {
            stageKey: row.object_key,
            ticketExpiresAt: row.due_at.toISOString(),
            plainLength: row.ciphertext_byte_length - 16,
            cipherSha256: row.ciphertext_sha256,
          },
          row.object_version ?? undefined,
        );
        if (
          receipt &&
          (
            await pool.query('SELECT pa_upload_cleanup_done($1::uuid,$2::text) AS ok', [
              row.object_key,
              receipt.version,
            ])
          ).rows[0]?.ok === true
        )
          processed++;
      } else if (row.scope === 'final') {
        writer ??= await UnixReportObjectWriter.connect(binding);
        if (await writer.retireUpload(row.object_key)) processed++;
      }
    } catch {
      failed++; // The object stays in the ledger until exact-version retirement succeeds.
    }
  }
  if (failed) process.exitCode = 1;
  return { expired, processed, deferred: rows.length - processed, failed };
}

async function run([command, ...args], configPath) {
  if (
    !['serve', 'reclaim-uploads', 'reclaim-one', 'abandon-write', 'restore-original'].includes(
      command,
    ) ||
    (['serve', 'reclaim-uploads', 'reclaim-one'].includes(command)
      ? args.length !== 0
      : args.length !== 1) ||
    (args.length && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(args[0]))
  )
    reject();
  const bytes = await readPrivate(configPath);
  let config;
  try {
    config = JSON.parse(bytes.toString('utf8'));
  } finally {
    bytes.fill(0);
  }
  const fields = [
    'socketPath',
    'root',
    'backendId',
    'namespaceId',
    'householdId',
    'databaseName',
    'schemaName',
    'databaseUrl',
    'keyringFile',
    'runtimeRole',
    'issuerRole',
    'maintenanceRole',
  ].sort();
  if (
    !config ||
    Object.keys(config).sort().join(',') !== fields.join(',') ||
    fields.some(
      (key) => typeof config[key] !== 'string' || !config[key] || /\p{Cc}/u.test(config[key]),
    )
  )
    reject();
  const {
    socketPath,
    root,
    backendId,
    namespaceId,
    householdId,
    databaseName,
    schemaName,
    keyringFile,
    runtimeRole,
    issuerRole,
    maintenanceRole,
  } = config;
  if (
    [keyringFile, configPath, socketPath].some(
      (path) => path === root || path.startsWith(root + sep),
    ) ||
    keyringFile === configPath
  )
    reject();
  const url = new URL(config.databaseUrl);
  const ident = /^[a-z][a-z0-9_]{0,62}$/u;
  const owner = decodeURIComponent(url.username);
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    url.hostname !== '127.0.0.1' ||
    !url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/' + databaseName ||
    !ident.test(databaseName) ||
    ![schemaName, owner, runtimeRole, issuerRole, maintenanceRole].every(
      (v) =>
        ident.test(v) &&
        !v.startsWith('pg_') &&
        !['public', 'postgres', 'information_schema'].includes(v),
    ) ||
    new Set([owner, runtimeRole, issuerRole, maintenanceRole]).size !== 4 ||
    !Number.isInteger(Number(url.port || 5432)) ||
    Number(url.port || 5432) < 1 ||
    Number(url.port || 5432) > 65535
  )
    reject();
  const pushSetting = process.env.PA_REPORT_REVIEW_PUSH_ENQUEUE ?? 'false';
  if (!['true', 'false'].includes(pushSetting)) reject();
  const sendReminders =
    command === 'serve' &&
    process.env.NODE_ENV === 'test' &&
    process.env.PA_REPORT_REVIEW_PUSH_MOCK === 'true';
  const store = await LocalFsBlobStore.open(root, { backendId, namespaceId });
  const raw = await readPrivate(keyringFile);
  let keyring;
  try {
    keyring = parsePaf2Keyring(raw);
  } finally {
    raw.fill(0);
  }
  let fieldProtector, pushChannel, pushCutoffFingerprint;
  try {
    if (sendReminders) {
      if (!process.env.PA_REPORT_REVIEW_SOCKET || !process.env.PA_REPORT_REVIEW_PUSH_CUTOFF_CONFIG)
        reject();
      const { parsePushChannel } = await import('@parenting-assistant/db/push-subscriptions');
      pushChannel = parsePushChannel(
        process.env.PA_REPORT_REVIEW_PUSH_ENVIRONMENT,
        process.env.PA_REPORT_REVIEW_PUSH_TOPIC,
      );
      const { verifyWorkerTransferCutoff } = await import('./planned-host-transfer.mjs');
      pushCutoffFingerprint = await verifyWorkerTransferCutoff(
        process.env.PA_REPORT_REVIEW_PUSH_CUTOFF_CONFIG,
        process.env.PA_HOST_TRANSFER_CUTOFF,
        {
          databaseUrl: config.databaseUrl,
          schema: schemaName,
          writer: { reportsRoot: root, keyring, householdId },
        },
      );
    }
    fieldProtector = new NodeAes256GcmKeyringFieldProtector(keyring);
  } finally {
    for (const entry of keyring.keys) entry.masterKey.fill(0);
  }
  const databaseHost = url.hostname,
    databasePort = Number(url.port || 5432);
  const pool = new Pool({
    host: databaseHost,
    port: databasePort,
    user: owner,
    password: decodeURIComponent(url.password),
    database: databaseName,
    ssl: false,
    options:
      '-c search_path=' +
      schemaName +
      ' -c app.report_review_push_enqueue=' +
      (pushSetting === 'true' ? 'on' : 'off'),
    connectionTimeoutMillis: 5000,
    statement_timeout: 25000,
    lock_timeout: 5000,
    max: 4,
    application_name: 'report-object-writer',
  });
  pool.on('error', () => process.stderr.write('REPORT_OBJECT_WRITER_UNAVAILABLE\n'));
  let channel, reviewChannel;
  try {
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT current_database()=$1 AND current_user=$2 AND session_user=$2
        AND current_schema()=$3 AND current_setting('role')='none' AND (SELECT nspowner FROM pg_namespace WHERE nspname=$3)=current_user::regrole
        AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication))
        AS ok`,
        [databaseName, owner, schemaName],
      );
      if (result.rows[0]?.ok !== true) reject();
      await assertReportWriterCatalog(client, {
        schemaName,
        runtimeRole,
        issuerRole,
        maintenanceRole,
      });
    } finally {
      client.release();
    }
    const writer = new PgReportObjectWriter({
      householdId,
      store,
      journalPool: pool,
      fieldProtector,
    });
    const binding = {
      socketPath,
      root,
      backendId,
      namespaceId,
      householdId,
      databaseName,
      schemaName,
      databaseHost,
      databasePort,
      fieldProtector,
    };
    if (command === 'reclaim-uploads') {
      process.stdout.write(JSON.stringify(await reclaimUploads(pool, binding, configPath)) + '\n');
    } else if (command === 'serve') {
      channel = await serveReportObjectSocket(binding, writer);
      const reviewSocket = process.env.PA_REPORT_REVIEW_SOCKET;
      if (reviewSocket !== undefined) {
        if (
          reviewSocket === socketPath ||
          reviewSocket === root ||
          reviewSocket.startsWith(root + sep)
        )
          reject();
        const { DoclingRawDocumentProvider } = await import('@parenting-assistant/providers');
        const endpoints = parseSidecarEndpoints(process.env);
        const provider = new DoclingRawDocumentProvider({
          endpoint: endpoints.docling + '/v1/convert/file',
        });
        const { serveLocalReportReviewSocket } =
          await import('../apps/pilot-api/dist/local-report-prefill-socket.js');
        const { processLocalReportReview } =
          await import('../apps/pilot-api/dist/local-report-prefill-service.js');
        let dispatch;
        if (pushChannel) {
          const { PgPushAttemptStore } = await import('../apps/worker/dist/pg-push-dispatch.js');
          const { deliverPrivatePush } =
            await import('../apps/worker/dist/private-push-delivery.js');
          const { createMockApnsSender } = await import('../apps/worker/dist/mock-push.js');
          const sender = createMockApnsSender(process.env);
          if (!sender) reject();
          const dependencies = {
            store: new PgPushAttemptStore(pool, householdId),
            protector: fieldProtector,
            sender,
            channel: pushChannel,
          };
          dispatch = (attempt, signal) => deliverPrivatePush(dependencies, attempt, signal);
        }
        reviewChannel = await serveLocalReportReviewSocket(
          reviewSocket,
          {
            ...binding,
            pushCutoffFingerprint,
            ...(pushChannel && { pushClaimScope: { householdId, ...pushChannel } }),
          },
          (job, signal) =>
            processLocalReportReview(
              { pool, householdId, store, fieldProtector, provider },
              job,
              signal,
            ),
          dispatch,
        );
      }
      await new Promise((resolve) => {
        process.once('SIGINT', resolve);
        process.once('SIGTERM', resolve);
        process.stdout.write('{"status":"ready"}\n');
      });
    } else {
      let processed;
      if (command === 'restore-original') processed = await writer.restoreOriginal(args[0]);
      else if (command === 'abandon-write') processed = await writer.abandonWrite(args[0]);
      else processed = await writer.reclaimOne();
      process.stdout.write(JSON.stringify({ processed }) + '\n');
    }
  } finally {
    try {
      try {
        if (reviewChannel) await reviewChannel.close();
      } finally {
        if (channel) await channel.close();
      }
    } finally {
      try {
        await pool.end();
      } finally {
        fieldProtector.dispose();
      }
    }
  }
}

run(process.argv.slice(2), process.env.PA_REPORT_OBJECT_WRITER_CONFIG).catch(() => {
  process.stderr.write('REPORT_OBJECT_WRITER_UNAVAILABLE\n');
  process.exitCode = 1;
});
