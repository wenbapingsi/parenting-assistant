import { describe, expect, it } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type {
  FieldProtectionContext,
  FieldProtector,
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  DatabaseTransactionCapabilityClosedError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LOCAL_PILOT_TURN_RECENT_LIMIT_MAX,
  LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
  NodeAes256GcmFieldProtector,
  NodeAes256GcmKeyringFieldProtector,
  PgLocalPilotTurnRepository,
  LOCAL_PILOT_TURN_REPLY_MAX_BYTES,
} from './index.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000011',
});
const SPOUSE = Object.freeze({
  householdId: PRINCIPAL.householdId,
  memberId: '00000000-0000-7000-8000-000000000012',
});
const OTHER_HOUSEHOLD_MEMBER = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000002',
  memberId: '00000000-0000-7000-8000-000000000013',
});
const TURN_ID = '00000000-0000-7000-8000-000000000101';
const TURN_ID_2 = '00000000-0000-7000-8000-000000000102';
const TURN_ID_3 = '00000000-0000-7000-8000-000000000103';
const REQUEST = '宝宝今天午睡了 90 分钟。';
const REPLY = '已在本地整理；今晚可以继续观察入睡时间。';

describe('PgLocalPilotTurnRepository', () => {
  it('locks active household then self member before fingerprinting, encryption, or turn SQL', async () => {
    const events: string[] = [];
    const harness = repositoryHarness(events);

    const stored = await harness.repository.store(storeInput());
    expect(stored).toMatchObject({
      requestId: TURN_ID,
      replayed: false,
      request: REQUEST,
      reply: REPLY,
    });
    expect(stored.turnId).not.toBe(TURN_ID);
    expect(stored.turnId.slice(0, 13)).toBe(TURN_ID.slice(0, 13));
    expect(stored.turnId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
    );

    expect(events).toEqual([
      'session-attestation',
      'lock-household',
      'lock-member',
      'reply-policy',
      'fingerprint',
      'fingerprint',
      'protect:request',
      'protect:reply',
      'insert-turn',
    ]);
    expect(harness.port.scopes).toEqual([PRINCIPAL]);
    expect(harness.database.commands[1]?.text).toContain('FOR SHARE OF household');
    expect(harness.database.commands[2]?.text).toContain('FOR SHARE OF member');
    expect(harness.database.commands[3]?.text).toContain('ON CONFLICT DO NOTHING');
    expect(harness.database.commands[3]?.text).not.toMatch(/outbox|provider|channel|audit/iu);
  });

  it('checks current principal authority without invoking reply policy, crypto, or turn SQL', async () => {
    const activeEvents: string[] = [];
    const active = repositoryHarness(activeEvents);

    await expect(active.repository.hasActiveAuthority(PRINCIPAL)).resolves.toBe(true);
    expect(activeEvents).toEqual(['session-attestation', 'lock-household', 'lock-member']);
    expect(active.replyPolicy.calls).toHaveLength(0);
    expect(active.protector.operationCount).toBe(0);
    expect(active.database.commands.some(({ text }) => text.includes('local_pilot_turns'))).toBe(
      false,
    );

    const inactiveEvents: string[] = [];
    const inactive = repositoryHarness(inactiveEvents);
    inactive.database.memberActive = false;
    await expect(inactive.repository.hasActiveAuthority(PRINCIPAL)).resolves.toBe(false);
    expect(inactiveEvents).toEqual(['session-attestation', 'lock-household', 'lock-member']);
    expect(inactive.replyPolicy.calls).toHaveLength(0);
    expect(inactive.protector.operationCount).toBe(0);
  });

  it('stores an externally resolved reply with the existing encrypted idempotent boundary', async () => {
    const events: string[] = [];
    const harness = repositoryHarness(events);

    const first = await harness.repository.storeResolved(storeResolvedInput());
    expect(first).toMatchObject({
      requestId: TURN_ID,
      request: REQUEST,
      reply: REPLY,
      replayed: false,
    });
    expect(events).toEqual([
      'session-attestation',
      'lock-household',
      'lock-member',
      'fingerprint',
      'fingerprint',
      'protect:request',
      'protect:reply',
      'insert-turn',
    ]);
    expect(harness.replyPolicy.calls).toHaveLength(0);
    expect(harness.protector.protected.map(({ plaintext }) => plaintext)).toEqual([
      JSON.stringify([1, TURN_ID, REQUEST]),
      REPLY,
    ]);

    const replay = await harness.repository.storeResolved({
      ...storeResolvedInput(),
      reply: 'a later provider result must not replace the committed reply',
    });
    expect(replay).toEqual({ ...first, replayed: true });
    expect(replay.reply).toBe(REPLY);
    expect(harness.replyPolicy.calls).toHaveLength(0);
    expect(harness.database.rows.size).toBe(1);
  });

  it('lists only the active principal recent decrypted turns newest first', async () => {
    const harness = repositoryHarness();
    await harness.repository.storeResolved(storeResolvedInput());
    await harness.repository.storeResolved({
      ...storeResolvedInput(),
      requestId: TURN_ID_2,
      request: 'second private request',
      reply: 'second private reply',
    });
    await harness.repository.storeResolved({
      ...storeResolvedInput(),
      requestId: TURN_ID_3,
      request: 'third private request',
      reply: 'third private reply',
    });
    await harness.repository.storeResolved({
      ...storeResolvedInput(),
      principal: SPOUSE,
      requestId: TURN_ID_3,
      request: 'spouse private request',
      reply: 'spouse private reply',
    });
    harness.protector.reveals.length = 0;

    const recent = await harness.repository.listRecent({ principal: PRINCIPAL, limit: 2 });
    expect(recent.map(({ requestId, request, reply }) => ({ requestId, request, reply }))).toEqual([
      {
        requestId: TURN_ID_3,
        request: 'third private request',
        reply: 'third private reply',
      },
      {
        requestId: TURN_ID_2,
        request: 'second private request',
        reply: 'second private reply',
      },
    ]);
    expect(Object.isFrozen(recent)).toBe(true);
    expect(recent.every((turn) => Object.isFrozen(turn))).toBe(true);
    expect(harness.protector.reveals).toHaveLength(4);
    expect(harness.replyPolicy.calls).toHaveLength(0);
    const listCommand = harness.database.commands.find(({ text }) =>
      text.includes('ORDER BY created_at DESC, id DESC'),
    );
    expect(listCommand?.values).toEqual([PRINCIPAL.householdId, PRINCIPAL.memberId, 2]);
  });

  it('stores only PAF2 ciphertext and binds each field to principal and turn AAD', async () => {
    const harness = repositoryHarness();
    const result = await harness.repository.store(storeInput());
    const storedRow = harness.database.rows.get(result.turnId);
    expect(storedRow).toBeDefined();
    if (storedRow === undefined) throw new Error('test turn was not stored');

    for (const ciphertext of [storedRow.request_ciphertext, storedRow.reply_ciphertext]) {
      expect(ciphertext.subarray(0, 4).toString('ascii')).toBe('PAF2');
      expect(ciphertext.includes(Buffer.from(REQUEST, 'utf8'))).toBe(false);
      expect(ciphertext.includes(Buffer.from(REPLY, 'utf8'))).toBe(false);
      expect(ciphertext.byteLength).toBeLessThanOrEqual(16 * 1024);
    }
    expect(harness.protector.contexts).toEqual([
      {
        purpose: 'local-pilot-turn-request:v1',
        householdId: PRINCIPAL.householdId,
        memberId: PRINCIPAL.memberId,
        recordId: result.turnId,
        fieldName: 'request',
      },
      {
        purpose: 'local-pilot-turn-reply:v1',
        householdId: PRINCIPAL.householdId,
        memberId: PRINCIPAL.memberId,
        recordId: result.turnId,
        fieldName: 'reply',
      },
    ]);
    expect(harness.protector.fingerprints[0]).toEqual({
      plaintext: JSON.stringify([1, PRINCIPAL.householdId, PRINCIPAL.memberId, TURN_ID]),
      purpose: 'local-pilot-turn-id:v1',
    });
    expect(harness.protector.fingerprints[1]).toEqual({
      plaintext: JSON.stringify([1, PRINCIPAL.householdId, PRINCIPAL.memberId, TURN_ID, REQUEST]),
      purpose: 'local-pilot-turn-request-fingerprint:v1',
    });
    expect(harness.protector.protected[0]?.plaintext).toBe(JSON.stringify([1, TURN_ID, REQUEST]));
  });

  it('returns the authoritative stored reply on exact replay and redacts request conflicts', async () => {
    const replies = [REPLY, 'a changed local policy result'];
    const harness = repositoryHarness([], async () => replies.shift() ?? REPLY);
    const first = await harness.repository.store(storeInput());
    const replay = await harness.repository.store(storeInput());
    expect(replay).toEqual({ ...first, replayed: true });
    expect(replay.reply).toBe(REPLY);
    expect(harness.replyPolicy.calls).toHaveLength(2);
    expect(harness.database.rows).toHaveLength(1);
    expect(
      harness.database.commands.filter(({ text }) => text.includes('FROM local_pilot_turns')),
    ).toHaveLength(1);

    const conflicting = { ...storeInput(), request: 'different private request' };
    const failure = await harness.repository.store(conflicting).catch((error: unknown) => error);
    expect(failure).toEqual(new LocalPilotTurnReplayConflictError());
    expect(JSON.stringify(failure)).not.toContain(conflicting.request);
    expect(harness.database.rows).toHaveLength(1);
  });

  it('returns exact own turns but hides spouse and missing IDs without revealing ciphertext', async () => {
    const harness = repositoryHarness();
    await harness.repository.store(storeInput());
    harness.protector.reveals.length = 0;

    await expect(
      harness.repository.findExact({ principal: PRINCIPAL, requestId: TURN_ID }),
    ).resolves.toMatchObject({ request: REQUEST, reply: REPLY, visibility: 'member_private' });
    expect(harness.protector.reveals).toHaveLength(2);

    harness.protector.reveals.length = 0;
    await expect(
      harness.repository.findExact({ principal: SPOUSE, requestId: TURN_ID }),
    ).resolves.toBeUndefined();
    await expect(
      harness.repository.findExact({
        principal: PRINCIPAL,
        requestId: '00000000-0000-7000-8000-000000000199',
      }),
    ).resolves.toBeUndefined();
    expect(harness.protector.reveals).toHaveLength(0);
  });

  it('derives distinct internal IDs for the same request ID across spouse and household principals', async () => {
    const harness = repositoryHarness();
    const own = await harness.repository.store(storeInput());
    harness.protector.reveals.length = 0;

    const spouse = await harness.repository.store({
      principal: SPOUSE,
      requestId: TURN_ID,
      request: 'spouse private request',
    });
    const otherHousehold = await harness.repository.store({
      principal: OTHER_HOUSEHOLD_MEMBER,
      requestId: TURN_ID,
      request: 'other household private request',
    });

    expect(new Set([own.turnId, spouse.turnId, otherHousehold.turnId]).size).toBe(3);
    expect(spouse.requestId).toBe(TURN_ID);
    expect(otherHousehold.requestId).toBe(TURN_ID);
    expect(harness.protector.reveals).toHaveLength(0);
    expect(harness.database.rows).toHaveLength(3);

    await expect(
      harness.repository.findExact({ principal: PRINCIPAL, requestId: TURN_ID }),
    ).resolves.toMatchObject({ turnId: own.turnId, request: REQUEST });
    await expect(
      harness.repository.findExact({ principal: SPOUSE, requestId: TURN_ID }),
    ).resolves.toMatchObject({ turnId: spouse.turnId, request: 'spouse private request' });
    await expect(
      harness.repository.findExact({
        principal: OTHER_HOUSEHOLD_MEMBER,
        requestId: TURN_ID,
      }),
    ).resolves.toMatchObject({
      turnId: otherHousehold.turnId,
      request: 'other household private request',
    });
  });

  it.each(['household', 'member'] as const)(
    'fails %s authority before any protector operation or turn lookup',
    async (inactive) => {
      const harness = repositoryHarness();
      if (inactive === 'household') harness.database.householdActive = false;
      else harness.database.memberActive = false;

      await expect(harness.repository.store(storeInput())).rejects.toEqual(
        new LocalPilotTurnAuthorityError(),
      );
      await expect(harness.repository.storeResolved(storeResolvedInput())).rejects.toEqual(
        new LocalPilotTurnAuthorityError(),
      );
      await expect(harness.repository.hasActiveAuthority(PRINCIPAL)).resolves.toBe(false);
      await expect(
        harness.repository.listRecent({ principal: PRINCIPAL, limit: 5 }),
      ).resolves.toEqual([]);
      await expect(
        harness.repository.findExact({ principal: PRINCIPAL, requestId: TURN_ID }),
      ).resolves.toBeUndefined();
      expect(harness.protector.operationCount).toBe(0);
      expect(harness.replyPolicy.calls).toHaveLength(0);
      expect(
        harness.database.commands.some(({ text }) => text.includes('FROM local_pilot_turns')),
      ).toBe(false);
      if (inactive === 'household') {
        expect(
          harness.database.commands.some(({ text }) => text.includes('FROM local_pilot_members')),
        ).toBe(false);
      }
    },
  );

  it('rejects malformed, oversized, non-UTF-8-scalar, and extra-field input before a transaction', async () => {
    const harness = repositoryHarness();
    const invalid: unknown[] = [
      { ...storeInput(), requestId: 'not-a-uuid' },
      { ...storeInput(), request: '' },
      { ...storeInput(), reply: 'caller reply is forbidden' },
      { ...storeInput(), request: '\0'.repeat(3_000) },
      { ...storeInput(), request: '\ud800' },
      { ...storeInput(), metadata: { provider: 'forbidden' } },
      { ...storeInput(), principal: { ...PRINCIPAL, claimedRole: 'wife' } },
    ];

    for (const input of invalid) {
      await expect(
        harness.repository.store(input as Parameters<PgLocalPilotTurnRepository['store']>[0]),
      ).rejects.toEqual(new LocalPilotTurnValidationError());
    }
    for (const input of [
      { ...storeResolvedInput(), reply: '' },
      {
        ...storeResolvedInput(),
        reply: 'x'.repeat(LOCAL_PILOT_TURN_REPLY_MAX_BYTES + 1),
      },
      { ...storeResolvedInput(), reply: '\ud800' },
      { ...storeResolvedInput(), provider: 'forbidden' },
    ]) {
      await expect(harness.repository.storeResolved(input as never)).rejects.toEqual(
        new LocalPilotTurnValidationError(),
      );
    }
    for (const limit of [0, 1.5, LOCAL_PILOT_TURN_RECENT_LIMIT_MAX + 1]) {
      await expect(harness.repository.listRecent({ principal: PRINCIPAL, limit })).rejects.toEqual(
        new LocalPilotTurnValidationError(),
      );
    }
    await expect(
      harness.repository.listRecent({
        principal: PRINCIPAL,
        limit: 1,
        includeSpouse: true,
      } as never),
    ).rejects.toEqual(new LocalPilotTurnValidationError());
    await expect(
      harness.repository.hasActiveAuthority({ ...PRINCIPAL, claimedRole: 'wife' } as never),
    ).rejects.toEqual(new LocalPilotTurnValidationError());
    await expect(
      harness.repository.findExact({
        principal: PRINCIPAL,
        requestId: TURN_ID,
        includeMetadata: true,
      } as never),
    ).rejects.toEqual(new LocalPilotTurnValidationError());
    expect(harness.port.scopes).toHaveLength(0);
    expect(harness.protector.operationCount).toBe(0);
  });

  it('requires a PAF2-producing protector and maps its detail to one fixed persistence error', async () => {
    const database = new InMemoryPilotDatabase();
    const port = new RecordingIsolatedPrincipalPort(database);
    const transactions = new LocalPilotPrincipalTransactionPort(port, COORDINATES);
    const paf1 = new NodeAes256GcmFieldProtector(Buffer.alloc(32, 3));
    const repository = new PgLocalPilotTurnRepository({
      transactionPort: transactions,
      fieldProtector: paf1,
      replyPolicy: fixedReplyPolicy().port,
    });

    await expect(repository.store(storeInput())).rejects.toEqual(
      new LocalPilotTurnPersistenceError(),
    );
    expect(database.rows).toHaveLength(0);
  });

  it('fails closed before turn SQL when the scoped turn-ID fingerprint is malformed', async () => {
    const database = new InMemoryPilotDatabase();
    const port = new RecordingIsolatedPrincipalPort(database);
    const transactions = new LocalPilotPrincipalTransactionPort(port, COORDINATES);
    const delegate = new RecordingProtector([]);
    const malformed: FieldProtector = {
      protectString: (plaintext, context) => delegate.protectString(plaintext, context),
      revealString: (ciphertext, context) => delegate.revealString(ciphertext, context),
      keyedFingerprint: (plaintext, purpose) =>
        purpose === 'local-pilot-turn-id:v1'
          ? Promise.resolve('malformed')
          : delegate.keyedFingerprint(plaintext, purpose),
    };
    const repository = new PgLocalPilotTurnRepository({
      transactionPort: transactions,
      fieldProtector: malformed,
      replyPolicy: fixedReplyPolicy().port,
    });

    await expect(repository.store(storeInput())).rejects.toEqual(
      new LocalPilotTurnPersistenceError(),
    );
    expect(delegate.contexts).toHaveLength(0);
    expect(database.rows).toHaveLength(0);
    expect(database.commands.some(({ text }) => text.includes('local_pilot_turns'))).toBe(false);
  });

  it('rejects undeclared constructor material instead of silently accepting it', () => {
    const harness = repositoryHarness();
    expect(
      () =>
        new PgLocalPilotTurnRepository({
          transactionPort: new LocalPilotPrincipalTransactionPort(harness.port, COORDINATES),
          fieldProtector: harness.protector,
          replyPolicy: harness.replyPolicy.port,
          provider: 'forbidden',
        } as never),
    ).toThrow(new LocalPilotTurnPersistenceError());
  });

  it('does not leave an escaped transaction query capability after commit', async () => {
    const harness = repositoryHarness();
    await harness.repository.store(storeInput());
    expect(harness.port.escaped).toBeDefined();
    await expect(harness.port.escaped?.query('SELECT private_body')).rejects.toEqual(
      new DatabaseTransactionCapabilityClosedError(),
    );
  });

  it.each([
    ['throw', async (): Promise<string> => Promise.reject(new Error('private policy detail'))],
    ['empty', async (): Promise<string> => ''],
    ['oversized', async (): Promise<string> => 'x'.repeat(LOCAL_PILOT_TURN_REPLY_MAX_BYTES + 1)],
    ['non-scalar', async (): Promise<string> => '\ud800'],
    ['non-string', async (): Promise<string> => 42 as never],
  ] as const)(
    'maps %s reply-policy failure to one fixed persistence error',
    async (_case, evaluate) => {
      const harness = repositoryHarness([], evaluate);
      const failure = await harness.repository.store(storeInput()).catch((error: unknown) => error);
      expect(failure).toEqual(new LocalPilotTurnPersistenceError());
      expect(JSON.stringify(failure)).not.toContain('private policy detail');
      expect(harness.protector.operationCount).toBe(0);
      expect(harness.database.rows).toHaveLength(0);
      expect(harness.database.commands.some(({ text }) => text.includes('local_pilot_turns'))).toBe(
        false,
      );
    },
  );

  it('propagates a host-owned abort during policy evaluation without entering crypto or turn SQL', async () => {
    const controller = new AbortController();
    const fixedReason = new Error('LOCAL_PILOT_REQUEST_ABORTED');
    const harness = repositoryHarness(
      [],
      ({ signal }) =>
        new Promise<string>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(fixedReason), { once: true });
          controller.abort(fixedReason);
        }),
    );

    await expect(harness.repository.store(storeInput(), controller.signal)).rejects.toBe(
      fixedReason,
    );
    expect(harness.replyPolicy.calls).toHaveLength(1);
    expect(harness.protector.operationCount).toBe(0);
    expect(harness.database.rows).toHaveLength(0);
  });

  it.each([1, 2, 3, 4] as const)(
    'checks cancellation after bounded crypto operation %s before starting the next stage',
    async (abortAfterOperation) => {
      const controller = new AbortController();
      const fixedReason = new Error('LOCAL_PILOT_REQUEST_ABORTED');
      const harness = repositoryHarness();
      const protector = new AbortAfterProtector(
        harness.protector,
        abortAfterOperation,
        controller,
        fixedReason,
      );
      const repository = new PgLocalPilotTurnRepository({
        transactionPort: harness.transactions,
        fieldProtector: protector,
        replyPolicy: harness.replyPolicy.port,
      });

      await expect(repository.store(storeInput(), controller.signal)).rejects.toBe(fixedReason);
      expect(protector.operationCount).toBe(abortAfterOperation);
      expect(harness.database.rows).toHaveLength(0);
      expect(
        harness.database.commands.some(({ text }) =>
          text.includes('INSERT INTO local_pilot_turns'),
        ),
      ).toBe(false);
    },
  );

  it('requires an exact marked reply policy and gives it only frozen request/signal input', async () => {
    const harness = repositoryHarness();
    await harness.repository.store(storeInput());
    expect(harness.replyPolicy.calls).toEqual([{ request: REQUEST }]);
    expect(Object.isFrozen(harness.replyPolicy.calls[0])).toBe(true);

    for (const replyPolicy of [
      { purpose: 'wrong', evaluate: async () => REPLY },
      { purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE, evaluate: async () => REPLY, provider: {} },
      Object.defineProperty({}, 'evaluate', { get: () => async () => REPLY }),
    ]) {
      expect(
        () =>
          new PgLocalPilotTurnRepository({
            transactionPort: new LocalPilotPrincipalTransactionPort(harness.port, COORDINATES),
            fieldProtector: harness.protector,
            replyPolicy: replyPolicy as never,
          }),
      ).toThrow(new LocalPilotTurnPersistenceError());
    }
  });
});

