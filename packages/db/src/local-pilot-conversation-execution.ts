import { LOCK_WEB_SESSION_FOR_COMMIT } from './local-pilot-web-session-lock.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';

import { finishLockedPrincipalTransaction, type PrincipalTransactionScope } from './index.js';
import {
  assertLocalPilotRuntimeContract,
  LocalPilotPrincipalTransactionPort,
  type LocalPilotDatabaseCoordinates,
} from './local-pilot-database.js';
import {
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
} from './local-pilot-turns.js';

export type LocalPilotConversationExecutionInput = Readonly<{
  principal: PrincipalTransactionScope;
  conversationId: string;
  requestId?: string;
  webSessionDigest?: string;
}>;

export class LocalPilotConversationBusyError extends Error {
  constructor() {
    super('Conversation operation already running');
  }
}
export class LocalPilotConversationCapacityError extends Error {
  constructor() {
    super('Conversation execution unavailable');
  }
}

type Lease = {
  input: LocalPilotConversationExecutionInput;
  transactions: LocalPilotPrincipalTransactionPort;
  signal: AbortSignal;
  active: boolean;
};
export const CONVERSATION_EXECUTION_CAPACITY = 4;

function lockKey(
  input: LocalPilotConversationExecutionInput,
  kind: 'request' | 'conversation',
  id: string,
) {
  const { householdId, memberId } = input.principal;
  return createHash('sha256')
    .update(JSON.stringify(['private-chat-v1', householdId, memberId, kind, id]))
    .digest()
    .readBigInt64BE()
    .toString();
}

/** Each lease owns a one-shot DB session. Reads during generation use the ordinary runtime pool. */
export class PgConversationExecutions {
  readonly #context = new AsyncLocalStorage<Lease>();
  readonly #shutdown = new AbortController();
  #pool: Pool | undefined;
  #count = 0;

  constructor(
    private readonly createPool: () => Pool,
    private readonly coordinates: LocalPilotDatabaseCoordinates,
  ) {}

  finalTransactions(
    principal: PrincipalTransactionScope,
    conversationId: string,
    requestId?: string,
  ) {
    const lease = this.#context.getStore();
    if (!lease) return undefined;
    lease.signal.throwIfAborted();
    const held = lease.input;
    if (
      !lease.active ||
      held.principal.householdId !== principal.householdId ||
      held.principal.memberId !== principal.memberId ||
      held.conversationId !== conversationId ||
      held.requestId !== requestId
    )
      throw new LocalPilotTurnPersistenceError();
    return lease.transactions;
  }

  async close(): Promise<void> {
    this.#shutdown.abort(new LocalPilotConversationCapacityError());
    await this.#pool?.end();
  }

  async run<T>(
    input: LocalPilotConversationExecutionInput,
    operation: (signal: AbortSignal) => Promise<T>,
    external?: AbortSignal,
  ): Promise<T> {
    if (this.#shutdown.signal.aborted || this.#count >= CONVERSATION_EXECUTION_CAPACITY)
      throw new LocalPilotConversationCapacityError();
    external?.throwIfAborted();
    const pool = (this.#pool ??= this.createPool());
    this.#count++;
    try {
      const client = await pool.connect().catch(() => {
        throw new LocalPilotConversationCapacityError();
      });
      const lost = new AbortController();
      const signal = AbortSignal.any([
        this.#shutdown.signal,
        lost.signal,
        AbortSignal.timeout(60_000),
        ...(external ? [external] : []),
      ]);
      let transferred = false;
      let finalWork: Promise<unknown> | undefined;
      let lease: Lease | undefined;
      const onLost = () => {
        if (!transferred) lost.abort(new LocalPilotConversationCapacityError());
      };
      client.on('error', onLost);
      client.once('end', onLost);
      let onAbort: (() => void) | undefined;
      try {
        signal.throwIfAborted();
        await assertLocalPilotRuntimeContract(client, this.coordinates);
        const keys = input.requestId ? [lockKey(input, 'request', input.requestId)] : [];
        keys.push(lockKey(input, 'conversation', input.conversationId));
        for (const key of keys) {
          signal.throwIfAborted();
          const lock = await client.query<{ held: boolean }>(
            'SELECT pg_catalog.pg_try_advisory_lock($1::bigint) AS held',
            [key],
          );
          if (lock.rows[0]?.held !== true) throw new LocalPilotConversationBusyError();
        }
        signal.throwIfAborted();
        const transactions = new LocalPilotPrincipalTransactionPort(
          {
            connectionDisposition: 'destroy',
            withPrincipalTransaction(scope, write, options = {}) {
              signal.throwIfAborted();
              if (transferred || !lease?.active) throw new LocalPilotTurnPersistenceError();
              transferred = true;
              const txSignal = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
              const done = finishLockedPrincipalTransaction(
                pool,
                client,
                scope,
                async (tx) => {
                  if (input.webSessionDigest !== undefined)
                    await tx.query(LOCK_WEB_SESSION_FOR_COMMIT);
                  const result = await write(tx);
                  if (input.webSessionDigest !== undefined) {
                    const session = await tx.query<{ valid: boolean }>(
                      `SELECT (p->>'householdId'=$2 AND p->>'memberId'=$3) AS valid
                   FROM pa_local_pilot_web_passkey('session', jsonb_build_object('session',$1::text)) AS p`,
                      [input.webSessionDigest, scope.householdId, scope.memberId],
                    );
                    if (session.rows[0]?.valid !== true) throw new LocalPilotTurnAuthorityError();
                  }
                  return result;
                },
                { signal: txSignal },
              );
              finalWork = done;
              return done;
            },
          },
          this.coordinates,
        );
        lease = { input, transactions, signal, active: true };
        const aborted = new Promise<never>((_, reject) => {
          onAbort = () =>
            reject(
              signal.reason instanceof Error
                ? signal.reason
                : new LocalPilotConversationCapacityError(),
            );
          signal.addEventListener('abort', onAbort, { once: true });
        });
        return await Promise.race([this.#context.run(lease, operation, signal), aborted]);
      } finally {
        if (lease) lease.active = false;
        if (onAbort) signal.removeEventListener('abort', onAbort);
        if (finalWork) await finalWork.catch(() => undefined);
        client.off('error', onLost);
        client.off('end', onLost);
        // The final transaction destroys its session after COMMIT/rollback. On replay,
        // cancellation or a busy lock, closing this session also drops any earlier lock.
        if (!transferred) client.release(true);
      }
    } finally {
      this.#count--;
    }
  }
}
