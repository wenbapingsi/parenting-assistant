import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { StandardTextInboundEvent } from '@parenting-assistant/contracts';
import { Client, type QueryResult, type QueryResultRow } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  FieldProtectionIntegrityError,
  MissingFieldProtectorError,
  PgTextWebhookIngress,
  TextWebhookIngressConflictError,
  TextWebhookIngressPersistenceError,
  canonicalizeChannelIdentityAddress,
  type FieldProtectionContext,
  type FieldProtector,
  type Queryable,
  type TransactionPort,
} from './index.js';

const NOW = new Date('2026-08-14T08:00:00.000Z');
const HOUSEHOLD_ID = '00000000-0000-7000-8000-000000000001';
const MEMBER_ID = '00000000-0000-7000-8000-000000000002';
const BINDING_ID = '00000000-0000-7000-8000-000000000003';
const GENERATED_IDS = [
  '00000000-0000-7000-8000-000000000011',
  '00000000-0000-7000-8000-000000000012',
  '00000000-0000-7000-8000-000000000013',
  '00000000-0000-7000-8000-000000000014',
  '00000000-0000-7000-8000-000000000015',
  '00000000-0000-7000-8000-000000000016',
  '00000000-0000-7000-8000-000000000017',
] as const;

describe('PostgreSQL authenticated text ingress', () => {
  it('fails closed without an approved field protector', () => {
    const db = new IngressQueryable(true);
    expect(
      () =>
        new PgTextWebhookIngress({
          transactionPort: new DirectTransactionPort(db),
        }),
    ).toThrow(MissingFieldProtectorError);
  });

  it('locks active authority and atomically writes an encrypted private message plus ID-only outbox', async () => {
    const db = new IngressQueryable(true);
    const protector = new TestFieldProtector();
    const ingress = createIngress(db, protector);
    const event = textEvent();

    await expect(ingress.acceptInbound(event)).resolves.toEqual({
      duplicate: false,
      inboundEventId: GENERATED_IDS[2],
    });

    const bindingReads = db.calls.filter((call) =>
      call.text.includes('FROM channel_identities AS identity'),
    );
    expect(bindingReads).toHaveLength(2);
    expect(bindingReads[0]?.text).not.toContain('JOIN household_memberships');
    expect(bindingReads[0]?.text).not.toContain('FOR UPDATE');
    expect(bindingReads[0]?.text).toContain('identity.status AS identity_status');
    expect(bindingReads[0]?.text).toContain('household.status AS household_status');
    expect(bindingReads[1]?.text).toContain("identity.status = 'active'");
    expect(bindingReads[1]?.text).toContain("membership.status = 'active'");
    expect(bindingReads[1]?.text).toContain('FOR UPDATE OF identity, membership, household');
    const locatorIndex = db.calls.indexOf(bindingReads[0]!);
    const scopeIndex = db.calls.findIndex((call) =>
      call.text.includes("set_config('app.household_id'"),
    );
    const authorityIndex = db.calls.indexOf(bindingReads[1]!);
    expect(locatorIndex).toBeGreaterThanOrEqual(0);
    expect(scopeIndex).toBeGreaterThan(locatorIndex);
    expect(authorityIndex).toBeGreaterThan(scopeIndex);
    expect(db.calls[scopeIndex]?.values).toEqual([HOUSEHOLD_ID]);
    expect(db.calls.some((call) => call.text.includes('pg_advisory_xact_lock'))).toBe(true);

    const messageWrite = requiredCall(db, 'INSERT INTO messages');
    expect(messageWrite.text).toContain('channel_identity_id');
    expect(messageWrite.values[4]).toBe(BINDING_ID);
    expect(messageWrite.values[5]).toBeInstanceOf(Uint8Array);
    expect(messageWrite.values[6]).toBeInstanceOf(Uint8Array);

    const inboundWrite = requiredCall(db, 'INSERT INTO inbound_events');
    expect(inboundWrite.values[4]).toBe(event.adapterId);
    expect(inboundWrite.values[5]).toBe(event.schemaVersion);

    const outboxWrite = requiredCall(db, 'INSERT INTO outbox_events');
    expect(outboxWrite.values[2]).toBe('conversation');
    expect(outboxWrite.values[3]).toBe('channel.message.received.v1');
    const outboxPayload = JSON.parse(String(outboxWrite.values[7])) as Record<string, unknown>;
    expect(outboxPayload).toEqual({
      inboundEventId: GENERATED_IDS[2],
      messageId: GENERATED_IDS[1],
    });
    expect(outboxWrite.values[6]).toBe(
      createHash('sha256').update(String(outboxWrite.values[7]), 'utf8').digest('hex'),
    );

    const allStringParameters = db.calls.flatMap((call) =>
      call.values.filter((value): value is string => typeof value === 'string'),
    );
    for (const secret of [
      event.accountId,
      event.externalEventId,
      event.externalUserId,
      event.text,
      event.normalizedText,
    ]) {
      expect(allStringParameters).not.toContain(secret);
      expect(JSON.stringify(db.calls)).not.toContain(secret);
    }
    expect(db.writeCalls()).toEqual([
      'conversations',
      'messages',
      'inbound_events',
      'outbox_events',
      'channel_callback_receipts',
    ]);
  });

  it('returns an exact retry without writes even when transport receive time changes', async () => {
    const db = new IngressQueryable(true);
    const ingress = createIngress(db, new TestFieldProtector());
    const first = await ingress.acceptInbound(textEvent());
    db.calls.length = 0;

    await expect(
      ingress.acceptInbound(
        textEvent({
          receivedAt: '2026-08-14T08:00:04.000Z' as StandardTextInboundEvent['receivedAt'],
        }),
      ),
    ).resolves.toEqual({ ...first, duplicate: true });
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0]?.text).toContain('FROM channel_callback_receipts');
    expect(db.writeCalls()).toEqual([]);
  });

  it('rejects reused callback IDs with changed payload or address and no writes', async () => {
    const db = new IngressQueryable(true);
    const ingress = createIngress(db, new TestFieldProtector());
    await ingress.acceptInbound(textEvent());
    db.calls.length = 0;

    await expect(
      ingress.acceptInbound(textEvent({ text: 'different', normalizedText: 'different' })),
    ).rejects.toEqual(new TextWebhookIngressConflictError());
    await expect(
      ingress.acceptInbound(textEvent({ externalUserId: 'different-external-user' })),
    ).rejects.toEqual(new TextWebhookIngressConflictError());
    expect(db.calls).toHaveLength(2);
    expect(db.calls.every((call) => call.text.includes('FROM channel_callback_receipts'))).toBe(
      true,
    );
    expect(db.writeCalls()).toEqual([]);
  });

  it('keeps an unbound identity outside every household and Agent table', async () => {
    const db = new IngressQueryable(false);
    const event = textEvent();
    const ingress = createIngress(db, new TestFieldProtector());

    await expect(ingress.acceptInbound(event)).resolves.toEqual({
      duplicate: false,
      inboundEventId: GENERATED_IDS[1],
    });

    expect(db.writeCalls()).toEqual(['onboarding_outbound_messages', 'channel_callback_receipts']);
    const onboardingWrite = requiredCall(db, 'INSERT INTO onboarding_outbound_messages');
    expect(onboardingWrite.text).not.toMatch(/household_id|member_id|body|payload/);
    expect(onboardingWrite.values[5]).toBe('identity-binding-onboarding');
    expect(onboardingWrite.values[6]).toBe(1);
    expect(onboardingWrite.values[8]).toBe(event.adapterId);
    expect(onboardingWrite.values[9]).toBe(event.schemaVersion);
    expect(onboardingWrite.values[3]).toBeInstanceOf(Uint8Array);
    expect(onboardingWrite.values[4]).toBeInstanceOf(Uint8Array);
    expect(JSON.stringify(db.calls)).not.toContain(event.accountId);
    expect(JSON.stringify(db.calls)).not.toContain(event.externalUserId);
    expect(JSON.stringify(db.calls)).not.toContain(event.text);
  });

  it('fails closed when binding authority changes after the global locator', async () => {
    const db = new IngressQueryable(true, false, false);
    const ingress = createIngress(db, new TestFieldProtector());

    await expect(ingress.acceptInbound(textEvent())).rejects.toEqual(
      new TextWebhookIngressPersistenceError(),
    );

    expect(db.calls.some((call) => call.text.includes("set_config('app.household_id'"))).toBe(true);
    expect(db.writeCalls()).toEqual([]);
    expect(db.calls.some((call) => call.text.includes('onboarding_outbound_messages'))).toBe(false);
  });

  it('never converts a revoked or deleting household binding into onboarding work', async () => {
    const db = new IngressQueryable(true, false, true, false);
    const ingress = createIngress(db, new TestFieldProtector());

    await expect(ingress.acceptInbound(textEvent())).rejects.toEqual(
      new TextWebhookIngressPersistenceError(),
    );
    expect(db.calls.some((call) => call.text.includes("set_config('app.household_id'"))).toBe(
      false,
    );
    expect(db.writeCalls()).toEqual([]);
    expect(db.calls.some((call) => call.text.includes('onboarding_outbound_messages'))).toBe(false);
  });

  it('re-reads the winning receipt after a concurrent callback unique race', async () => {
    const db = new IngressQueryable(true, true);
    const ingress = createIngress(db, new TestFieldProtector());

    await expect(ingress.acceptInbound(textEvent())).resolves.toEqual({
      duplicate: true,
      inboundEventId: GENERATED_IDS[2],
    });
    expect(db.calls.at(-1)?.text).toContain('FROM channel_callback_receipts');
    expect(
      db.calls.filter((call) => call.text.includes('INSERT INTO channel_callback_receipts')),
    ).toHaveLength(1);
  });
});

