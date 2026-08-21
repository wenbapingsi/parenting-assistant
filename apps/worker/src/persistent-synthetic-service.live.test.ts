import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer as createTcpServer } from 'node:net';
import { fileURLToPath } from 'node:url';

import { MOCK_SIGNATURE_HEADERS, createMockWebhookSignature } from '@parenting-assistant/channels';
import {
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  PgTransactionPort,
  applySqlMigrations,
  canonicalizeChannelIdentityAddress,
  createPool,
  fieldProtectorFromBase64Url,
  type FieldProtector,
  type Queryable,
} from '@parenting-assistant/db';
import { QueueClassSchema, redisConnectionFromUrl } from '@parenting-assistant/queue';
import {
  PERSISTENT_SYNTHETIC_MARKER,
  PERSISTENT_SYNTHETIC_PROFILE,
  SYNTHETIC_IDS,
} from '@parenting-assistant/testkit';
import { Queue } from 'bullmq';
import { describe, expect, it } from 'vitest';

import { AUTHORIZED_DELIVERY_CONSUMER } from './authorized-delivery-handler.js';
import { SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE } from './persistent-conversation-processor.js';
import { TRANSACTIONAL_CONVERSATION_CONSUMER } from './transactional-conversation-consumer.js';

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL']?.trim() || undefined;
const liveRedisUrl = process.env['PA_REDIS_TEST_URL']?.trim() || undefined;
const liveDependenciesConfigured = liveDatabaseUrl !== undefined && liveRedisUrl !== undefined;

const API_ENTRY = fileURLToPath(
  new URL('../../api/dist/persistent-synthetic-index.js', import.meta.url),
);
const WORKER_ENTRY = fileURLToPath(
  new URL('../dist/persistent-synthetic-index.js', import.meta.url),
);
const SINK_FIXTURE = fileURLToPath(
  new URL('../test/fixtures/persistent-synthetic-sink.mjs', import.meta.url),
);
const PROJECT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const MIGRATION_DIRECTORY = fileURLToPath(
  new URL('../../../packages/db/migrations', import.meta.url),
);

const API_READY_TIMEOUT_MS = 15_000;
const DELIVERY_TIMEOUT_MS = 20_000;
const CHILD_EXIT_TIMEOUT_MS = 20_000;
const MAX_CHILD_LOG_BYTES = 256 * 1024;
const ACK_WARMUP_COUNT = 5;
const ACK_SAMPLE_COUNT = 25;
const ACK_P95_LIMIT_MS = 1_000;
const SAFE_REPLY_DIGEST = createHash('sha256')
  .update(SYNTHETIC_SAFE_UNAVAILABLE_TEMPLATE.text, 'utf8')
  .digest('hex');

describe('persistent synthetic live acceptance helpers', () => {
  it('accepts only literal loopback base URLs without driver override parameters', () => {
    expect(() =>
      assertLiteralLoopbackUrl('postgresql://synthetic@127.0.0.1:5432/synthetic', [
        'postgres:',
        'postgresql:',
      ]),
    ).not.toThrow();
    expect(() => assertLiteralLoopbackUrl('redis://127.0.0.1:6379/15', ['redis:'])).not.toThrow();
    for (const unsafe of [
      'postgresql://synthetic@localhost:5432/synthetic',
      'postgresql://synthetic@127.0.0.1:5432/synthetic?host=evil.example',
      'postgresql://synthetic@127.0.0.1:5432/synthetic?sslkey=/tmp/key',
      'redis://127.0.0.1:6379?host=evil.example',
    ]) {
      expect(() =>
        assertLiteralLoopbackUrl(
          unsafe,
          unsafe.startsWith('redis:') ? ['redis:'] : ['postgres:', 'postgresql:'],
        ),
      ).toThrow('Live dependency URL is not literal loopback');
    }
  });

  it('uses the fixed nearest-rank percentile calculation for 25 samples', () => {
    expect(
      nearestRank(
        Array.from({ length: 25 }, (_value, index) => index + 1),
        0.95,
      ),
    ).toBe(24);
  });
});