function storeInput() {
  return Object.freeze({
    principal: PRINCIPAL,
    requestId: TURN_ID,
    request: REQUEST,
  });
}

function storeResolvedInput() {
  return Object.freeze({
    ...storeInput(),
    reply: REPLY,
  });
}

function repositoryHarness(
  events: string[] = [],
  evaluate: (
    input: Readonly<{ request: string; signal?: AbortSignal }>,
  ) => Promise<string> = async () => REPLY,
) {
  const database = new InMemoryPilotDatabase(events);
  const port = new RecordingIsolatedPrincipalPort(database);
  const transactions = new LocalPilotPrincipalTransactionPort(port, COORDINATES);
  const protector = new RecordingProtector(events);
  const replyPolicy = fixedReplyPolicy(events, evaluate);
  const repository = new PgLocalPilotTurnRepository({
    transactionPort: transactions,
    fieldProtector: protector,
    replyPolicy: replyPolicy.port,
  });
  return { database, port, transactions, protector, replyPolicy, repository };
}

function fixedReplyPolicy(
  events: string[] = [],
  evaluate: (
    input: Readonly<{ request: string; signal?: AbortSignal }>,
  ) => Promise<string> = async () => REPLY,
) {
  const calls: Array<Readonly<{ request: string; signal?: AbortSignal }>> = [];
  return {
    calls,
    port: Object.freeze({
      purpose: LOCAL_PILOT_TURN_REPLY_POLICY_PURPOSE,
      evaluate: async (input: Readonly<{ request: string; signal?: AbortSignal }>) => {
        events.push('reply-policy');
        calls.push(input);
        return evaluate(input);
      },
    }),
  };
}