const liveDatabaseUrl = process.env['PA_DB_MIGRATION_TEST_URL'];

describe.skipIf(liveDatabaseUrl === undefined)('persistent channel ingress on PostgreSQL', () => {
  it('runs bound dedupe/conflict, unbound isolation, and cross-member FK enforcement', async () => {
    if (liveDatabaseUrl === undefined) {
      throw new Error('PA_DB_MIGRATION_TEST_URL unexpectedly disappeared');
    }
    const client = new Client({ connectionString: liveDatabaseUrl });
    const schema = `pa_channel_ingress_${randomBytes(8).toString('hex')}`;
    const quotedSchema = `"${schema}"`;
    const protector = new TestFieldProtector();
    await client.connect();
    try {
      await client.query(`CREATE SCHEMA ${quotedSchema}`);
      await client.query(`SET search_path TO ${quotedSchema}`);
      for (const filename of [
        '0001_trusted_text_foundation.up.sql',
        '0002_transactional_outbox.up.sql',
        '0003_household_governance.up.sql',
        '0004_channel_ingress.up.sql',
        '0005_outbox_delivery_reconciliation.up.sql',
        '0006_outbox_consumer_failures.up.sql',
        '0007_durable_outbound_delivery.up.sql',
      ]) {
        await client.query(
          await readFile(new URL(`../migrations/${filename}`, import.meta.url), 'utf8'),
        );
      }
      await seedBoundIdentity(client, protector);

      let idSequence = 0;
      const ingress = new PgTextWebhookIngress({
        transactionPort: new ClientTransactionPort(client),
        fieldProtector: protector,
        now: () => new Date(NOW),
        idGenerator: () => GENERATED_IDS[idSequence++] ?? failIdSequence(),
      });
      const first = await ingress.acceptInbound(textEvent());
      await expect(
        ingress.acceptInbound(
          textEvent({
            receivedAt: '2026-08-14T08:00:03.000Z' as StandardTextInboundEvent['receivedAt'],
          }),
        ),
      ).resolves.toEqual({ ...first, duplicate: true });
      await expect(
        ingress.acceptInbound(textEvent({ text: 'changed', normalizedText: 'changed' })),
      ).rejects.toBeInstanceOf(TextWebhookIngressConflictError);

      const unboundEvent = textEvent({
        externalEventId: 'external-event-unbound',
        externalUserId: 'external-user-unbound',
      });
      await expect(ingress.acceptInbound(unboundEvent)).resolves.toMatchObject({
        duplicate: false,
      });

      await expect(tableCount(client, 'households')).resolves.toBe(1);
      await expect(tableCount(client, 'messages')).resolves.toBe(1);
      await expect(tableCount(client, 'inbound_events')).resolves.toBe(1);
      await expect(tableCount(client, 'outbox_events')).resolves.toBe(1);
      await expect(tableCount(client, 'onboarding_outbound_messages')).resolves.toBe(1);
      await expect(tableCount(client, 'channel_callback_receipts')).resolves.toBe(2);

      const conversation = await client.query<{ id: string }>('SELECT id FROM conversations');
      const otherMemberId = '00000000-0000-7000-8000-000000000099';
      await client.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [
        otherMemberId,
        NOW,
      ]);
      await client.query(
        `INSERT INTO household_memberships
          (id, household_id, user_id, roles, status, relationship, version, created_at, updated_at)
         VALUES ($1, $2, $1, ARRAY['caregiver'], 'active', 'other_caregiver', 1, $3, $3)`,
        [otherMemberId, HOUSEHOLD_ID, NOW],
      );
      const crossMemberError = await captureDatabaseError(
        client.query(
          `INSERT INTO messages
            (id, household_id, conversation_id, member_id, direction, kind,
             visibility, created_at)
           VALUES ('00000000-0000-7000-8000-000000000098', $1, $2, $3,
                   'inbound', 'text', 'member_private', $4)`,
          [HOUSEHOLD_ID, conversation.rows[0]?.id, otherMemberId, NOW],
        ),
      );
      expect(crossMemberError).toMatchObject({
        code: '23503',
        constraint: 'message_conversation_member_fk',
      });
    } finally {
      await client.query('ROLLBACK');
      await client.query('SET search_path TO public');
      await client.query(`DROP SCHEMA IF EXISTS ${quotedSchema} CASCADE`);
      await client.end();
    }
  });
});