describe.skipIf(!liveDependenciesConfigured)(
  'persistent synthetic HTTP service restart acceptance',
  () => {
    it('acknowledges committed callbacks at p95 below one second without a worker', async () => {
      await withPersistentServiceHarness(async (harness) => {
        const api = harness.startApi();
        await waitForApiReady(api, harness.apiPort);

        const totalCallbacks = ACK_WARMUP_COUNT + ACK_SAMPLE_COUNT;
        const samples: number[] = [];
        for (let index = 0; index < totalCallbacks; index += 1) {
          const text = `确认时限合成正文-${index}-${harness.suffix}`;
          harness.forbidInLogs(text);
          const request = webhookRequest(
            `ack-${index}-${harness.suffix}`,
            text,
            harness.mockSecret,
          );
          const startedAt = process.hrtime.bigint();
          const response = await postWebhook(harness.apiPort, request);
          const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

          expect(response.status).toBe(202);
          expect(response.body).toMatchObject({ accepted: true, duplicate: false });
          if (index >= ACK_WARMUP_COUNT) samples.push(elapsedMs);
        }

        expect(samples).toHaveLength(ACK_SAMPLE_COUNT);
        expect(nearestRank(samples, 0.95)).toBeLessThan(ACK_P95_LIMIT_MS);
        await expect(acknowledgementPathCounts(harness.database)).resolves.toEqual({
          callbackReceipts: String(totalCallbacks),
          inboundEvents: String(totalCallbacks),
          inboundMessages: String(totalCallbacks),
          conversationOutbox: String(totalCallbacks),
          pendingConversationOutbox: String(totalCallbacks),
        });
        await expect(sinkState(harness)).resolves.toEqual({
          mode: 'normal',
          attempts: 0,
          businessDeliveries: 0,
          idempotencyKeys: 0,
          bodyDigests: [],
        });
        await expect(callbackSecurityEventSummary(harness.database)).resolves.toEqual([]);

        await stopChild(api, 'SIGTERM');
      });
    }, 90_000);

    it('persists before ack, restarts safely, deduplicates, and never retries an uncertain send', async () => {
      await withPersistentServiceHarness(async (harness) => {
        const api = harness.startApi();
        const pausedWorker = harness.startWorker('paused');
        await Promise.all([
          waitForApiReady(api, harness.apiPort),
          waitForOutput(pausedWorker, 'PERSISTENT_SYNTHETIC_WORKER_PAUSED'),
        ]);

        const invalidText = `非法签名正文-${harness.suffix}`;
        const expiredText = `过期签名正文-${harness.suffix}`;
        harness.forbidInLogs(invalidText, expiredText);
        const invalid = webhookRequest(
          `invalid-${harness.suffix}`,
          invalidText,
          harness.mockSecret,
          { signature: '0'.repeat(64) },
        );
        await expect(postWebhook(harness.apiPort, invalid)).resolves.toEqual({
          status: 401,
          body: {
            code: 'invalid_callback_authentication',
            message: 'Callback rejected',
          },
        });

        const expired = webhookRequest(
          `expired-${harness.suffix}`,
          expiredText,
          harness.mockSecret,
          { timestampSeconds: Math.floor(Date.now() / 1_000) - 600 },
        );
        await expect(postWebhook(harness.apiPort, expired)).resolves.toEqual({
          status: 401,
          body: {
            code: 'invalid_callback_authentication',
            message: 'Callback rejected',
          },
        });
        await expect(ingressCounts(harness.database)).resolves.toEqual({
          callbackReceipts: '0',
          inboundEvents: '0',
          inboundMessages: '0',
          conversationOutbox: '0',
        });
        await expect(callbackSecurityEventSummary(harness.database)).resolves.toEqual([
          { reasonCode: 'INVALID_SIGNATURE', occurrences: '1' },
          { reasonCode: 'REPLAY_WINDOW_EXCEEDED', occurrences: '1' },
        ]);

        const ordinaryText = `宝宝今天精神很好-${harness.suffix}`;
        harness.forbidInLogs(ordinaryText);
        const acceptedRequest = webhookRequest(
          `normal-${harness.suffix}`,
          ordinaryText,
          harness.mockSecret,
        );
        const accepted = await postWebhook(harness.apiPort, acceptedRequest);
        expect(accepted.status).toBe(202);
        expect(accepted.body).toMatchObject({ accepted: true, duplicate: false });
        const firstInboundEventId = requiredString(accepted.body, 'inboundEventId');

        await expect(ingressCounts(harness.database)).resolves.toEqual({
          callbackReceipts: '1',
          inboundEvents: '1',
          inboundMessages: '1',
          conversationOutbox: '1',
        });
        await expect(conversationOutboxState(harness.database, firstInboundEventId)).resolves.toBe(
          'pending',
        );

        const conflictingText = `同事件冲突正文-${harness.suffix}`;
        harness.forbidInLogs(conflictingText);
        const conflictRequest = webhookRequest(
          `normal-${harness.suffix}`,
          conflictingText,
          harness.mockSecret,
        );
        const conflict = await postWebhook(harness.apiPort, conflictRequest);
        expect(conflict.status).toBe(409);
        expect(conflict.body).toMatchObject({ code: 'inbound_event_conflict' });
        await expect(ingressCounts(harness.database)).resolves.toEqual({
          callbackReceipts: '1',
          inboundEvents: '1',
          inboundMessages: '1',
          conversationOutbox: '1',
        });
        await expect(callbackSecurityEventSummary(harness.database)).resolves.toEqual([
          { reasonCode: 'INBOUND_EVENT_CONFLICT', occurrences: '1' },
          { reasonCode: 'INVALID_SIGNATURE', occurrences: '1' },
          { reasonCode: 'REPLAY_WINDOW_EXCEEDED', occurrences: '1' },
        ]);

        await Promise.all([stopChild(api, 'SIGKILL'), stopChild(pausedWorker, 'SIGKILL')]);

        const restartedApi = harness.startApi();
        const runningWorker = harness.startWorker('running');
        await Promise.all([
          waitForApiReady(restartedApi, harness.apiPort),
          waitForOutput(runningWorker, 'PERSISTENT_SYNTHETIC_WORKER_READY'),
        ]);

        await eventually(async () => {
          const status = await outboundStatus(harness.database, firstInboundEventId);
          return status === 'delivered' ? status : undefined;
        }, 'persistent synthetic reply did not reach delivered');
        await eventually(async () => {
          const state = await sinkState(harness);
          return state.attempts === 1 &&
            state.businessDeliveries === 1 &&
            state.bodyDigests.length === 1 &&
            state.bodyDigests[0] === SAFE_REPLY_DIGEST
            ? state
            : undefined;
        }, 'loopback sink did not observe one idempotent delivery');
        await expectDurableExactlyOnce(harness.database, firstInboundEventId);
        await expect(callbackSecurityEventSummary(harness.database)).resolves.toEqual([
          { reasonCode: 'INBOUND_EVENT_CONFLICT', occurrences: '1' },
          { reasonCode: 'INVALID_SIGNATURE', occurrences: '1' },
          { reasonCode: 'REPLAY_WINDOW_EXCEEDED', occurrences: '1' },
        ]);

        const duplicate = await postWebhook(harness.apiPort, acceptedRequest);
        expect(duplicate.status).toBe(202);
        expect(duplicate.body).toMatchObject({
          accepted: true,
          duplicate: true,
          inboundEventId: firstInboundEventId,
        });
        await wait(600);
        await expect(sinkState(harness)).resolves.toMatchObject({
          attempts: 1,
          businessDeliveries: 1,
          idempotencyKeys: 1,
          bodyDigests: [SAFE_REPLY_DIGEST],
        });
        await expect(ingressCounts(harness.database)).resolves.toEqual({
          callbackReceipts: '1',
          inboundEvents: '1',
          inboundMessages: '1',
          conversationOutbox: '1',
        });
        await expectDurableExactlyOnce(harness.database, firstInboundEventId);
        await expect(callbackSecurityEventSummary(harness.database)).resolves.toEqual([
          { reasonCode: 'INBOUND_EVENT_CONFLICT', occurrences: '1' },
          { reasonCode: 'INVALID_SIGNATURE', occurrences: '1' },
          { reasonCode: 'REPLAY_WINDOW_EXCEEDED', occurrences: '1' },
        ]);

        await setSinkMode(harness, 'accept_hang');
        const uncertainText = `已接收但无确认正文-${harness.suffix}`;
        harness.forbidInLogs(uncertainText);
        const uncertainRequest = webhookRequest(
          `uncertain-${harness.suffix}`,
          uncertainText,
          harness.mockSecret,
        );
        const uncertainAccepted = await postWebhook(harness.apiPort, uncertainRequest);
        expect(uncertainAccepted.status).toBe(202);
        expect(uncertainAccepted.body).toMatchObject({ accepted: true, duplicate: false });
        const uncertainInboundEventId = requiredString(uncertainAccepted.body, 'inboundEventId');

        await eventually(async () => {
          const status = await outboundStatus(harness.database, uncertainInboundEventId);
          return status === 'send_uncertain' ? status : undefined;
        }, 'accepted-without-ack send did not become send_uncertain');
        await eventually(async () => {
          const state = await sinkState(harness);
          return state.attempts === 2 &&
            state.businessDeliveries === 2 &&
            state.bodyDigests.length === 2 &&
            state.bodyDigests.every((digest) => digest === SAFE_REPLY_DIGEST)
            ? state
            : undefined;
        }, 'loopback sink did not retain the outcome-unknown effect');
        const uncertainDeliveryOutboxEventId = await deliveryOutboxEventId(
          harness.database,
          uncertainInboundEventId,
        );

        await stopChild(runningWorker, 'SIGKILL');
        const secondWorker = harness.startWorker('running');
        await waitForOutput(secondWorker, 'PERSISTENT_SYNTHETIC_WORKER_READY');
        await eventually(
          async () => {
            const state = await retainedQueueJobState(
              harness,
              'delivery',
              uncertainDeliveryOutboxEventId,
            );
            return state === 'completed' ? state : undefined;
          },
          'uncertain delivery job did not converge through the duplicate receipt after restart',
          40_000,
        );
        await wait(1_000);
        await expect(outboundStatus(harness.database, uncertainInboundEventId)).resolves.toBe(
          'send_uncertain',
        );
        await expect(sinkState(harness)).resolves.toMatchObject({
          attempts: 2,
          businessDeliveries: 2,
          idempotencyKeys: 2,
          bodyDigests: [SAFE_REPLY_DIGEST, SAFE_REPLY_DIGEST],
        });
        await expectDurableExactlyOnce(harness.database, firstInboundEventId);
        await expectDurableExactlyOnce(harness.database, uncertainInboundEventId);

        await Promise.all([stopChild(secondWorker, 'SIGTERM'), stopChild(restartedApi, 'SIGTERM')]);
      });
    }, 180_000);
  },
);