class RecordingProtector implements FieldProtector {
  readonly contexts: FieldProtectionContext[] = [];
  readonly protected: Array<{ plaintext: string; context: FieldProtectionContext }> = [];
  readonly fingerprints: Array<{ plaintext: string; purpose: string }> = [];
  readonly reveals: Array<{ ciphertext: Uint8Array; context: FieldProtectionContext }> = [];
  readonly #delegate = new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: 'pilot-key-1',
    fingerprintKeyId: 'pilot-key-1',
    keys: [{ keyId: 'pilot-key-1', masterKey: Buffer.alloc(32, 7) }],
  });

  constructor(private readonly events: string[]) {}

  get operationCount(): number {
    return this.contexts.length + this.fingerprints.length + this.reveals.length;
  }

  protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    this.events.push(`protect:${context.fieldName ?? 'unknown'}`);
    this.contexts.push(context);
    this.protected.push({ plaintext, context });
    return this.#delegate.protectString(plaintext, context);
  }

  revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    this.events.push(`reveal:${context.fieldName ?? 'unknown'}`);
    this.reveals.push({ ciphertext, context });
    return this.#delegate.revealString(ciphertext, context);
  }

  keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    this.events.push('fingerprint');
    this.fingerprints.push({ plaintext, purpose });
    return this.#delegate.keyedFingerprint(plaintext, purpose);
  }
}

