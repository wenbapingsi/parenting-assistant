# `@parenting-assistant/queue`

BullMQ adapters for the PostgreSQL transactional outbox. This package intentionally keeps Redis
non-authoritative:

- each job contains only `householdId` and `outboxEventId`;
- the PostgreSQL outbox ID is the stable BullMQ `jobId`;
- job classes use separate physical queues and independently bounded concurrency/retry settings;
- consumers must load the outbox/domain state from PostgreSQL and compose their handler with the
  database idempotent-consumption receipt;
- unknown exceptions are replaced with operator-safe machine summaries before BullMQ persists a
  failed reason or an event is emitted.

The attempt budget used for durable fencing comes from BullMQ's immutable
`job.opts.attempts`, not the policy of the worker deployment that happens to receive the job. A
policy change therefore affects newly published jobs without retroactively clamping retained jobs;
missing or out-of-range persisted retry metadata fails the job contract without persisting its
untrusted identifiers.

Retryable attempt failures emit `queue.job.failed`; permanent failures and exhausted attempt budgets
emit `queue.job.dead`. BullMQ retains the failed job under a bounded policy for diagnostics, while
events expose only a fixed error code and never exception text. PostgreSQL remains the authoritative
operator repair state. Every worker therefore requires a durable failure recorder and a
`consumerName` exactly matching the name embedded by its transactional receipt handler. A
schema-valid failure is not made unrecoverable until that recorder returns a durable `dead` state;
if recording fails, the adapter throws only the retryable fixed code `QUEUE_FAILURE_RECORD_FAILED`.
If the receipt committed concurrently, the recorder returns `consumed` and the BullMQ attempt
resolves as a duplicate instead of leaving terminal state behind.

The adapter also observes schema-valid BullMQ terminal failures emitted outside the processor
boundary (including exhausted stalls) and records `QUEUE_WORKER_STALLED`. This observer and every
timed-out handler are included in bounded shutdown tracking. There is one unavoidable residual: if
PostgreSQL is unavailable on the final BullMQ attempt or after BullMQ has already declared an
out-of-processor terminal failure, the adapter cannot manufacture another automatic attempt. The
fixed failure event must alert an operator, and production readiness must include monitoring plus
the stable-ID repair/requeue runbook; this implementation does not claim absolute persistence during
a simultaneous Redis-terminal/PostgreSQL outage.

Attempt timeouts abort the signal supplied to the handler and make the attempt retryable. A handler
must honor that signal and keep its receipt plus domain writes in one PostgreSQL transaction; a
JavaScript promise cannot forcibly roll back an external side effect after the timeout wins.
Timed-out handlers remain explicitly tracked even after their BullMQ processor attempt has returned.
Worker shutdown first pauses intake, propagates abort, closes BullMQ, and then waits for every tracked
handler under one bounded `shutdownTimeoutMs` deadline. A handler that does not settle makes close
fail with the fixed `QUEUE_CLOSE_FAILED` category rather than being silently abandoned.

`AbortSignal` propagation alone does not cancel an already-running PostgreSQL query. Production
composition must connect the signal to the PostgreSQL driver's query cancellation and configure a
server-side statement/transaction timeout. This package can wait for promise settlement, but does not
claim to forcibly terminate database work.

There is no implicit Redis URL and therefore no accidental localhost connection. Production code
must pass either explicit BullMQ connection options or the result of `redisConnectionFromUrl`.
Production Queue and Worker clients install an error listener immediately and discard the raw
BullMQ/ioredis error object so connection strings and topology cannot reach stderr through
EventEmitter's unhandled-error path. Readiness exposes only `QUEUE_NOT_READY`; an unexpectedly ended
worker run loop stays not-ready until that worker instance is replaced, while ordinary recoverable
connection error events are evaluated by the next readiness probe.

## Verification

`npm test --workspace @parenting-assistant/queue` always runs fake-client contract tests. Set
`PA_REDIS_TEST_URL` explicitly to additionally exercise publish deduplication and consumption against
a disposable, uniquely namespaced queue on a real Redis server. The live suite is skipped when the
variable is absent.

BullMQ can reject the same `jobId` only while the prior job record is retained. After configured
completed-job cleanup, a replay can enter the queue again; the PostgreSQL consumption receipt is the
durable deduplication boundary. The database package supplies a bounded
`published-but-unconsumed` reconciler that republishes the same outbox ID, skips an existing terminal
consumer state, and never replaces a real consumer failure with a generic missing-receipt marker.
Real PostgreSQL/Redis restart and data-loss tests are still required before this path can be treated
as production-proven.

Shutdown order is workers first, then the registry. Worker `close()` is idempotent, stops new intake,
waits for active and previously timed-out handler promises, and uses non-force BullMQ close; registry
`close()` then releases publisher clients and is idempotent.
