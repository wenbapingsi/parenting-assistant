import process from 'node:process';
import { URL } from 'node:url';

import {
  OutboxRepository,
  PgOutboxMaintenanceRepository,
  createPool,
  publishServiceOutbox,
} from '@parenting-assistant/db';
import {
  BullMqOutboxQueuePort,
  QueueRegistry,
  redisConnectionFromUrl,
} from '@parenting-assistant/queue';

const CONFIG_ENV = 'PA_RECOVERY_CHILD_CONFIG';
const HANDSHAKE = 'QUEUE_ACCEPTED';
const SCHEMA_PATTERN = /^pa_recovery_[0-9a-f]{16}$/u;
const NAMESPACE_PATTERN = /^recovery_[0-9a-f]{16}$/u;

let pool;
let registry;

try {
  const config = parseConfig(process.env[CONFIG_ENV]);
  pool = createPool(databaseUrlForSchema(config.databaseUrl, config.schema));
  registry = new QueueRegistry({
    connection: redisConnectionFromUrl(config.redisUrl),
    config: {
      namespace: config.namespace,
      keyPrefix: config.keyPrefix,
      policies: { conversation: queuePolicy(config.attempts) },
    },
  });
  const readiness = await registry.readiness();
  if (!readiness.ready) throw new Error('Queue dependency is not ready');
  const queue = new BullMqOutboxQueuePort(registry);
  await publishServiceOutbox({
    maintenance: new PgOutboxMaintenanceRepository(pool),
    outbox: new OutboxRepository(pool),
    queue: {
      async publish(queueName, job) {
        await queue.publish(queueName, job);
        await writeHandshake();
        // The parent deliberately SIGKILLs this process here. Keeping the
        // promise unsettled proves Redis acceptance happened before the
        // PostgreSQL publication acknowledgement was even attempted.
        return await new Promise(() => undefined);
      },
    },
    queueName: 'conversation',
    consumerName: config.consumerName,
    workerId: config.workerId,
    limit: 1,
    leaseMs: 1_000,
  });
  process.exitCode = 2;
} catch {
  // Never expose a connection URL, Redis exception, or event content through
  // the child-process diagnostic channel.
  process.stderr.write('RECOVERY_FIXTURE_FAILED\n');
  await Promise.allSettled([
    registry?.close() ?? Promise.resolve(),
    pool?.end() ?? Promise.resolve(),
  ]);
  process.exitCode = 1;
}

function parseConfig(raw) {
  let candidate;
  try {
    candidate = JSON.parse(raw ?? '');
  } catch {
    throw new TypeError('Invalid recovery child configuration');
  }
  if (
    candidate === null ||
    typeof candidate !== 'object' ||
    typeof candidate.databaseUrl !== 'string' ||
    typeof candidate.redisUrl !== 'string' ||
    typeof candidate.schema !== 'string' ||
    !SCHEMA_PATTERN.test(candidate.schema) ||
    typeof candidate.namespace !== 'string' ||
    !NAMESPACE_PATTERN.test(candidate.namespace) ||
    candidate.keyPrefix !== candidate.namespace ||
    typeof candidate.consumerName !== 'string' ||
    !/^recovery\.[a-z0-9.-]{1,64}$/u.test(candidate.consumerName) ||
    typeof candidate.workerId !== 'string' ||
    !/^recovery-[a-z0-9-]{1,80}$/u.test(candidate.workerId) ||
    !Number.isSafeInteger(candidate.attempts) ||
    candidate.attempts < 1 ||
    candidate.attempts > 25
  ) {
    throw new TypeError('Invalid recovery child configuration');
  }
  return candidate;
}

function databaseUrlForSchema(connectionString, schema) {
  if (!SCHEMA_PATTERN.test(schema)) throw new TypeError('Unsafe recovery schema');
  const url = new URL(connectionString);
  const priorOptions = url.searchParams.get('options');
  const searchPathOption = `-csearch_path=${schema}`;
  url.searchParams.set(
    'options',
    priorOptions === null ? searchPathOption : `${priorOptions} ${searchPathOption}`,
  );
  return url.toString();
}

function queuePolicy(attempts) {
  return {
    concurrency: 1,
    attempts,
    timeoutMs: 10_000,
    backoffDelayMs: 100,
    lockDurationMs: 15_000,
    maxStalledCount: 1,
    completedRetentionSeconds: 300,
    completedRetentionCount: 100,
    failedRetentionSeconds: 3_600,
    failedRetentionCount: 100,
  };
}

async function writeHandshake() {
  await new Promise((resolve, reject) => {
    process.stdout.write(`${HANDSHAKE}\n`, (error) => {
      if (error === null || error === undefined) resolve();
      else reject(error);
    });
  });
}