class AbortAfterProtector implements FieldProtector {
  operationCount = 0;

  constructor(
    private readonly delegate: FieldProtector,
    private readonly abortAfterOperation: number,
    private readonly controller: AbortController,
    private readonly reason: Error,
  ) {}

  async protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array> {
    const result = await this.delegate.protectString(plaintext, context);
    this.#afterOperation();
    return result;
  }

  async revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string> {
    const result = await this.delegate.revealString(ciphertext, context);
    this.#afterOperation();
    return result;
  }

  async keyedFingerprint(plaintext: string, purpose: string): Promise<string> {
    const result = await this.delegate.keyedFingerprint(plaintext, purpose);
    this.#afterOperation();
    return result;
  }

  #afterOperation(): void {
    this.operationCount += 1;
    if (this.operationCount === this.abortAfterOperation) {
      this.controller.abort(this.reason);
    }
  }
}

type StoredRow = Readonly<{
  id: string;
  household_id: string;
  member_id: string;
  visibility: 'member_private';
  request_fingerprint: string;
  request_ciphertext: Buffer;
  reply_ciphertext: Buffer;
  created_at: Date;
}>;

class InMemoryPilotDatabase implements Queryable {
  readonly commands: Array<{ text: string; values?: readonly unknown[] }> = [];
  readonly rows = new Map<string, StoredRow>();
  householdActive = true;
  memberActive = true;