type DatabasePool = ReturnType<typeof createPool>;
type MaintenanceMode = 'running' | 'paused';
type ProcessSignal = 'SIGKILL' | 'SIGTERM';

interface ChildExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

type Settlement =
  | Readonly<{ status: 'fulfilled'; value: unknown }>
  | Readonly<{ status: 'rejected'; reason: unknown }>;

interface ManagedChild {
  readonly label: string;
  readonly process: ChildProcessWithoutNullStreams;
  readonly exit: Promise<ChildExit>;
  stdout: string;
  stderr: string;
  logOverflow: boolean;
  spawnError: Error | undefined;
  stopped: boolean;
}

interface SinkState {
  readonly mode: 'normal' | 'accept_hang';
  readonly attempts: number;
  readonly businessDeliveries: number;
  readonly idempotencyKeys: number;
  readonly bodyDigests: readonly string[];
}

interface WebhookRequest {
  readonly rawBody: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly signature: string;
}

interface HttpJsonResponse {
  readonly status: number;
  readonly body: Readonly<Record<string, unknown>>;
}

interface PersistentServiceHarness {
  readonly suffix: string;
  readonly schema: string;
  readonly namespace: string;
  readonly keyPrefix: string;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly database: DatabasePool;
  readonly apiPort: number;
  readonly workerPort: number;
  readonly sinkPort: number;
  readonly sinkSendToken: string;
  readonly sinkControlToken: string;
  readonly fieldKey: string;
  readonly mockSecret: string;
  readonly children: ManagedChild[];
  startApi(): ManagedChild;
  startWorker(mode: MaintenanceMode): ManagedChild;
  forbidInLogs(...values: readonly string[]): void;
}