class TestFieldProtector implements FieldProtector {
  readonly #protected = new Map<string, string>();

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    const token = createHash('sha256')
      .update(JSON.stringify([context, plaintext, this.#protected.size]), 'utf8')
      .digest('hex');
    this.#protected.set(JSON.stringify([token, context]), plaintext);
    return new TextEncoder().encode(token);
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const token = new TextDecoder('utf8', { fatal: true }).decode(ciphertext);
    const value = this.#protected.get(JSON.stringify([token, context]));
    if (value === undefined) throw new FieldProtectionIntegrityError();
    return value;
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    return createHmac('sha256', `test-only-secret:${purpose}`).update(plaintext).digest('hex');
  }
}

class IngressQueryable implements Queryable {
  readonly calls: Array<{ readonly text: string; readonly values: readonly unknown[] }> = [];
  readonly #bound: boolean;
  readonly #authorityAvailable: boolean;
  readonly #locatorActive: boolean;
  #failReceiptOnce: boolean;
  #receipt: Record<string, unknown> | undefined;
  #conversationId: string | undefined;

  constructor(
    bound: boolean,
    failReceiptOnce = false,
    authorityAvailable = true,
    locatorActive = true,
  ) {
    this.#bound = bound;
    this.#failReceiptOnce = failReceiptOnce;
    this.#authorityAvailable = authorityAvailable;
    this.#locatorActive = locatorActive;
  }

  async query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<QueryResult<Row>> {
    this.calls.push({ text, values });
    if (text.includes('FROM channel_callback_receipts')) {
      return queryResult(this.#receipt === undefined ? [] : [this.#receipt], this.#receipt ? 1 : 0);
    }
    if (text.includes('FROM channel_identities AS identity')) {
      const authoritative = text.includes('JOIN household_memberships AS membership');
      const available = this.#bound && (!authoritative || this.#authorityAvailable);
      return queryResult(
        available
          ? [
              {
                id: BINDING_ID,
                household_id: HOUSEHOLD_ID,
                user_id: MEMBER_ID,
                identity_status: this.#locatorActive ? 'active' : 'revoked',
                household_status: this.#locatorActive ? 'active' : 'deleting',
              },
            ]
          : [],
        available ? 1 : 0,
      );
    }
    if (text.includes('FROM conversations AS conversation')) {
      return queryResult(
        this.#conversationId === undefined ? [] : [{ id: this.#conversationId }],
        this.#conversationId === undefined ? 0 : 1,
      );
    }
    if (text.includes('INSERT INTO conversations')) {
      this.#conversationId = String(values[0]);
    }
    if (text.includes('INSERT INTO channel_callback_receipts')) {
      const bound = text.includes("'bound'");
      this.#receipt = {
        id: values[0],
        disposition: bound ? 'bound' : 'unbound',
        external_user_fingerprint: values[4],
        address_fingerprint: values[5],
        payload_fingerprint: values[6],
        inbound_event_id: bound ? values[11] : null,
        onboarding_outbound_message_id: bound ? null : values[7],
      };
      if (this.#failReceiptOnce) {
        this.#failReceiptOnce = false;
        throw Object.assign(new Error('simulated callback race'), {
          code: '23505',
          constraint: 'channel_callback_receipts_dedupe_unique',
        });
      }
    }
    return queryResult([], 1);
  }

  writeCalls(): string[] {
    return this.calls.flatMap((call) => {
      const match = /INSERT INTO ([a-z_]+)/.exec(call.text);
      return match?.[1] === undefined ? [] : [match[1]];
    });
  }
}

class DirectTransactionPort implements TransactionPort {
  constructor(private readonly client: Queryable) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    return operation(this.client);
  }
}

class ClientTransactionPort implements TransactionPort {
  constructor(private readonly client: Client) {}

