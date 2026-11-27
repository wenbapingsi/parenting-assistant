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
  LocalPilotConversationBindingError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotTurnAuthorityError,
  LocalPilotTurnPersistenceError,
  LocalPilotTurnReplayConflictError,
  LocalPilotTurnValidationError,
  LOCAL_PILOT_PROVIDER_FAILURE_CODES,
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
const CONVERSATION_ID = '00000000-0000-7000-8000-000000000201';
const ASQ3_REPORT_ID = '00000000-0000-7000-8000-000000000221';
const HEALTH_EXAM_ID = '00000000-0000-7000-8000-000000000222';
const BOOK_ID = '00000000-0000-7000-8000-000000000223';
const READING_EVENT_ID = '00000000-0000-7000-8000-000000000224';
const GROWTH_JOURNAL_ID = '00000000-0000-7000-8000-000000000225';
const PROVIDER_CONFIGURATION_ID = '00000000-0000-8000-8000-000000000301';
const REQUEST = '宝宝今天午睡了 90 分钟。';
const REPLY = '已在本地整理；今晚可以继续观察入睡时间。';

describe('PgLocalPilotTurnRepository', () => {
  it('keeps presentation-limit persistence distinct from provider output validation', () => {
    expect(LOCAL_PILOT_PROVIDER_FAILURE_CODES).toContain('invalid_output');
    expect(LOCAL_PILOT_PROVIDER_FAILURE_CODES).toContain('presentation_limit_exceeded');
    expect(Object.isFrozen(LOCAL_PILOT_PROVIDER_FAILURE_CODES)).toBe(true);
  });

  it('stores and reveals the presentation-limit provider fallback code', async () => {
    const harness = repositoryHarness();
    const stored = await harness.repository.storeResolved({
      principal: PRINCIPAL,
      requestId: TURN_ID,
      request: REQUEST,
      reply: REPLY,
      newConversation: {
        conversationId: CONVERSATION_ID,
        providerId: 'qwen',
        providerConfigurationId: PROVIDER_CONFIGURATION_ID,
        model: 'qwen-plus',
      },
      replySource: 'provider_fallback',
      providerFailureCode: 'presentation_limit_exceeded',
    });

    expect(stored).toMatchObject({
      replySource: 'provider_fallback',
      providerFailureCode: 'presentation_limit_exceeded',
      replayed: false,
    });
    expect(harness.database.rows.values().next().value).toMatchObject({
      reply_source: 'provider_fallback',
      provider_failure_code: 'presentation_limit_exceeded',
    });
  });

  it('locks active household then self member before fingerprinting, encryption, or turn SQL', async () => {
    const events: string[] = [];
    const harness = repositoryHarness(events);

    const stored = await harness.repository.store(storeInput());
    expect(stored).toMatchObject({
      requestId: TURN_ID,
      replayed: false,
      request: REQUEST,
      reply: REPLY,
      growthJournalContext: null,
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
      'insert-conversation',
      'protect:request',
      'protect:reply',
      'insert-turn',
    ]);
    expect(harness.port.scopes).toEqual([PRINCIPAL]);
    expect(harness.database.commands[1]?.text).toContain('FOR SHARE OF household');
    expect(harness.database.commands[2]?.text).toContain('FOR SHARE OF member');
    const insertTurn = harness.database.commands.find(({ text }) =>
      text.includes('INSERT INTO local_pilot_turns'),
    );
    expect(insertTurn?.text).toContain('ON CONFLICT DO NOTHING');
    expect(insertTurn?.text).not.toMatch(/outbox|channel|audit/iu);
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
      'insert-conversation',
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
    await harness.repository.storeResolved(providerStoreResolvedInput(TURN_ID, true));
    await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID_2),
      requestId: TURN_ID_2,
      request: 'second private request',
      reply: 'second private reply',
      providerMetadata: providerMetadata(TURN_ID_2),
    });
    await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID_3),
      requestId: TURN_ID_3,
      request: 'third private request',
      reply: 'third private reply',
      providerMetadata: providerMetadata(TURN_ID_3),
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
      text.includes('ORDER BY turn.created_at DESC, turn.id DESC'),
    );
    expect(listCommand?.values).toEqual([PRINCIPAL.householdId, PRINCIPAL.memberId, 2]);
  });

  it('atomically binds a first provider turn and restores exact conversation provenance', async () => {
    const harness = repositoryHarness();
    const stored = await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      childProfileVersionUsed: 3,
    });

    expect(stored).toMatchObject({
      conversationId: CONVERSATION_ID,
      replySource: 'provider',
      childProfileVersionUsed: 3,
      providerMetadata: providerMetadata(TURN_ID),
      feedback: null,
      feedbackReason: null,
      feedbackAt: null,
      replayed: false,
    });
    await expect(
      harness.repository.getConversation({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
      }),
    ).resolves.toMatchObject({
      conversationId: CONVERSATION_ID,
      providerId: 'qwen',
      providerConfigurationId: PROVIDER_CONFIGURATION_ID,
      model: 'qwen-plus',
      contextEligible: true,
      turnCount: 1,
      lastReplySource: 'provider',
    });
    await expect(
      harness.repository.listConversationTurns({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
        limit: 50,
      }),
    ).resolves.toEqual([expect.objectContaining({ requestId: TURN_ID, replySource: 'provider' })]);
    const detailSql = harness.database.commands.find(({ text }) =>
      text.includes('ORDER BY recent.created_at, recent.id'),
    )?.text;
    expect(detailSql).toContain('ORDER BY turn.created_at DESC, turn.id DESC');
    expect(detailSql).toContain('LIMIT $4');
    await expect(
      harness.repository.getConversationFirstTurn({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
      }),
    ).resolves.toMatchObject({ requestId: TURN_ID, replySource: 'provider' });
    await expect(
      harness.repository.listConversationContextTurns({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
        limit: 4,
      }),
    ).resolves.toEqual([expect.objectContaining({ requestId: TURN_ID })]);
    const contextSql = harness.database.commands.find(({ text }) =>
      text.includes("turn.provider_metadata ->> 'provider' = conversation.provider_id"),
    )?.text;
    expect(contextSql).toContain("turn.reply_source = 'provider'");
    expect(contextSql).toContain('ORDER BY turn.created_at DESC, turn.id DESC');
    expect(contextSql).toContain('ORDER BY recent.created_at, recent.id');
    expect(harness.database.rows.values().next().value).toMatchObject({
      child_profile_version_used: 3,
    });

    const replay = await harness.repository.storeResolved({
      principal: PRINCIPAL,
      requestId: TURN_ID,
      request: REQUEST,
      reply: 'a losing fallback result',
      newConversation: {
        conversationId: CONVERSATION_ID,
        providerId: 'qwen',
        providerConfigurationId: PROVIDER_CONFIGURATION_ID,
        model: 'qwen-plus',
      },
      replySource: 'provider_fallback',
      providerFailureCode: 'timeout',
    });
    expect(replay).toEqual({ ...stored, replayed: true });
    expect(replay.replySource).toBe('provider');
    expect(replay.providerMetadata).toEqual(providerMetadata(TURN_ID));
  });

  it('allows profile provenance on provider fallback and rejects it on local or legacy replies', async () => {
    const fallbackHarness = repositoryHarness();
    const fallback = await fallbackHarness.repository.storeResolved({
      principal: PRINCIPAL,
      requestId: TURN_ID,
      request: REQUEST,
      reply: REPLY,
      newConversation: {
        conversationId: CONVERSATION_ID,
        providerId: 'qwen',
        providerConfigurationId: PROVIDER_CONFIGURATION_ID,
        model: 'qwen-plus',
      },
      replySource: 'provider_fallback',
      providerFailureCode: 'timeout',
      childProfileVersionUsed: 7,
    });
    expect(fallback.childProfileVersionUsed).toBe(7);

    const invalidHarness = repositoryHarness();
    for (const input of [
      { ...storeResolvedInput(), childProfileVersionUsed: 1 },
      { ...providerStoreResolvedInput(TURN_ID, true), childProfileVersionUsed: 0 },
      {
        principal: PRINCIPAL,
        requestId: TURN_ID,
        request: REQUEST,
        reply: REPLY,
        newConversation: {
          conversationId: CONVERSATION_ID,
          providerId: 'qwen',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'qwen-plus',
        },
        replySource: 'local_policy',
        childProfileVersionUsed: 1,
      },
    ]) {
      await expect(invalidHarness.repository.storeResolved(input as never)).rejects.toEqual(
        new LocalPilotTurnValidationError(),
      );
    }
    expect(invalidHarness.port.scopes).toHaveLength(0);
  });

  it('keeps ASQ-3 report binding inside the encrypted request envelope and rejects provenance drift', async () => {
    const harness = repositoryHarness();
    const asq3ReportContext = Object.freeze({
      reportId: ASQ3_REPORT_ID,
      version: 4,
      usedForGeneration: true,
    });
    const first = await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      asq3ReportContext,
    });

    expect(first.asq3ReportContext).toEqual(asq3ReportContext);
    expect(first.growthJournalContext).toBeNull();
    expect(harness.protector.protected[0]?.plaintext).toBe(
      JSON.stringify([2, TURN_ID, REQUEST, ASQ3_REPORT_ID, 4, true]),
    );
    expect(harness.protector.fingerprints).toContainEqual({
      plaintext: JSON.stringify([
        2,
        PRINCIPAL.householdId,
        PRINCIPAL.memberId,
        TURN_ID,
        REQUEST,
        ASQ3_REPORT_ID,
        4,
        true,
      ]),
      purpose: 'local-pilot-turn-request-fingerprint:v1',
    });
    await expect(
      harness.repository.getConversationFirstTurn({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
      }),
    ).resolves.toMatchObject({ asq3ReportContext });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        asq3ReportContext,
      }),
    ).resolves.toEqual({ ...first, replayed: true });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        asq3ReportContext: { ...asq3ReportContext, version: 5 },
      }),
    ).rejects.toEqual(new LocalPilotTurnReplayConflictError());

    const localHarness = repositoryHarness();
    await expect(
      localHarness.repository.storeResolved({
        principal: PRINCIPAL,
        requestId: TURN_ID,
        request: REQUEST,
        reply: REPLY,
        newConversation: {
          conversationId: CONVERSATION_ID,
          providerId: 'qwen',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'qwen-plus',
        },
        replySource: 'local_policy',
        asq3ReportContext: { ...asq3ReportContext, usedForGeneration: false },
      }),
    ).resolves.toMatchObject({
      asq3ReportContext: { ...asq3ReportContext, usedForGeneration: false },
    });

    for (const invalid of [
      {
        ...providerStoreResolvedInput(TURN_ID_2),
        asq3ReportContext: { ...asq3ReportContext, usedForGeneration: false },
      },
      {
        ...providerStoreResolvedInput(TURN_ID_2),
        asq3ReportContext: { ...asq3ReportContext, version: 0 },
      },
    ]) {
      await expect(repositoryHarness().repository.storeResolved(invalid)).rejects.toEqual(
        new LocalPilotTurnValidationError(),
      );
    }
  });

  it('keeps health-exam provenance in the encrypted v3 envelope and rejects version drift', async () => {
    const harness = repositoryHarness();
    const healthExamContext = Object.freeze({
      examId: HEALTH_EXAM_ID,
      version: 3,
      usedForGeneration: true,
    });
    const first = await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      healthExamContext,
    });

    expect(first.healthExamContext).toEqual(healthExamContext);
    expect(first.growthJournalContext).toBeNull();
    expect(harness.protector.protected[0]?.plaintext).toBe(
      JSON.stringify([3, TURN_ID, REQUEST, null, [HEALTH_EXAM_ID, 3, true]]),
    );
    expect(harness.protector.fingerprints).toContainEqual({
      plaintext: JSON.stringify([
        3,
        PRINCIPAL.householdId,
        PRINCIPAL.memberId,
        TURN_ID,
        REQUEST,
        null,
        [HEALTH_EXAM_ID, 3, true],
      ]),
      purpose: 'local-pilot-turn-request-fingerprint:v1',
    });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        healthExamContext,
      }),
    ).resolves.toEqual({ ...first, replayed: true });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        healthExamContext: { ...healthExamContext, version: 4 },
      }),
    ).rejects.toEqual(new LocalPilotTurnReplayConflictError());

    for (const invalid of [
      {
        ...providerStoreResolvedInput(TURN_ID_2),
        healthExamContext: { ...healthExamContext, usedForGeneration: false },
      },
      {
        ...providerStoreResolvedInput(TURN_ID_2),
        healthExamContext: { ...healthExamContext, version: 0 },
      },
      {
        ...providerStoreResolvedInput(TURN_ID_2),
        healthExamContext: { ...healthExamContext, examId: 'not-an-id' },
      },
    ]) {
      await expect(repositoryHarness().repository.storeResolved(invalid)).rejects.toEqual(
        new LocalPilotTurnValidationError(),
      );
    }
  });

  it('round-trips child-resource selection origin in the encrypted v6 envelope', async () => {
    const harness = repositoryHarness();
    const childResourceContext = Object.freeze({
      intent: 'book_comprehension' as const,
      status: 'retrieved' as const,
      usedForGeneration: true,
      selectionOrigin: 'explicit_target' as const,
      target: Object.freeze({ kind: 'book' as const, resourceId: BOOK_ID, version: 2 }),
      sources: Object.freeze([
        Object.freeze({
          kind: 'book' as const,
          resourceId: BOOK_ID,
          version: 2,
          label: '猜猜我有多爱你',
          events: Object.freeze([
            Object.freeze({
              eventId: READING_EVENT_ID,
              version: 3,
              occurredOn: '2026-09-18',
            }),
          ]),
        }),
      ]),
    });
    const first = await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      childResourceContext,
    });

    expect(first.childResourceContext).toEqual(childResourceContext);
    expect(first.growthJournalContext).toBeNull();
    expect(harness.protector.protected[0]?.plaintext).toBe(
      JSON.stringify([
        6,
        TURN_ID,
        REQUEST,
        null,
        null,
        [
          'book_comprehension',
          'retrieved',
          true,
          ['book', BOOK_ID, 2],
          [['book', BOOK_ID, 2, '猜猜我有多爱你', [[READING_EVENT_ID, 3, '2026-09-18']]]],
          'explicit_target',
        ],
      ]),
    );
    expect(harness.protector.fingerprints).toContainEqual({
      plaintext: JSON.stringify([
        6,
        PRINCIPAL.householdId,
        PRINCIPAL.memberId,
        TURN_ID,
        REQUEST,
        null,
        null,
        [
          'book_comprehension',
          'retrieved',
          true,
          ['book', BOOK_ID, 2],
          [['book', BOOK_ID, 2, '猜猜我有多爱你', [[READING_EVENT_ID, 3, '2026-09-18']]]],
          'explicit_target',
        ],
      ]),
      purpose: 'local-pilot-turn-request-fingerprint:v1',
    });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        childResourceContext,
      }),
    ).resolves.toEqual({ ...first, replayed: true });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        childResourceContext: {
          ...childResourceContext,
          target: { ...childResourceContext.target, version: 3 },
          sources: [
            {
              ...childResourceContext.sources[0]!,
              version: 3,
            },
          ],
        },
      }),
    ).rejects.toEqual(new LocalPilotTurnReplayConflictError());

    await expect(
      repositoryHarness().repository.storeResolved({
        principal: PRINCIPAL,
        requestId: TURN_ID_2,
        request: REQUEST,
        reply: REPLY,
        newConversation: {
          conversationId: TURN_ID_2,
          providerId: 'qwen',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'qwen-plus',
        },
        replySource: 'local_policy',
        childResourceContext: {
          intent: 'book_reading',
          status: 'no_match',
          usedForGeneration: false,
          target: null,
          sources: [],
        },
      }),
    ).resolves.toMatchObject({
      childResourceContext: {
        intent: 'book_reading',
        status: 'no_match',
        usedForGeneration: false,
        target: null,
        sources: [],
      },
    });

    const inventoryContext = {
      intent: 'mixed_inventory' as const,
      status: 'retrieved' as const,
      usedForGeneration: false,
      target: null,
      sources: [
        {
          kind: 'book' as const,
          resourceId: BOOK_ID,
          version: 2,
          label: '猜猜我有多爱你',
          events: [],
        },
      ],
    };
    const inventoryLocalPolicyInput = {
      principal: PRINCIPAL,
      requestId: TURN_ID_2,
      request: REQUEST,
      reply: REPLY,
      newConversation: {
        conversationId: TURN_ID_2,
        providerId: 'qwen' as const,
        providerConfigurationId: PROVIDER_CONFIGURATION_ID,
        model: 'qwen-plus',
      },
      replySource: 'local_policy' as const,
      childResourceContext: inventoryContext,
    };

    await expect(
      repositoryHarness().repository.storeResolved(inventoryLocalPolicyInput),
    ).resolves.toMatchObject({
      childResourceContext: {
        intent: 'mixed_inventory',
        status: 'retrieved',
        usedForGeneration: false,
        target: null,
        sources: [{ kind: 'book', resourceId: BOOK_ID, events: [] }],
      },
    });

    await expect(
      repositoryHarness().repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID_2, true),
        childResourceContext: { ...inventoryContext, usedForGeneration: true },
      }),
    ).rejects.toEqual(new LocalPilotTurnValidationError());

    await expect(
      repositoryHarness().repository.storeResolved({
        ...inventoryLocalPolicyInput,
        childResourceContext: {
          ...inventoryContext,
          sources: [
            {
              ...inventoryContext.sources[0]!,
              events: [{ eventId: READING_EVENT_ID, version: 3, occurredOn: '2026-09-18' }],
            },
          ],
        },
      }),
    ).rejects.toEqual(new LocalPilotTurnValidationError());

    for (const invalidContext of [
      { ...childResourceContext, usedForGeneration: false },
      { ...childResourceContext, status: 'no_match' },
      {
        intent: 'book_reading',
        status: 'no_match',
        usedForGeneration: true,
        target: null,
        sources: [],
      },
      {
        ...childResourceContext,
        sources: [
          {
            ...childResourceContext.sources[0]!,
            events: [
              ...childResourceContext.sources[0]!.events,
              ...Array.from({ length: 5 }, (_, index) => ({
                eventId: `00000000-0000-7000-8000-00000000023${index}`,
                version: 1,
                occurredOn: '2026-09-18',
              })),
            ],
          },
        ],
      },
      {
        ...childResourceContext,
        sources: [
          {
            ...childResourceContext.sources[0]!,
            events: [{ ...childResourceContext.sources[0]!.events[0]!, occurredOn: '2026-02-30' }],
          },
        ],
      },
    ]) {
      await expect(
        repositoryHarness().repository.storeResolved({
          ...providerStoreResolvedInput(TURN_ID_2),
          childResourceContext: invalidContext,
        } as never),
      ).rejects.toEqual(new LocalPilotTurnValidationError());
    }
  });

  it('round-trips bounded growth-journal provenance in the encrypted v7 envelope', async () => {
    const harness = repositoryHarness();
    const growthJournalContext = Object.freeze({
      status: 'retrieved' as const,
      usedForGeneration: true,
      sources: Object.freeze([
        Object.freeze({
          journalId: GROWTH_JOURNAL_ID,
          version: 4,
          observedOn: '2026-09-22',
          interestsCount: 2,
          hasRoutineNotes: true,
        }),
      ]),
    });
    const first = await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      growthJournalContext,
    });

    const growthTuple = ['retrieved', true, [[GROWTH_JOURNAL_ID, 4, '2026-09-22', 2, true]]];
    expect(first.growthJournalContext).toEqual(growthJournalContext);
    expect(harness.protector.protected[0]?.plaintext).toBe(
      JSON.stringify([7, TURN_ID, REQUEST, null, null, null, growthTuple]),
    );
    expect(harness.protector.fingerprints).toContainEqual({
      plaintext: JSON.stringify([
        7,
        PRINCIPAL.householdId,
        PRINCIPAL.memberId,
        TURN_ID,
        REQUEST,
        null,
        null,
        null,
        growthTuple,
      ]),
      purpose: 'local-pilot-turn-request-fingerprint:v1',
    });
    await expect(
      harness.repository.findExact({ principal: PRINCIPAL, requestId: TURN_ID }),
    ).resolves.toMatchObject({ growthJournalContext });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        growthJournalContext,
      }),
    ).resolves.toEqual({ ...first, replayed: true });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        growthJournalContext: {
          ...growthJournalContext,
          sources: [{ ...growthJournalContext.sources[0]!, version: 5 }],
        },
      }),
    ).rejects.toEqual(new LocalPilotTurnReplayConflictError());

    await expect(
      repositoryHarness().repository.storeResolved({
        principal: PRINCIPAL,
        requestId: TURN_ID_2,
        request: REQUEST,
        reply: REPLY,
        newConversation: {
          conversationId: TURN_ID_2,
          providerId: 'qwen',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'qwen-plus',
        },
        replySource: 'local_policy',
        growthJournalContext: {
          status: 'no_match',
          usedForGeneration: false,
          sources: [],
        },
      }),
    ).resolves.toMatchObject({
      growthJournalContext: { status: 'no_match', usedForGeneration: false, sources: [] },
    });

    for (const invalidContext of [
      { ...growthJournalContext, usedForGeneration: false },
      { ...growthJournalContext, status: 'no_match' },
      {
        status: 'retrieved',
        usedForGeneration: true,
        sources: [{ ...growthJournalContext.sources[0]!, observedOn: '2026-02-30' }],
      },
      {
        status: 'retrieved',
        usedForGeneration: true,
        sources: [{ ...growthJournalContext.sources[0]!, interestsCount: 13 }],
      },
      {
        status: 'retrieved',
        usedForGeneration: true,
        sources: [growthJournalContext.sources[0]!, growthJournalContext.sources[0]!],
      },
      {
        status: 'retrieved',
        usedForGeneration: true,
        sources: Array.from({ length: 6 }, (_, index) => ({
          ...growthJournalContext.sources[0]!,
          journalId: `00000000-0000-7000-8000-00000000023${index}`,
        })),
      },
    ]) {
      await expect(
        repositoryHarness().repository.storeResolved({
          ...providerStoreResolvedInput(TURN_ID_2, true),
          growthJournalContext: invalidContext,
        } as never),
      ).rejects.toEqual(new LocalPilotTurnValidationError());
    }
  });

  it('reads legacy encrypted v4 child-resource provenance with a null exact target', async () => {
    const harness = repositoryHarness();
    await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      childResourceContext: {
        intent: 'book_comprehension',
        status: 'retrieved',
        usedForGeneration: true,
        target: null,
        sources: [
          {
            kind: 'book',
            resourceId: BOOK_ID,
            version: 2,
            label: '猜猜我有多爱你',
            events: [{ eventId: READING_EVENT_ID, version: 3, occurredOn: '2026-09-18' }],
          },
        ],
      },
    });

    const protectedRequest = harness.protector.protected[0];
    const storedEntry = [...harness.database.rows.entries()][0];
    expect(protectedRequest).toBeDefined();
    expect(storedEntry).toBeDefined();
    if (protectedRequest === undefined || storedEntry === undefined) {
      throw new Error('Expected a stored encrypted turn fixture');
    }
    const legacyProtector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'pilot-key-1',
      fingerprintKeyId: 'pilot-key-1',
      keys: [{ keyId: 'pilot-key-1', masterKey: Buffer.alloc(32, 7) }],
    });
    const legacyEnvelope = JSON.stringify([
      4,
      TURN_ID,
      REQUEST,
      null,
      null,
      [
        'book_comprehension',
        'retrieved',
        true,
        [['book', BOOK_ID, 2, '猜猜我有多爱你', [[READING_EVENT_ID, 3, '2026-09-18']]]],
      ],
    ]);
    const [storedId, storedRow] = storedEntry;
    harness.database.rows.set(
      storedId,
      Object.freeze({
        ...storedRow,
        request_ciphertext: Buffer.from(
          await legacyProtector.protectString(legacyEnvelope, protectedRequest.context),
        ),
      }),
    );

    const restored = await harness.repository.findExact({
      principal: PRINCIPAL,
      requestId: TURN_ID,
    });
    expect(restored).toMatchObject({
      request: REQUEST,
      growthJournalContext: null,
      childResourceContext: {
        intent: 'book_comprehension',
        status: 'retrieved',
        usedForGeneration: true,
        target: null,
        sources: [
          {
            kind: 'book',
            resourceId: BOOK_ID,
            version: 2,
            label: '猜猜我有多爱你',
            events: [{ eventId: READING_EVENT_ID, version: 3, occurredOn: '2026-09-18' }],
          },
        ],
      },
    });
    expect(restored?.childResourceContext).not.toHaveProperty('selectionOrigin');
  });

  it('reads legacy encrypted v5 targeted provenance without guessing its selection origin', async () => {
    const harness = repositoryHarness();
    const childResourceContext = {
      intent: 'book_comprehension' as const,
      status: 'retrieved' as const,
      usedForGeneration: true,
      selectionOrigin: 'explicit_target' as const,
      target: { kind: 'book' as const, resourceId: BOOK_ID, version: 2 },
      sources: [
        {
          kind: 'book' as const,
          resourceId: BOOK_ID,
          version: 2,
          label: '猜猜我有多爱你',
          events: [{ eventId: READING_EVENT_ID, version: 3, occurredOn: '2026-09-18' }],
        },
      ],
    };
    await harness.repository.storeResolved({
      ...providerStoreResolvedInput(TURN_ID, true),
      childResourceContext,
    });
    const protectedRequest = harness.protector.protected[0];
    const storedEntry = [...harness.database.rows.entries()][0];
    if (protectedRequest === undefined || storedEntry === undefined) {
      throw new Error('Expected a stored encrypted turn fixture');
    }
    const legacyProtector = new NodeAes256GcmKeyringFieldProtector({
      activeKeyId: 'pilot-key-1',
      fingerprintKeyId: 'pilot-key-1',
      keys: [{ keyId: 'pilot-key-1', masterKey: Buffer.alloc(32, 7) }],
    });
    const legacyEnvelope = JSON.stringify([
      5,
      TURN_ID,
      REQUEST,
      null,
      null,
      [
        'book_comprehension',
        'retrieved',
        true,
        ['book', BOOK_ID, 2],
        [['book', BOOK_ID, 2, '猜猜我有多爱你', [[READING_EVENT_ID, 3, '2026-09-18']]]],
      ],
    ]);
    const [storedId, storedRow] = storedEntry;
    harness.database.rows.set(
      storedId,
      Object.freeze({
        ...storedRow,
        request_ciphertext: Buffer.from(
          await legacyProtector.protectString(legacyEnvelope, protectedRequest.context),
        ),
      }),
    );

    const restored = await harness.repository.findExact({
      principal: PRINCIPAL,
      requestId: TURN_ID,
    });
    expect(restored?.childResourceContext).toEqual({
      intent: 'book_comprehension',
      status: 'retrieved',
      usedForGeneration: true,
      target: { kind: 'book', resourceId: BOOK_ID, version: 2 },
      sources: childResourceContext.sources,
    });
    expect(restored?.growthJournalContext).toBeNull();
    expect(restored?.childResourceContext).not.toHaveProperty('selectionOrigin');
  });

  it('lists legacy history but excludes it from the provider-context compatibility query', async () => {
    const harness = repositoryHarness();
    const legacy = await harness.repository.storeResolved(storeResolvedInput());

    await expect(
      harness.repository.listConversations({ principal: PRINCIPAL, limit: 20 }),
    ).resolves.toEqual([
      expect.objectContaining({
        conversationId: legacy.conversationId,
        providerId: 'legacy',
        contextEligible: false,
        turnCount: 1,
        lastReplySource: 'legacy',
      }),
    ]);
    await expect(
      harness.repository.listConversationTurns({
        principal: PRINCIPAL,
        conversationId: legacy.conversationId,
        limit: 50,
      }),
    ).resolves.toEqual([expect.objectContaining({ requestId: TURN_ID, replySource: 'legacy' })]);
    await expect(
      harness.repository.listRecent({ principal: PRINCIPAL, limit: 20 }),
    ).resolves.toEqual([]);
    await expect(
      harness.repository.listConversationContextTurns({
        principal: PRINCIPAL,
        conversationId: legacy.conversationId,
        limit: 4,
      }),
    ).resolves.toEqual([]);
    await expect(
      harness.repository.setTurnFeedback({
        principal: PRINCIPAL,
        conversationId: legacy.conversationId,
        requestId: TURN_ID,
        feedback: 'helpful',
        reason: null,
      }),
    ).resolves.toBeUndefined();
    expect(
      harness.database.commands.some(({ text }) => text.includes('UPDATE local_pilot_turns')),
    ).toBe(false);
  });

  it('returns the first-turn winner across binding changes but rejects non-replay binding conflicts', async () => {
    const harness = repositoryHarness();
    const winner = await harness.repository.storeResolved(
      providerStoreResolvedInput(TURN_ID, true),
    );

    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID_2),
        conversationId: '00000000-0000-7000-8000-000000000299',
        providerMetadata: providerMetadata(TURN_ID_2),
      }),
    ).rejects.toEqual(new LocalPilotConversationBindingError());
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID, true),
        newConversation: {
          conversationId: CONVERSATION_ID,
          providerId: 'glm',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'glm-5',
        },
        providerMetadata: { ...providerMetadata(TURN_ID), provider: 'glm', model: 'glm-5' },
      }),
    ).resolves.toEqual({ ...winner, replayed: true });
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID_2, true),
        requestId: TURN_ID_2,
        newConversation: {
          conversationId: CONVERSATION_ID,
          providerId: 'glm',
          providerConfigurationId: PROVIDER_CONFIGURATION_ID,
          model: 'glm-5',
        },
        providerMetadata: { ...providerMetadata(TURN_ID_2), provider: 'glm', model: 'glm-5' },
      }),
    ).rejects.toEqual(new LocalPilotTurnReplayConflictError());
    await expect(
      harness.repository.storeResolved({
        ...providerStoreResolvedInput(TURN_ID_2),
        requestId: TURN_ID_2,
        providerMetadata: { ...providerMetadata(TURN_ID_2), provider: 'glm', model: 'glm-5' },
      }),
    ).rejects.toEqual(new LocalPilotConversationBindingError());
    expect(harness.database.conversations).toHaveLength(1);
    expect(harness.database.rows).toHaveLength(1);
  });

  it('sets, replaces, and withdraws bounded feedback then deletes only the current member conversation', async () => {
    const harness = repositoryHarness();
    await harness.repository.storeResolved(providerStoreResolvedInput(TURN_ID, true));

    await expect(
      harness.repository.setTurnFeedback({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
        requestId: TURN_ID,
        feedback: 'not_helpful',
        reason: 'too_generic',
      }),
    ).resolves.toMatchObject({ feedback: 'not_helpful', reason: 'too_generic' });
    await expect(
      harness.repository.setTurnFeedback({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
        requestId: TURN_ID,
        feedback: null,
        reason: null,
      }),
    ).resolves.toEqual({
      conversationId: CONVERSATION_ID,
      requestId: TURN_ID,
      feedback: null,
      reason: null,
      updatedAt: null,
    });
    await expect(
      harness.repository.deleteConversation({
        principal: SPOUSE,
        conversationId: CONVERSATION_ID,
      }),
    ).resolves.toBe(false);
    await expect(
      harness.repository.deleteConversation({
        principal: PRINCIPAL,
        conversationId: CONVERSATION_ID,
      }),
    ).resolves.toBe(true);
    expect(harness.database.conversations).toHaveLength(0);
    expect(harness.database.rows).toHaveLength(0);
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

function providerMetadata(requestId: string) {
  return Object.freeze({
    provider: 'qwen',
    model: 'qwen-plus',
    version: '2026-09-01',
    region: 'cn-beijing',
    retention: 'contractual',
    latencyMs: 120,
    inputUnits: 12,
    outputUnits: 8,
    correlationId: requestId,
    upstreamRequestId: `upstream-${requestId.slice(-4)}`,
  });
}

function providerStoreResolvedInput(requestId: string, create = false) {
  return Object.freeze({
    principal: PRINCIPAL,
    requestId,
    request: REQUEST,
    reply: REPLY,
    ...(create
      ? {
          newConversation: Object.freeze({
            conversationId: CONVERSATION_ID,
            providerId: 'qwen' as const,
            providerConfigurationId: PROVIDER_CONFIGURATION_ID,
            model: 'qwen-plus',
          }),
        }
      : { conversationId: CONVERSATION_ID }),
    replySource: 'provider' as const,
    providerMetadata: providerMetadata(requestId),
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
  conversation_id: string;
  request_fingerprint: string;
  request_ciphertext: Buffer;
  reply_ciphertext: Buffer;
  reply_source: string;
  provider_metadata: unknown;
  provider_failure_code: unknown;
  child_profile_version_used: number | null;
  feedback: unknown;
  feedback_reason: unknown;
  feedback_at: Date | null;
  created_at: Date;
}>;

type StoredConversationRow = Readonly<{
  id: string;
  household_id: string;
  member_id: string;
  visibility: 'member_private';
  provider_id: string;
  provider_configuration_id: string | null;
  model: string;
  created_at: Date;
}>;

class InMemoryPilotDatabase implements Queryable {
  readonly commands: Array<{ text: string; values?: readonly unknown[] }> = [];
  readonly rows = new Map<string, StoredRow>();
  readonly conversations = new Map<string, StoredConversationRow>();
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
        this.memberActive ? [{ id: values?.[1], role: 'co_guardian', system_admin: true }] : [],
      ) as unknown as QueryResult<R>;
    }
    if (text.includes('INSERT INTO local_pilot_conversations')) {
      this.events.push('insert-conversation');
      const id = String(values?.[0]);
      if (this.conversations.has(id)) return queryResult([]);
      const row: StoredConversationRow = Object.freeze({
        id,
        household_id: String(values?.[1]),
        member_id: String(values?.[2]),
        visibility: 'member_private',
        provider_id: String(values?.[3]),
        provider_configuration_id: typeof values?.[4] === 'string' ? values[4] : null,
        model: String(values?.[5]),
        created_at: new Date(
          Date.parse('2026-08-27T11:59:59.000Z') + this.conversations.size * 1_000,
        ),
      });
      this.conversations.set(id, row);
      return queryResult([row]) as unknown as QueryResult<R>;
    }
    if (text.includes('FROM local_pilot_conversations AS conversation')) {
      const [householdId, memberId, id] = values?.map(String) ?? [];
      if (text.includes('ORDER BY last_activity_at')) {
        const limit = Number(values?.[2]);
        const rows = [...this.conversations.values()]
          .filter(
            (conversation) =>
              conversation.household_id === householdId && conversation.member_id === memberId,
          )
          .map((conversation) => {
            const turns = [...this.rows.values()]
              .filter((turn) => turn.conversation_id === conversation.id)
              .sort((left, right) => right.created_at.valueOf() - left.created_at.valueOf());
            return {
              ...conversation,
              turn_count: String(turns.length),
              last_activity_at: turns[0]?.created_at ?? conversation.created_at,
              last_reply_source: turns[0]?.reply_source ?? null,
            };
          })
          .sort(
            (left, right) =>
              right.last_activity_at.valueOf() - left.last_activity_at.valueOf() ||
              right.id.localeCompare(left.id),
          )
          .slice(0, limit);
        return queryResult(rows) as unknown as QueryResult<R>;
      }
      if (id !== undefined && !text.includes('ORDER BY last_activity_at')) {
        const row = this.conversations.get(id);
        const matches =
          row !== undefined && row.household_id === householdId && row.member_id === memberId;
        if (!matches) return queryResult([]);
        const turns = [...this.rows.values()].filter(
          (turn) => turn.conversation_id === id && turn.member_id === memberId,
        );
        const recent = turns.sort(
          (left, right) => right.created_at.valueOf() - left.created_at.valueOf(),
        )[0];
        return queryResult([
          {
            ...row,
            turn_count: text.includes('NULL::bigint') ? null : String(turns.length),
            last_activity_at: text.includes('NULL::bigint')
              ? null
              : (recent?.created_at ?? row.created_at),
            last_reply_source: text.includes('NULL::bigint')
              ? null
              : (recent?.reply_source ?? null),
          },
        ]) as unknown as QueryResult<R>;
      }
    }
    if (text.includes('DELETE FROM local_pilot_conversations')) {
      const [householdId, memberId, id] = values?.map(String) ?? [];
      const conversation = id === undefined ? undefined : this.conversations.get(id);
      if (
        conversation === undefined ||
        conversation.household_id !== householdId ||
        conversation.member_id !== memberId
      ) {
        return queryResult([]);
      }
      this.conversations.delete(conversation.id);
      for (const [turnId, turn] of this.rows) {
        if (turn.conversation_id === conversation.id) this.rows.delete(turnId);
      }
      return queryResult([{ id: conversation.id }]) as unknown as QueryResult<R>;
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
        conversation_id: String(values?.[6]),
        request_fingerprint: fingerprint,
        request_ciphertext: Buffer.from(values?.[4] as Uint8Array),
        reply_ciphertext: Buffer.from(values?.[5] as Uint8Array),
        reply_source: String(values?.[7]),
        provider_metadata: values?.[8] ?? null,
        provider_failure_code: values?.[9] ?? null,
        child_profile_version_used: typeof values?.[10] === 'number' ? values[10] : null,
        feedback: null,
        feedback_reason: null,
        feedback_at: null,
        created_at: new Date(Date.parse('2026-08-27T12:00:00.000Z') + this.rows.size * 1_000),
      });
      this.rows.set(id, row);
      return queryResult([row]) as unknown as QueryResult<R>;
    }
    if (text.includes("turn.provider_metadata ->> 'provider' = conversation.provider_id")) {
      const [householdId, memberId, conversationId] = values?.map(String) ?? [];
      const limit = Number(values?.[3]);
      const rows = [...this.rows.values()]
        .filter((row) => {
          const conversation = this.conversations.get(row.conversation_id);
          const metadata = row.provider_metadata as Readonly<{
            provider?: unknown;
            model?: unknown;
          }> | null;
          return (
            row.household_id === householdId &&
            row.member_id === memberId &&
            row.conversation_id === conversationId &&
            row.reply_source === 'provider' &&
            metadata !== null &&
            conversation !== undefined &&
            metadata.provider === conversation.provider_id &&
            metadata.model === conversation.model
          );
        })
        .sort(
          (left, right) =>
            right.created_at.valueOf() - left.created_at.valueOf() ||
            right.id.localeCompare(left.id),
        )
        .slice(0, limit)
        .reverse();
      return queryResult(rows) as unknown as QueryResult<R>;
    }
    if (
      text.includes('JOIN local_pilot_conversations AS conversation') &&
      text.includes('ORDER BY turn.created_at DESC, turn.id DESC')
    ) {
      this.events.push('list-turns');
      const [householdId, memberId] = values?.map(String) ?? [];
      const limit = Number(values?.[2]);
      const rows = [...this.rows.values()]
        .filter((row) => {
          const conversation = this.conversations.get(row.conversation_id);
          return (
            row.household_id === householdId &&
            row.member_id === memberId &&
            conversation?.provider_id !== 'legacy'
          );
        })
        .sort(
          (left, right) =>
            right.created_at.valueOf() - left.created_at.valueOf() ||
            right.id.localeCompare(left.id),
        )
        .slice(0, limit);
      return queryResult(rows) as unknown as QueryResult<R>;
    }
    if (text.includes('ORDER BY created_at, id') && text.includes('LIMIT 1')) {
      const [householdId, memberId, conversationId] = values?.map(String) ?? [];
      const row = [...this.rows.values()]
        .filter(
          (candidate) =>
            candidate.household_id === householdId &&
            candidate.member_id === memberId &&
            candidate.conversation_id === conversationId,
        )
        .sort(
          (left, right) =>
            left.created_at.valueOf() - right.created_at.valueOf() ||
            left.id.localeCompare(right.id),
        )[0];
      return queryResult(row === undefined ? [] : [row]) as unknown as QueryResult<R>;
    }
    if (text.includes('ORDER BY recent.created_at, recent.id')) {
      const [householdId, memberId, conversationId] = values?.map(String) ?? [];
      const limit = Number(values?.[3]);
      const rows = [...this.rows.values()]
        .filter(
          (row) =>
            row.household_id === householdId &&
            row.member_id === memberId &&
            row.conversation_id === conversationId,
        )
        .sort(
          (left, right) =>
            right.created_at.valueOf() - left.created_at.valueOf() ||
            right.id.localeCompare(left.id),
        )
        .slice(0, limit)
        .reverse();
      return queryResult(rows) as unknown as QueryResult<R>;
    }
    if (text.includes('UPDATE local_pilot_turns')) {
      const [householdId, memberId, conversationId, id] = values?.map(String) ?? [];
      const row = id === undefined ? undefined : this.rows.get(id);
      if (
        row === undefined ||
        row.household_id !== householdId ||
        row.member_id !== memberId ||
        row.conversation_id !== conversationId
      ) {
        return queryResult([]);
      }
      const feedback = values?.[4] ?? null;
      const updated = Object.freeze({
        ...row,
        feedback,
        feedback_reason: values?.[5] ?? null,
        feedback_at: feedback === null ? null : new Date('2026-08-27T12:05:00.000Z'),
      });
      this.rows.set(row.id, updated);
      return queryResult([
        {
          conversation_id: updated.conversation_id,
          feedback: updated.feedback,
          feedback_reason: updated.feedback_reason,
          feedback_at: updated.feedback_at,
        },
      ]) as unknown as QueryResult<R>;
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