async function withPersistentServiceHarness(
  operation: (harness: PersistentServiceHarness) => Promise<void>,
): Promise<void> {
  if (liveDatabaseUrl === undefined || liveRedisUrl === undefined) {
    throw new Error('Persistent service live dependencies are missing');
  }
  assertLiteralLoopbackUrl(liveDatabaseUrl, ['postgres:', 'postgresql:']);
  assertLiteralLoopbackUrl(liveRedisUrl, ['redis:']);

  const suffix = randomBytes(8).toString('hex');
  const schema = `pa_service_${suffix}`;
  const namespace = `p13_${suffix}`;
  const keyPrefix = namespace;
  assertSafeSchema(schema);
  assertSafeNamespace(namespace, keyPrefix);

  const administration = createPool(liveDatabaseUrl);
  let database: DatabasePool | undefined;
  let schemaCreated = false;
  let primaryError: unknown;
  const children: ManagedChild[] = [];
  const forbiddenLogs = new Set<string>();

  try {
    await administration.query(`CREATE SCHEMA ${quoteSchema(schema)}`);
    schemaCreated = true;
    const databaseUrl = databaseUrlForSchema(liveDatabaseUrl, schema);
    database = createPool(databaseUrl);
    await applySqlMigrations(database, MIGRATION_DIRECTORY);

    const fieldKey = randomBytes(32).toString('base64url');
    const mockSecret = randomBytes(32).toString('base64url');
    const sinkSendToken = randomBytes(32).toString('base64url');
    const sinkControlToken = randomBytes(32).toString('base64url');
    await seedPersistentSyntheticProfile(
      new PgTransactionPort(database),
      fieldProtectorFromBase64Url(fieldKey),
    );

    const sinkPort = await availableLoopbackPort();
    const sink = spawnManaged('sink', SINK_FIXTURE, {
      PA_SINK_FIXTURE_PORT: String(sinkPort),
      PA_SINK_FIXTURE_SEND_TOKEN: sinkSendToken,
      PA_SINK_FIXTURE_CONTROL_TOKEN: sinkControlToken,
    });
    children.push(sink);
    await waitForOutput(sink, 'PERSISTENT_SYNTHETIC_SINK_READY');

    const apiPort = await availableLoopbackPort();
    const workerPort = await distinctLoopbackPort(new Set([sinkPort, apiPort]));
    const commonEnvironment = Object.freeze({
      NODE_ENV: 'development',
      PA_PERSISTENT_SYNTHETIC: 'true',
      DATABASE_URL: databaseUrl,
      REDIS_URL: liveRedisUrl,
      FIELD_ENCRYPTION_KEY: fieldKey,
      MOCK_CHANNEL_SECRET: mockSecret,
      PA_SYNTHETIC_QUEUE_NAMESPACE: namespace,
      PA_SYNTHETIC_QUEUE_KEY_PREFIX: keyPrefix,
      PA_SYNTHETIC_SINK_URL: `http://127.0.0.1:${sinkPort}/send`,
      PA_SYNTHETIC_SINK_TOKEN: sinkSendToken,
      PORT: String(apiPort),
      PA_SYNTHETIC_WORKER_PORT: String(workerPort),
    });

    for (const value of [
      liveDatabaseUrl,
      databaseUrl,
      liveRedisUrl,
      fieldKey,
      mockSecret,
      sinkSendToken,
      sinkControlToken,
      commonEnvironment.PA_SYNTHETIC_SINK_URL,
      `http://127.0.0.1:${apiPort}`,
      `http://127.0.0.1:${workerPort}`,
      PERSISTENT_SYNTHETIC_PROFILE.accountId,
      PERSISTENT_SYNTHETIC_PROFILE.externalUserId,
    ]) {
      forbiddenLogs.add(value);
    }
    for (const dependencyUrl of [liveDatabaseUrl, databaseUrl, liveRedisUrl]) {
      const parsed = new URL(dependencyUrl);
      forbiddenLogs.add(parsed.host);
      if (parsed.password.length > 0) forbiddenLogs.add(decodeURIComponent(parsed.password));
    }

    const activeDatabase = database;
    const harness: PersistentServiceHarness = {
      suffix,
      schema,
      namespace,
      keyPrefix,
      databaseUrl,
      redisUrl: liveRedisUrl,
      database: activeDatabase,
      apiPort,
      workerPort,
      sinkPort,
      sinkSendToken,
      sinkControlToken,
      fieldKey,
      mockSecret,
      children,
      startApi() {
        const child = spawnManaged('api', API_ENTRY, commonEnvironment);
        children.push(child);
        return child;
      },
      startWorker(mode) {
        const child = spawnManaged('worker', WORKER_ENTRY, {
          ...commonEnvironment,
          PA_SYNTHETIC_MAINTENANCE_MODE: mode,
        });
        children.push(child);
        return child;
      },
      forbidInLogs(...values) {
        for (const value of values) forbiddenLogs.add(value);
      },
    };
    await operation(harness);
  } catch (error) {
    primaryError = error;
  }

  const cleanupResults: Settlement[] = [];
  for (const child of [...children].reverse()) {
    cleanupResults.push(await settle(() => stopChildIfRunning(child)));
  }
  cleanupResults.push(await settle(() => assertDisclosureSafeChildLogs(children, forbiddenLogs)));
  cleanupResults.push(await settle(() => cleanupRedisQueues(liveRedisUrl, namespace, keyPrefix)));
  if (database !== undefined) cleanupResults.push(await settle(() => database?.end()));
  if (schemaCreated) {
    cleanupResults.push(
      await settle(() => administration.query(`DROP SCHEMA ${quoteSchema(schema)} CASCADE`)),
    );
  }
  cleanupResults.push(await settle(() => administration.end()));

  const cleanupFailures = cleanupResults
    .filter(
      (result): result is Extract<Settlement, { status: 'rejected' }> =>
        result.status === 'rejected',
    )
    .map((result) => result.reason);
  if (primaryError !== undefined) {
    if (cleanupFailures.length > 0) {
      throw new AggregateError(
        [primaryError, ...cleanupFailures],
        'Persistent service operation and cleanup failed',
      );
    }
    throw errorFromUnknown(primaryError, 'Persistent service operation failed');
  }
  if (cleanupFailures.length > 0) {
    throw new AggregateError(cleanupFailures, 'Persistent service cleanup failed');
  }
}

