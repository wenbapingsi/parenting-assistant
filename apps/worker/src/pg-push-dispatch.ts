import type { Queryable } from '@parenting-assistant/db';
import {
  parsePushChannel,
  parsePushInstallation,
} from '@parenting-assistant/db/push-subscriptions';
import type { PushSendResult } from './mock-push.js';
import type {
  PrivatePushAttemptStore,
  PrivatePushRoute,
  PushAttempt,
} from './private-push-delivery.js';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('PUSH_ROUTE_INVALID');
  return value as Record<string, unknown>;
}

/** Each function runs in a separate auto-commit transaction on the verified private writer pool. */
export class PgPushAttemptStore implements PrivatePushAttemptStore {
  constructor(
    private readonly pool: Queryable,
    private readonly householdId: string,
  ) {}

  async #query(statement: string, a: PushAttempt, outcome?: PushSendResult): Promise<unknown> {
    const { jobId, attempt, leaseToken, operationId, sourceVersion, targetId } = a;
    const args: unknown[] = [jobId, attempt, leaseToken, operationId, sourceVersion, targetId];
    if (outcome !== undefined) args.push(outcome);
    const { rows } = await this.pool.query<{ value: unknown }>(statement, args);
    if (rows.length !== 1 || rows[0]?.value === undefined)
      throw new Error('PUSH_ATTEMPT_RESULT_INVALID');
    return rows[0].value;
  }

  async begin(attempt: PushAttempt): Promise<PrivatePushRoute | null> {
    const route = await this.#query('SELECT pa_push_begin($1,$2,$3,$4,$5,$6) AS value', attempt);
    if (route === null) return null;
    const { installation: subject, channel, generation, ciphertext } = record(route);
    if (
      generation !== attempt.targetId ||
      typeof ciphertext !== 'string' ||
      ciphertext.length > 8192 ||
      !/^(?:[a-f0-9]{2})+$/u.test(ciphertext)
    )
      throw new Error('PUSH_ROUTE_INVALID');
    const installation = parsePushInstallation(subject);
    const { environment, topic } = record(channel);
    if (installation.householdId !== this.householdId) throw new Error('PUSH_ROUTE_INVALID');
    return {
      installation,
      channel: parsePushChannel(environment, topic),
      generation,
      ciphertext: Buffer.from(ciphertext, 'hex'),
    };
  }

  async authorizeSend(attempt: PushAttempt): Promise<boolean> {
    const allowed = await this.#query(
      'SELECT pa_push_authorize_send($1,$2,$3,$4,$5,$6) AS value',
      attempt,
    );
    if (typeof allowed !== 'boolean') throw new Error('PUSH_ATTEMPT_RESULT_INVALID');
    return allowed;
  }

  async settle(attempt: PushAttempt, outcome: PushSendResult): Promise<void> {
    const statement = 'SELECT pa_push_settle($1,$2,$3,$4,$5,$6,$7) AS value';
    if ((await this.#query(statement, attempt, outcome)) !== true)
      throw new Error('PUSH_SETTLEMENT_UNAVAILABLE');
  }
}