  constructor(private readonly events: string[] = []) {}

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    this.commands.push({ text, ...(values === undefined ? {} : { values }) });
    if (text.includes('current_user = session_user')) {
      this.events.push('session-attestation');
      return queryResult([{ contract_ok: true }]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_households')) {
      this.events.push('lock-household');
      return queryResult(
        this.householdActive ? [{ id: values?.[0] }] : [],
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_members')) {
      this.events.push('lock-member');
      return queryResult(
        this.memberActive ? [{ id: values?.[1] }] : [],
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('INSERT INTO local_pilot_turns')) {
      this.events.push('insert-turn');
      const id = String(values?.[0]);
      const householdId = String(values?.[1]);
      const memberId = String(values?.[2]);
      const fingerprint = String(values?.[3]);
      const conflict =
        this.rows.has(id) ||
        [...this.rows.values()].some(
          (row) =>
            row.household_id === householdId &&
            row.member_id === memberId &&
            row.request_fingerprint === fingerprint,
        );
      if (conflict) return queryResult([]);
      const row: StoredRow = Object.freeze({
        id,
        household_id: householdId,
        member_id: memberId,
        visibility: 'member_private',
        request_fingerprint: fingerprint,
        request_ciphertext: Buffer.from(values?.[4] as Uint8Array),
        reply_ciphertext: Buffer.from(values?.[5] as Uint8Array),
        created_at: new Date(Date.parse('2026-08-27T12:00:00.000Z') + this.rows.size * 1_000),
      });
      this.rows.set(id, row);
      return queryResult([row]) as unknown as QueryResult<R>;
    }
    if (text.includes('ORDER BY created_at DESC, id DESC')) {
      this.events.push('list-turns');
      const [householdId, memberId] = values?.map(String) ?? [];
      const limit = Number(values?.[2]);
      const rows = [...this.rows.values()]
        .filter((row) => row.household_id === householdId && row.member_id === memberId)
        .sort(
          (left, right) =>
            right.created_at.valueOf() - left.created_at.valueOf() ||
            right.id.localeCompare(left.id),
        )
        .slice(0, limit);
      return queryResult(rows) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_turns')) {
      this.events.push('select-turn');
      const [householdId, memberId, id] = values?.map(String) ?? [];
      const row = id === undefined ? undefined : this.rows.get(id);
      const matches =
        row !== undefined && row.household_id === householdId && row.member_id === memberId;
      return queryResult(matches ? [row] : []) as unknown as QueryResult<R>;
    }
    throw new Error('Unexpected SQL in local-pilot turn test');
  }
}

class RecordingIsolatedPrincipalPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;
  readonly scopes: PrincipalTransactionScope[] = [];
  escaped: Queryable | undefined;

  constructor(private readonly database: Queryable) {}

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
  ): Promise<T> {
    this.scopes.push(scope);
    let open = true;
    const capability: Queryable = {
      query: <R extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
      ) => {
        if (!open) return Promise.reject(new DatabaseTransactionCapabilityClosedError());
        return this.database.query<R>(text, values);
      },
    };
    this.escaped = capability;
    try {
      return await operation(capability);
    } finally {
      open = false;
    }
  }
}

function queryResult<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return {
    command: 'SELECT',
    rowCount: rows.length,
    oid: 0,
    fields: [],
    rows,
  };
}