async function seedPersistentSyntheticProfile(
  transactions: PgTransactionPort,
  protector: FieldProtector,
): Promise<void> {
  const now = new Date();
  const profile = PERSISTENT_SYNTHETIC_PROFILE;
  const address = {
    channel: profile.channel,
    accountId: profile.accountId,
    externalUserId: profile.externalUserId,
  };
  const addressFingerprint = await protector.keyedFingerprint(
    canonicalizeChannelIdentityAddress(address),
    CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  );
  const identityCoordinates = {
    recordId: profile.bindingId,
    householdId: profile.householdId,
    memberId: profile.memberId,
    channel: profile.channel,
  } as const;
  const [accountCiphertext, externalUserCiphertext, canaryCiphertext] = await Promise.all([
    protector.protectString(profile.accountId, {
      ...identityCoordinates,
      purpose: 'channel-identity-account-id:v1',
      fieldName: 'accountId',
    }),
    protector.protectString(profile.externalUserId, {
      ...identityCoordinates,
      purpose: 'channel-identity-external-user-id:v1',
      fieldName: 'externalUserId',
    }),
    protector.protectString(PERSISTENT_SYNTHETIC_MARKER.canary, {
      purpose: PERSISTENT_SYNTHETIC_MARKER.canaryPurpose,
      householdId: profile.householdId,
      recordId: profile.householdId,
      fieldName: PERSISTENT_SYNTHETIC_MARKER.canaryFieldName,
    }),
  ]);

  await transactions.withTransaction(async (transaction) => {
    await transaction.query(
      `CREATE TABLE persistent_synthetic_runtime_marker (
         id text PRIMARY KEY,
         profile_version text NOT NULL,
         household_id uuid NOT NULL UNIQUE REFERENCES households(id),
         canary_ciphertext bytea NOT NULL,
         created_at timestamptz NOT NULL
       )`,
    );
    await transaction.query(
      `INSERT INTO households (id, timezone, status, created_at, updated_at)
       VALUES ($1, 'Asia/Shanghai', 'active', $2, $2)`,
      [profile.householdId, now],
    );
    await transaction.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [
      profile.memberId,
      now,
    ]);
    await transaction.query(
      `INSERT INTO household_memberships
         (id, household_id, user_id, roles, status, relationship, version, created_at, updated_at)
       VALUES ($1, $2, $1, ARRAY['system_admin', 'co_guardian'],
               'active', 'father', 1, $3, $3)`,
      [profile.memberId, profile.householdId, now],
    );
    await transaction.query(
      `INSERT INTO children
         (id, household_id, status, version, created_at, updated_at)
       VALUES ($1, $2, 'active', 1, $3, $3)`,
      [SYNTHETIC_IDS.child, profile.householdId, now],
    );
    await transaction.query(
      `INSERT INTO channel_identities
         (id, household_id, user_id, channel, account_id_ciphertext,
          external_user_id_ciphertext, address_fingerprint, status, version, bound_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1, $8)`,
      [
        profile.bindingId,
        profile.householdId,
        profile.memberId,
        profile.channel,
        Buffer.from(accountCiphertext),
        Buffer.from(externalUserCiphertext),
        addressFingerprint,
        now,
      ],
    );
    await transaction.query(
      `INSERT INTO persistent_synthetic_runtime_marker
         (id, profile_version, household_id, canary_ciphertext, created_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        PERSISTENT_SYNTHETIC_MARKER.id,
        PERSISTENT_SYNTHETIC_MARKER.profileVersion,
        profile.householdId,
        Buffer.from(canaryCiphertext),
        now,
      ],
    );
  });
}

function spawnManaged(
  label: string,
  entry: string,
  environment: Readonly<Record<string, string>>,
): ManagedChild {
  const child = spawn(process.execPath, [entry], {
    cwd: PROJECT_ROOT,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: safeChildEnvironment(environment),
  });
  let resolveExit: ((exit: ChildExit) => void) | undefined;
  const exit = new Promise<ChildExit>((resolve) => {
    resolveExit = resolve;
  });
  const managed: ManagedChild = {
    label,
    process: child,
    exit,
    stdout: '',
    stderr: '',
    logOverflow: false,
    spawnError: undefined,
    stopped: false,
  };
  child.stdin.end();
  child.stdout.on('data', (chunk: Buffer) => appendChildLog(managed, 'stdout', chunk));
  child.stderr.on('data', (chunk: Buffer) => appendChildLog(managed, 'stderr', chunk));
  child.once('error', (error) => {
    managed.spawnError = error;
  });
  child.once('close', (code, signal) => resolveExit?.({ code, signal }));
  return managed;
}

function safeChildEnvironment(overrides: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  return {
    ...(process.env['PATH'] === undefined ? {} : { PATH: process.env['PATH'] }),
    ...(process.env['TMPDIR'] === undefined ? {} : { TMPDIR: process.env['TMPDIR'] }),
    FORCE_COLOR: '0',
    ...overrides,
  };
}

function appendChildLog(child: ManagedChild, stream: 'stdout' | 'stderr', chunk: Buffer): void {
  const value = chunk.toString('utf8');
  const combinedBytes =
    Buffer.byteLength(child.stdout, 'utf8') +
    Buffer.byteLength(child.stderr, 'utf8') +
    Buffer.byteLength(value, 'utf8');
  if (combinedBytes > MAX_CHILD_LOG_BYTES) {
    child.logOverflow = true;
    return;
  }
  child[stream] += value;
}

async function waitForOutput(
  child: ManagedChild,
  marker: string,
  timeoutMs = API_READY_TIMEOUT_MS,
): Promise<void> {
  await eventually(
    async () => {
      if (child.spawnError !== undefined || child.process.exitCode !== null) {
        throw new Error('Persistent synthetic child exited before readiness');
      }
      return child.stdout.includes(marker) ? true : undefined;
    },
    'Persistent synthetic child readiness marker was not observed',
    timeoutMs,
  );
}

async function waitForApiReady(child: ManagedChild, port: number): Promise<void> {
  await eventually(async () => {
    if (child.spawnError !== undefined || child.process.exitCode !== null) {
      throw new Error('Persistent synthetic API exited before readiness');
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health/ready`, {
        redirect: 'error',
        signal: AbortSignal.timeout(1_000),
      });
      return response.status === 200 ? true : undefined;
    } catch {
      return undefined;
    }
  }, 'Persistent synthetic API did not become ready');
}