  async withTransaction<Result>(
    operation: (client: Queryable) => Promise<Result>,
  ): Promise<Result> {
    await this.client.query('BEGIN');
    try {
      const result = await operation(this.client);
      await this.client.query('COMMIT');
      return result;
    } catch (error) {
      await this.client.query('ROLLBACK');
      throw error;
    }
  }
}

function createIngress(db: Queryable, protector: FieldProtector): PgTextWebhookIngress {
  let idSequence = 0;
  return new PgTextWebhookIngress({
    transactionPort: new DirectTransactionPort(db),
    fieldProtector: protector,
    now: () => new Date(NOW),
    idGenerator: () => GENERATED_IDS[idSequence++] ?? failIdSequence(),
  });
}

function textEvent(overrides: Partial<StandardTextInboundEvent> = {}): StandardTextInboundEvent {
  return {
    schemaVersion: '1',
    channel: 'mock_wechat',
    adapterId: 'mock_wechat',
    accountId: 'sensitive-account',
    externalEventId: 'external-event-1',
    externalUserId: 'sensitive-external-user',
    receivedAt: '2026-08-14T08:00:01.000Z' as StandardTextInboundEvent['receivedAt'],
    occurredAt: '2026-08-14T07:59:59.000Z' as StandardTextInboundEvent['occurredAt'],
    authenticatedMetadata: { signatureAlgorithm: 'hmac-sha256' },
    kind: 'text',
    text: '宝宝今天精神很好',
    normalizedText: '宝宝今天精神很好',
    ...overrides,
  };
}

function requiredCall(
  db: IngressQueryable,
  fragment: string,
): { readonly text: string; readonly values: readonly unknown[] } {
  const call = db.calls.find((candidate) => candidate.text.includes(fragment));
  if (call === undefined) throw new Error(`Expected SQL call containing ${fragment}`);
  return call;
}

function queryResult<Row extends QueryResultRow>(
  rows: readonly Record<string, unknown>[],
  rowCount: number,
): QueryResult<Row> {
  return {
    command: '',
    rowCount,
    oid: 0,
    fields: [],
    rows: rows.map((row) => ({ ...row }) as Row),
  };
}

async function seedBoundIdentity(client: Client, protector: FieldProtector): Promise<void> {
  await client.query('INSERT INTO households (id, created_at, updated_at) VALUES ($1, $2, $2)', [
    HOUSEHOLD_ID,
    NOW,
  ]);
  await client.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [MEMBER_ID, NOW]);
  await client.query(
    `INSERT INTO household_memberships
      (id, household_id, user_id, roles, status, relationship, version, created_at, updated_at)
     VALUES ($1, $2, $1, ARRAY['family_steward'], 'active', 'father', 1, $3, $3)`,
    [MEMBER_ID, HOUSEHOLD_ID, NOW],
  );
  const address = {
    channel: 'mock_wechat',
    accountId: 'sensitive-account',
    externalUserId: 'sensitive-external-user',
  };
  const fingerprint = await protector.keyedFingerprint(
    canonicalizeChannelIdentityAddress(address),
    CHANNEL_IDENTITY_ADDRESS_FINGERPRINT_PURPOSE,
  );
  const account = await protector.protectString(address.accountId, {
    purpose: 'channel-identity-account-id:v1',
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
  });
  const externalUser = await protector.protectString(address.externalUserId, {
    purpose: 'channel-identity-external-user-id:v1',
    recordId: BINDING_ID,
    householdId: HOUSEHOLD_ID,
  });
  await client.query(
    `INSERT INTO channel_identities
      (id, household_id, user_id, channel, account_id_ciphertext,
       external_user_id_ciphertext, address_fingerprint, status, version, bound_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', 1, $8)`,
    [
      BINDING_ID,
      HOUSEHOLD_ID,
      MEMBER_ID,
      address.channel,
      Buffer.from(account),
      Buffer.from(externalUser),
      fingerprint,
      NOW,
    ],
  );
}

async function tableCount(client: Client, table: string): Promise<number> {
  if (!/^[a-z_]+$/.test(table)) throw new TypeError('Unsafe table name');
  const result = await client.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM ${table}`,
  );
  return Number(result.rows[0]?.count ?? '0');
}

async function captureDatabaseError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    throw new Error('Expected PostgreSQL to reject the query');
  } catch (error) {
    return error;
  }
}

function failIdSequence(): never {
  throw new Error('Test UUID sequence exhausted');
}