async function stopChild(child: ManagedChild, signal: ProcessSignal): Promise<void> {
  if (child.stopped) {
    await promiseWithin(child.exit, CHILD_EXIT_TIMEOUT_MS);
    return;
  }
  if (child.process.exitCode !== null || child.process.signalCode !== null) {
    await promiseWithin(child.exit, CHILD_EXIT_TIMEOUT_MS);
    throw new Error('Persistent synthetic child exited before the requested signal');
  }
  if (!child.process.kill(signal)) throw new Error('Persistent synthetic child signal failed');
  const exit = await promiseWithin(child.exit, CHILD_EXIT_TIMEOUT_MS);
  if (signal === 'SIGKILL') {
    if (exit.signal !== 'SIGKILL') throw new Error('Persistent synthetic child was not SIGKILLed');
    child.stopped = true;
    return;
  }
  if (exit.code !== 0 || exit.signal !== null) {
    throw new Error('Persistent synthetic child did not stop cleanly');
  }
  child.stopped = true;
}

async function stopChildIfRunning(child: ManagedChild): Promise<void> {
  if (child.stopped) {
    await promiseWithin(child.exit, CHILD_EXIT_TIMEOUT_MS);
    return;
  }
  if (child.process.exitCode !== null || child.process.signalCode !== null) {
    await promiseWithin(child.exit, CHILD_EXIT_TIMEOUT_MS);
    throw new Error('Persistent synthetic child exited unexpectedly');
  }
  try {
    await stopChild(child, 'SIGTERM');
  } catch (error) {
    if (child.process.exitCode === null && child.process.signalCode === null) {
      child.process.kill('SIGKILL');
      await promiseWithin(child.exit, 5_000).catch(() => undefined);
    }
    throw error;
  }
}

function webhookRequest(
  externalEventId: string,
  text: string,
  secret: string,
  options: Readonly<{ signature?: string; timestampSeconds?: number }> = {},
): WebhookRequest {
  const now = new Date();
  const timestamp = String(options.timestampSeconds ?? Math.floor(now.valueOf() / 1_000));
  const nonce = randomBytes(12).toString('hex');
  const rawBody = JSON.stringify({
    event_id: externalEventId,
    account_id: PERSISTENT_SYNTHETIC_PROFILE.accountId,
    user_id: PERSISTENT_SYNTHETIC_PROFILE.externalUserId,
    type: 'text',
    text,
    sent_at: now.toISOString(),
  });
  return Object.freeze({
    rawBody,
    timestamp,
    nonce,
    signature: options.signature ?? createMockWebhookSignature(secret, timestamp, nonce, rawBody),
  });
}

async function postWebhook(port: number, webhook: WebhookRequest): Promise<HttpJsonResponse> {
  const response = await fetch(`http://127.0.0.1:${port}/webhooks/wechat/mock`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
    headers: {
      'content-type': 'application/json',
      [MOCK_SIGNATURE_HEADERS.timestamp]: webhook.timestamp,
      [MOCK_SIGNATURE_HEADERS.nonce]: webhook.nonce,
      [MOCK_SIGNATURE_HEADERS.signature]: webhook.signature,
    },
    body: webhook.rawBody,
  });
  const parsed = JSON.parse(await response.text()) as unknown;
  if (!isRecord(parsed)) throw new Error('Webhook response was not an object');
  return Object.freeze({ status: response.status, body: parsed });
}

async function ingressCounts(database: Queryable): Promise<
  Readonly<{
    callbackReceipts: string;
    inboundEvents: string;
    inboundMessages: string;
    conversationOutbox: string;
  }>
> {
  const result = await database.query<{
    callback_receipts: string;
    inbound_events: string;
    inbound_messages: string;
    conversation_outbox: string;
  }>(
    `SELECT
       (SELECT count(*)::text FROM channel_callback_receipts) AS callback_receipts,
       (SELECT count(*)::text FROM inbound_events) AS inbound_events,
       (SELECT count(*)::text FROM messages WHERE direction = 'inbound') AS inbound_messages,
       (SELECT count(*)::text FROM outbox_events WHERE queue_name = 'conversation')
         AS conversation_outbox`,
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('Ingress counts were unavailable');
  return Object.freeze({
    callbackReceipts: row.callback_receipts,
    inboundEvents: row.inbound_events,
    inboundMessages: row.inbound_messages,
    conversationOutbox: row.conversation_outbox,
  });
}

async function acknowledgementPathCounts(database: Queryable): Promise<
  Readonly<{
    callbackReceipts: string;
    inboundEvents: string;
    inboundMessages: string;
    conversationOutbox: string;
    pendingConversationOutbox: string;
  }>
> {
  const result = await database.query<{
    callback_receipts: string;
    inbound_events: string;
    inbound_messages: string;
    conversation_outbox: string;
    pending_conversation_outbox: string;
  }>(
    `SELECT
       (SELECT count(*)::text FROM channel_callback_receipts) AS callback_receipts,
       (SELECT count(*)::text FROM inbound_events) AS inbound_events,
       (SELECT count(*)::text FROM messages WHERE direction = 'inbound') AS inbound_messages,
       (SELECT count(*)::text
          FROM outbox_events
         WHERE queue_name = 'conversation') AS conversation_outbox,
       (SELECT count(*)::text
          FROM outbox_events
         WHERE queue_name = 'conversation' AND status = 'pending') AS pending_conversation_outbox`,
  );
  const row = result.rows[0];
  if (row === undefined) throw new Error('Acknowledgement path counts were unavailable');
  return Object.freeze({
    callbackReceipts: row.callback_receipts,
    inboundEvents: row.inbound_events,
    inboundMessages: row.inbound_messages,
    conversationOutbox: row.conversation_outbox,
    pendingConversationOutbox: row.pending_conversation_outbox,
  });
}

async function callbackSecurityEventSummary(
  database: Queryable,
): Promise<readonly Readonly<{ reasonCode: string; occurrences: string }>[]> {
  const result = await database.query<{ reason_code: string; occurrences: string }>(
    `SELECT reason_code, sum(occurrence_count)::text AS occurrences
     FROM channel_webhook_security_events
     GROUP BY reason_code
     ORDER BY reason_code`,
  );
  return Object.freeze(
    result.rows.map((row) =>
      Object.freeze({ reasonCode: row.reason_code, occurrences: row.occurrences }),
    ),
  );
}

async function conversationOutboxState(
  database: Queryable,
  inboundEventId: string,
): Promise<string | undefined> {
  const result = await database.query<{ status: string }>(
    `SELECT status
     FROM outbox_events
     WHERE queue_name = 'conversation'
       AND event_name = 'channel.message.received.v1'
       AND aggregate_id = $1`,
    [inboundEventId],
  );
  return result.rows[0]?.status;
}

async function outboundStatus(
  database: Queryable,
  inboundEventId: string,
): Promise<string | undefined> {
  const result = await database.query<{ status: string }>(
    `SELECT status
     FROM outbound_messages
     WHERE household_id = $1
       AND source_inbound_event_id = $2`,
    [PERSISTENT_SYNTHETIC_PROFILE.householdId, inboundEventId],
  );
  return result.rows[0]?.status;
}

async function deliveryOutboxEventId(database: Queryable, inboundEventId: string): Promise<string> {
  const result = await database.query<{ id: string }>(
    `SELECT initial_delivery_outbox_event_id::text AS id
     FROM outbound_messages
     WHERE household_id = $1 AND source_inbound_event_id = $2`,
    [PERSISTENT_SYNTHETIC_PROFILE.householdId, inboundEventId],
  );
  const id = result.rows[0]?.id;
  if (id === undefined || result.rows.length !== 1) {
    throw new Error('Synthetic delivery outbox identifier was unavailable');
  }
  return id;
}

async function expectDurableExactlyOnce(
  database: Queryable,
  inboundEventId: string,
): Promise<void> {
  const result = await database.query<{
    outbound_messages: string;
    conversation_outbox: string;
    delivery_outbox: string;
    conversation_receipts: string;
    delivery_receipts: string;
    delivery_attempts: string;
  }>(
    `WITH target_outbound AS (
       SELECT id
       FROM outbound_messages
       WHERE household_id = $1 AND source_inbound_event_id = $2
     ), conversation_events AS (
       SELECT id, household_id
       FROM outbox_events
       WHERE household_id = $1 AND queue_name = 'conversation' AND aggregate_id = $2
     ), delivery_events AS (
       SELECT event.id, event.household_id
       FROM outbox_events AS event
       JOIN target_outbound AS outbound ON outbound.id = event.aggregate_id
       WHERE event.household_id = $1 AND event.queue_name = 'delivery'
     )
     SELECT
       (SELECT count(*)::text FROM target_outbound) AS outbound_messages,
       (SELECT count(*)::text FROM conversation_events) AS conversation_outbox,
       (SELECT count(*)::text FROM delivery_events) AS delivery_outbox,
       (SELECT count(*)::text
          FROM outbox_consumptions AS consumption
          JOIN conversation_events AS event
            ON event.household_id = consumption.household_id
           AND event.id = consumption.outbox_event_id
         WHERE consumption.consumer_name = $3) AS conversation_receipts,
       (SELECT count(*)::text
          FROM outbox_consumptions AS consumption
          JOIN delivery_events AS event
            ON event.household_id = consumption.household_id
           AND event.id = consumption.outbox_event_id
         WHERE consumption.consumer_name = $4) AS delivery_receipts,
       (SELECT count(*)::text
          FROM delivery_attempts AS attempt
          JOIN target_outbound AS outbound ON outbound.id = attempt.outbound_message_id
         WHERE attempt.household_id = $1) AS delivery_attempts`,
    [
      PERSISTENT_SYNTHETIC_PROFILE.householdId,
      inboundEventId,
      TRANSACTIONAL_CONVERSATION_CONSUMER,
      AUTHORIZED_DELIVERY_CONSUMER,
    ],
  );
  expect(result.rows).toEqual([
    {
      outbound_messages: '1',
      conversation_outbox: '1',
      delivery_outbox: '1',
      conversation_receipts: '1',
      delivery_receipts: '1',
      delivery_attempts: '1',
    },
  ]);
}

async function sinkState(harness: PersistentServiceHarness): Promise<SinkState> {
  const response = await fetch(`http://127.0.0.1:${harness.sinkPort}/state`, {
    redirect: 'error',
    signal: AbortSignal.timeout(2_000),
    headers: { authorization: `Bearer ${harness.sinkControlToken}` },
  });
  if (response.status !== 200) throw new Error('Synthetic sink state was unavailable');
  const parsed = JSON.parse(await response.text()) as unknown;
  if (
    !isRecord(parsed) ||
    (parsed['mode'] !== 'normal' && parsed['mode'] !== 'accept_hang') ||
    !isNonnegativeInteger(parsed['attempts']) ||
    !isNonnegativeInteger(parsed['businessDeliveries']) ||
    !isNonnegativeInteger(parsed['idempotencyKeys']) ||
    !isSha256DigestArray(parsed['bodyDigests']) ||
    parsed['bodyDigests'].length !== parsed['idempotencyKeys']
  ) {
    throw new Error('Synthetic sink state was invalid');
  }
  return Object.freeze({
    mode: parsed['mode'],
    attempts: parsed['attempts'],
    businessDeliveries: parsed['businessDeliveries'],
    idempotencyKeys: parsed['idempotencyKeys'],
    bodyDigests: Object.freeze([...parsed['bodyDigests']]),
  });
}

async function retainedQueueJobState(
  harness: PersistentServiceHarness,
  queueClass: 'conversation' | 'delivery',
  outboxEventId: string,
): Promise<string | undefined> {
  const queue = new Queue(`${harness.namespace}.${queueClass}`, {
    connection: redisConnectionFromUrl(harness.redisUrl),
    prefix: harness.keyPrefix,
  });
  try {
    await queue.waitUntilReady();
    return await (await queue.getJob(outboxEventId))?.getState();
  } finally {
    await queue.close();
  }
}

async function setSinkMode(
  harness: PersistentServiceHarness,
  mode: SinkState['mode'],
): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${harness.sinkPort}/control/mode`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(2_000),
    headers: {
      authorization: `Bearer ${harness.sinkControlToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ mode }),
  });
  if (response.status !== 200) throw new Error('Synthetic sink mode was not applied');
}

async function cleanupRedisQueues(
  redisUrl: string,
  namespace: string,
  keyPrefix: string,
): Promise<void> {
  assertSafeNamespace(namespace, keyPrefix);
  const connection = redisConnectionFromUrl(redisUrl);
  const results: Settlement[] = [];
  for (const queueName of QueueClassSchema.options) {
    const cleanup = new Queue(`${namespace}.${queueName}`, { connection, prefix: keyPrefix });
    try {
      await cleanup.waitUntilReady();
      await cleanup.obliterate({ force: true });
      results.push({ status: 'fulfilled', value: undefined });
    } catch (reason) {
      results.push({ status: 'rejected', reason });
    } finally {
      await cleanup.close().catch((reason: unknown) => {
        results.push({ status: 'rejected', reason });
      });
    }
  }
  const failures = results
    .filter(
      (result): result is Extract<Settlement, { status: 'rejected' }> =>
        result.status === 'rejected',
    )
    .map((result) => result.reason);
  if (failures.length > 0) throw new AggregateError(failures, 'Exact queue cleanup failed');
}

function assertDisclosureSafeChildLogs(
  children: readonly ManagedChild[],
  forbidden: ReadonlySet<string>,
): void {
  for (const child of children) {
    if (child.logOverflow) throw new Error('Persistent synthetic child log exceeded its bound');
    const output = `${child.stdout}\n${child.stderr}`;
    for (const value of forbidden) {
      if (value.length > 0 && output.includes(value)) {
        throw new Error(`Persistent synthetic ${child.label} log disclosed a forbidden value`);
      }
    }
  }
}

async function availableLoopbackPort(): Promise<number> {
  const server = createTcpServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    server.close();
    throw new Error('Loopback port allocation failed');
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error === undefined ? resolve() : reject(error)));
  });
  return address.port;
}

async function distinctLoopbackPort(excluded: ReadonlySet<number>): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const port = await availableLoopbackPort();
    if (!excluded.has(port)) return port;
  }
  throw new Error('Distinct loopback port allocation failed');
}

function databaseUrlForSchema(connectionString: string, schema: string): string {
  assertSafeSchema(schema);
  const url = new URL(connectionString);
  const priorOptions = url.searchParams.get('options');
  const searchPathOption = `-csearch_path=${schema}`;
  url.searchParams.set(
    'options',
    priorOptions === null ? searchPathOption : `${priorOptions} ${searchPathOption}`,
  );
  return url.toString();
}

function assertLiteralLoopbackUrl(value: string, protocols: readonly string[]): void {
  const parsed = new URL(value);
  if (
    !protocols.includes(parsed.protocol) ||
    parsed.hostname !== '127.0.0.1' ||
    parsed.port.length === 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0
  ) {
    throw new TypeError('Live dependency URL is not literal loopback');
  }
}

function assertSafeSchema(schema: string): void {
  if (!/^pa_service_[0-9a-f]{16}$/u.test(schema)) {
    throw new TypeError('Unsafe persistent service schema name');
  }
}

function quoteSchema(schema: string): string {
  assertSafeSchema(schema);
  return `"${schema}"`;
}

function assertSafeNamespace(namespace: string, keyPrefix: string): void {
  if (!/^p13_[0-9a-f]{16}$/u.test(namespace) || keyPrefix !== namespace) {
    throw new TypeError('Unsafe persistent service queue namespace');
  }
}

async function eventually<Value>(
  operation: () => Promise<Value | undefined>,
  failureMessage: string,
  timeoutMs = DELIVERY_TIMEOUT_MS,
): Promise<Value> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const result = await operation();
      if (result !== undefined) return result;
    } catch (error) {
      lastError = error;
    }
    await wait(50);
  }
  throw new Error(failureMessage, lastError === undefined ? undefined : { cause: lastError });
}

function promiseWithin<Value>(operation: Promise<Value>, timeoutMs: number): Promise<Value> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error('Persistent synthetic child exit timed out')),
      timeoutMs,
    );
    timer.unref();
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function wait(durationMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, durationMs));
}

function requiredString(value: Readonly<Record<string, unknown>>, key: string): string {
  const candidate = value[key];
  if (typeof candidate !== 'string') throw new Error('Expected response identifier is missing');
  return candidate;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isSha256DigestArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length <= 25 &&
    value.every((candidate) => typeof candidate === 'string' && /^[0-9a-f]{64}$/u.test(candidate))
  );
}

function nearestRank(samples: readonly number[], percentile: number): number {
  if (
    samples.length === 0 ||
    !samples.every((sample) => Number.isFinite(sample) && sample >= 0) ||
    !Number.isFinite(percentile) ||
    percentile <= 0 ||
    percentile > 1
  ) {
    throw new TypeError('Latency percentile input is invalid');
  }
  const sorted = [...samples].sort((left, right) => left - right);
  const index = Math.ceil(percentile * sorted.length) - 1;
  const result = sorted[index];
  if (result === undefined) throw new TypeError('Latency percentile could not be calculated');
  return result;
}

async function settle(operation: () => unknown): Promise<Settlement> {
  try {
    return { status: 'fulfilled', value: await operation() };
  } catch (reason) {
    return { status: 'rejected', reason };
  }
}

function errorFromUnknown(error: unknown, fallback: string): Error {
  return error instanceof Error ? error : new Error(fallback);
}
