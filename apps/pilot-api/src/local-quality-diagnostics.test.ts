import { describe, expect, it } from 'vitest';
import Fastify from 'fastify';

import type { LocalPilotTurn } from '@parenting-assistant/db';

import type { LocalAlphaProviderPublicState } from './local-provider-admin.js';
import type { LocalRuntimeDependencyStatus } from './local-runtime-dependency-status.js';
import {
  buildLocalAlphaQualityRun,
  buildLocalAlphaQualitySnapshot,
  localAlphaQualityRunResponseSchema,
  type LocalAlphaQualityRunBinding,
} from './local-quality-diagnostics.js';

describe('local quality diagnostics', () => {
  it('builds a strict runtime snapshot without endpoints, targets, workspaces or credentials', () => {
    const snapshot = buildLocalAlphaQualitySnapshot({
      runtime: {
        schemaVersion: '1',
        checkedAt: '2026-10-20T08:00:00.000Z',
        services: [
          {
            id: 'alpha_web',
            label: 'Alpha Web',
            status: 'ready',
            endpoint: 'https://127.0.0.1:3444',
            optional: false,
          },
          {
            id: 'anythingllm',
            label: 'AnythingLLM',
            status: 'ready',
            endpoint: 'http://127.0.0.1:3001',
            optional: true,
          },
          {
            id: 'docling',
            label: 'Docling',
            status: 'unavailable',
            endpoint: 'http://127.0.0.1:5002',
            optional: true,
          },
        ],
      },
      providerState: providerState(),
      knowledge: { engineId: 'anythingllm', configured: true },
    });

    expect(snapshot).toEqual({
      schemaVersion: '1',
      checkedAt: '2026-10-20T08:00:00.000Z',
      services: [
        { id: 'alpha_web', status: 'ready', optional: false },
        { id: 'anythingllm', status: 'ready', optional: true },
        { id: 'docling', status: 'unavailable', optional: true },
      ],
      generation: {
        status: 'configured',
        providerId: 'qwen',
        model: 'qwen-plus-private-test',
        requestDataLeavesDevice: true,
      },
      documentParsing: {
        availability: 'available',
        runtimeReadiness: 'not_observed',
        parserId: 'qwen_ocr',
        providerId: 'qwen',
        model: 'qwen3.5-ocr',
        execution: 'cloud',
        rawSourceLeavesDevice: true,
        semanticAnalysisRequiresSeparateConsent: true,
      },
      knowledge: {
        status: 'configured',
        engineId: 'anythingllm',
        connectionScope: 'fixed_loopback',
        downstreamDisclosure: 'not_observed',
      },
      dataScope: {
        mode: 'metadata_only',
        runLookup: 'member_private_exact_request',
      },
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'none',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    });
    const serialized = JSON.stringify(snapshot);
    expect(serialized).not.toContain('127.0.0.1');
    expect(serialized).not.toContain('private-workspace');
    expect(serialized).not.toContain('synthetic-retention-secret-do-not-echo');
    expect(serialized).not.toContain('household-guidance-target');
  });

  it('projects only content-free conversation provenance and bounded counters', () => {
    const diagnostic = buildLocalAlphaQualityRun(providerTurn(), conversationBinding());

    expect(diagnostic).toEqual({
      schemaVersion: '1',
      kind: 'conversation',
      requestId: '018f2b6c-7a00-7000-8000-444444444444',
      createdAt: '2026-10-20T08:01:00.000Z',
      outcome: { replySource: 'provider', providerFailureCode: null },
      generation: {
        providerPath: 'completed',
        providerId: 'qwen',
        modelVersion: '2026-09',
        model: 'qwen-plus',
        latencyMs: 845,
        inputUnits: 521,
        outputUnits: 73,
        externalProviderSelected: true,
      },
      dataScope: {
        childProfile: { status: 'retrieved', version: 4, usedForGeneration: true },
        asq3: { status: 'retrieved', version: 2, usedForGeneration: true },
        healthExam: { status: 'retrieved', version: 3, usedForGeneration: true },
        growthJournal: { status: 'retrieved', sourceCount: 1, usedForGeneration: true },
        childResources: {
          intent: 'mixed_progress',
          status: 'retrieved',
          sourceCount: 2,
          eventCount: 3,
          usedForGeneration: true,
        },
        knowledge: {
          status: 'not_recorded',
          sourceCount: null,
          usedForGeneration: null,
        },
      },
      stages: [
        { id: 'context_selection', status: 'completed' },
        { id: 'knowledge_retrieval', status: 'not_recorded' },
        { id: 'generation', status: 'completed' },
        { id: 'persistence', status: 'completed' },
      ],
      privacy: {
        diagnosticProjectionStored: false,
        sourceRecord: 'existing_encrypted_turn',
        sensitiveContentIncluded: false,
        credentialsIncluded: false,
        providerRawResponseIncluded: false,
        remoteReceiptProven: false,
      },
    });

    const serialized = JSON.stringify(diagnostic);
    for (const secret of [
      '宝宝最近怎么样',
      'private model answer',
      'synthetic-retention-secret-do-not-echo',
      'provider-correlation-secret',
      'upstream-private-id',
      '小火车',
      'toy-private-id',
      'book-private-id',
      'asq-private-id',
      'health-private-id',
      'journal-private-id',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it('reports provider fallback and legacy uncertainty without inventing unavailable details', () => {
    const { providerMetadata: _providerMetadata, ...turnWithoutProviderMetadata } = providerTurn();
    expect(_providerMetadata).toBeDefined();
    const fallback = buildLocalAlphaQualityRun(
      {
        ...turnWithoutProviderMetadata,
        replySource: 'provider_fallback',
        providerFailureCode: 'invalid_output',
        childProfileVersionUsed: null,
        asq3ReportContext: null,
        healthExamContext: null,
        childResourceContext: null,
        growthJournalContext: null,
      },
      conversationBinding(),
    );
    const legacy = buildLocalAlphaQualityRun(
      {
        ...turnWithoutProviderMetadata,
        replySource: 'legacy',
        childProfileVersionUsed: null,
        asq3ReportContext: null,
        healthExamContext: null,
        childResourceContext: null,
        growthJournalContext: null,
      },
      conversationBinding('legacy', 'legacy'),
    );
    const localPolicy = buildLocalAlphaQualityRun(
      {
        ...turnWithoutProviderMetadata,
        replySource: 'local_policy',
        childProfileVersionUsed: null,
        asq3ReportContext: null,
        healthExamContext: null,
        childResourceContext: null,
        growthJournalContext: null,
      },
      conversationBinding(),
    );

    expect(fallback.outcome).toEqual({
      replySource: 'provider_fallback',
      providerFailureCode: 'provider_response_invalid',
    });
    expect(fallback.generation).toMatchObject({
      providerPath: 'failed',
      providerId: 'qwen',
      modelVersion: null,
      model: 'qwen-plus',
      latencyMs: null,
      inputUnits: null,
      outputUnits: null,
      externalProviderSelected: true,
    });
    expect(fallback.stages[2]).toEqual({ id: 'generation', status: 'failed' });
    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turnWithoutProviderMetadata,
          replySource: 'provider_fallback',
          childProfileVersionUsed: null,
          asq3ReportContext: null,
          healthExamContext: null,
          childResourceContext: null,
          growthJournalContext: null,
        },
        conversationBinding(),
      ),
    ).toThrow('Provider quality diagnostic provenance is inconsistent');
    expect(legacy.outcome).toEqual({
      replySource: 'legacy_unknown',
      providerFailureCode: null,
    });
    expect(legacy.generation).toMatchObject({
      providerPath: 'unknown',
      externalProviderSelected: null,
    });
    expect(legacy.stages[0]).toEqual({ id: 'context_selection', status: 'not_recorded' });
    expect(legacy.stages[2]).toEqual({ id: 'generation', status: 'not_recorded' });
    expect(localPolicy.generation).toMatchObject({
      providerPath: 'skipped',
      providerId: 'qwen',
      modelVersion: null,
      model: 'qwen-plus',
      externalProviderSelected: false,
    });
    expect(localPolicy.stages[2]).toEqual({ id: 'generation', status: 'skipped' });
  });

  it('fails closed when response provenance, telemetry or stage tuples contradict v1', async () => {
    const completed = buildLocalAlphaQualityRun(providerTurn(), conversationBinding());
    const { providerMetadata: _providerMetadata, ...turnWithoutProviderMetadata } = providerTurn();
    expect(_providerMetadata).toBeDefined();
    const fallback = buildLocalAlphaQualityRun(
      {
        ...turnWithoutProviderMetadata,
        replySource: 'provider_fallback',
        providerFailureCode: 'timeout',
      },
      conversationBinding(),
    );
    expect((await serializeQualityRun(fallback)).statusCode).toBe(200);

    for (const [field, value] of Object.entries({
      modelVersion: 'residual-version',
      latencyMs: 1,
      inputUnits: 1,
      outputUnits: 1,
    })) {
      const response = await serializeQualityRun({
        ...fallback,
        generation: { ...fallback.generation, [field]: value },
      });
      expect(response.statusCode, field).toBe(500);
    }
    expect(
      (
        await serializeQualityRun({
          ...completed,
          generation: {
            ...completed.generation,
            latencyMs: 2_147_483_648,
          },
        })
      ).statusCode,
    ).toBe(500);

    const duplicatedStage = fallback.stages.map((stage) =>
      stage.id === 'knowledge_retrieval' ? { ...stage, id: 'context_selection' } : stage,
    );
    expect(
      (
        await serializeQualityRun({
          ...fallback,
          stages: duplicatedStage,
        })
      ).statusCode,
    ).toBe(500);
    expect(
      (
        await serializeQualityRun({
          ...fallback,
          stages: fallback.stages.map((stage) =>
            stage.id === 'persistence' ? { ...stage, status: 'failed' } : stage,
          ),
        })
      ).statusCode,
    ).toBe(500);
    expect(
      (
        await serializeQualityRun({
          ...fallback,
          outcome: { replySource: 'provider', providerFailureCode: null },
        })
      ).statusCode,
    ).toBe(500);
    expect(
      (
        await serializeQualityRun({
          ...fallback,
          outcome: { replySource: 'provider_fallback', providerFailureCode: null },
        })
      ).statusCode,
    ).toBe(500);
    for (const dataScope of [
      {
        ...fallback.dataScope,
        childProfile: {
          status: 'retrieved',
          version: 2_147_483_648,
          usedForGeneration: true,
        },
      },
      {
        ...fallback.dataScope,
        growthJournal: {
          status: 'retrieved',
          sourceCount: 6,
          usedForGeneration: true,
        },
      },
      {
        ...fallback.dataScope,
        childResources: {
          intent: 'toy_progress',
          status: 'retrieved',
          sourceCount: 6,
          eventCount: 6,
          usedForGeneration: true,
        },
      },
    ]) {
      expect((await serializeQualityRun({ ...fallback, dataScope })).statusCode).toBe(500);
    }
  });

  it.each([
    { execution: 'local', available: false, readiness: 'not_applicable' },
    { execution: 'cloud', available: true, readiness: 'not_observed' },
  ] as const)(
    'reflects the configured base OCR ($execution, available=$available)',
    ({ execution, available, readiness }) => {
      const state = stateWithSelectedParser('local_pipeline');
      const result = buildLocalAlphaQualitySnapshot({
        runtime: runtimeState('ready'),
        providerState: {
          ...state,
          documentParsers: state.documentParsers.map((parser) =>
            parser.id === 'local_pipeline'
              ? { ...parser, execution, available, sourceLeavesDevice: execution === 'cloud' }
              : parser,
          ),
        },
        knowledge: { engineId: 'anythingllm', configured: false },
      });
      expect(result.documentParsing).toMatchObject({
        parserId: 'local_pipeline',
        availability: available ? 'available' : 'unavailable',
        runtimeReadiness: readiness,
        execution,
        rawSourceLeavesDevice: execution === 'cloud',
      });
    },
  );

  it('separates parser availability from runtime readiness and rejects contradictory tuples', () => {
    const docling = buildLocalAlphaQualitySnapshot({
      runtime: runtimeState('unavailable'),
      providerState: stateWithSelectedParser('docling_local'),
      knowledge: { engineId: 'anythingllm', configured: false },
    });
    const local = buildLocalAlphaQualitySnapshot({
      runtime: runtimeState('ready'),
      providerState: stateWithSelectedParser('local_pipeline'),
      knowledge: { engineId: 'anythingllm', configured: false },
    });
    const qwenUnavailable = buildLocalAlphaQualitySnapshot({
      runtime: runtimeState('ready'),
      providerState: stateWithSelectedParser('qwen_ocr', false),
      knowledge: { engineId: 'anythingllm', configured: false },
    });

    expect(docling.documentParsing).toMatchObject({
      parserId: 'docling_local',
      availability: 'available',
      runtimeReadiness: 'unavailable',
    });
    expect(local.documentParsing).toMatchObject({
      parserId: 'local_pipeline',
      availability: 'available',
      runtimeReadiness: 'not_applicable',
    });
    expect(qwenUnavailable.documentParsing).toMatchObject({
      parserId: 'qwen_ocr',
      availability: 'unavailable',
      runtimeReadiness: 'not_observed',
    });

    const contradictory = stateWithSelectedParser('local_pipeline');
    expect(() =>
      buildLocalAlphaQualitySnapshot({
        runtime: runtimeState('ready'),
        providerState: {
          ...contradictory,
          documentParsers: contradictory.documentParsers.map((parser) =>
            parser.id === 'local_pipeline' ? { ...parser, sourceLeavesDevice: true } : parser,
          ),
        },
        knowledge: { engineId: 'anythingllm', configured: false },
      }),
    ).toThrow('Document parser diagnostic tuple is inconsistent');
    expect(() =>
      buildLocalAlphaQualitySnapshot({
        runtime: {
          ...runtimeState('ready'),
          services: [
            ...runtimeState('ready').services.slice(0, 2),
            runtimeState('ready').services[1]!,
          ],
        },
        providerState: providerState(),
        knowledge: { engineId: 'anythingllm', configured: false },
      }),
    ).toThrow('Runtime service diagnostic tuple is inconsistent');
  });

  it('rejects contradictory persisted context tuples before projecting a diagnostic', () => {
    const turn = providerTurn();
    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turn,
          healthExamContext: {
            ...turn.healthExamContext!,
            usedForGeneration: false,
          },
        },
        conversationBinding(),
      ),
    ).toThrow('Quality diagnostic context usage is inconsistent');
    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turn,
          growthJournalContext: {
            ...turn.growthJournalContext!,
            status: 'no_match',
            usedForGeneration: false,
          },
        },
        conversationBinding(),
      ),
    ).toThrow('Growth journal diagnostic tuple is inconsistent');
    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turn,
          childResourceContext: {
            ...turn.childResourceContext!,
            status: 'unavailable',
            usedForGeneration: false,
          },
        },
        conversationBinding(),
      ),
    ).toThrow('Child resource diagnostic tuple is inconsistent');
    expect(() =>
      buildLocalAlphaQualityRun(
        { ...turn, childProfileVersionUsed: 2_147_483_648 },
        conversationBinding(),
      ),
    ).toThrow('Quality diagnostic child profile provenance is inconsistent');
    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turn,
          growthJournalContext: {
            ...turn.growthJournalContext!,
            sources: Array.from({ length: 6 }, (_, index) => ({
              ...turn.growthJournalContext!.sources[0]!,
              journalId: `journal-private-${index}`,
            })),
          },
        },
        conversationBinding(),
      ),
    ).toThrow('Growth journal diagnostic tuple is inconsistent');

    const { providerMetadata: _providerMetadata, ...turnWithoutProviderMetadata } = turn;
    expect(_providerMetadata).toBeDefined();
    expect(() =>
      buildLocalAlphaQualityRun(
        { ...turnWithoutProviderMetadata, replySource: 'local_policy' },
        conversationBinding(),
      ),
    ).toThrow('Quality diagnostic child profile provenance is inconsistent');

    expect(() =>
      buildLocalAlphaQualityRun(
        {
          ...turnWithoutProviderMetadata,
          replySource: 'local_policy',
          childProfileVersionUsed: null,
        },
        conversationBinding(),
      ),
    ).toThrow('Quality diagnostic context usage is inconsistent');

    const localPolicy = buildLocalAlphaQualityRun(
      {
        ...turnWithoutProviderMetadata,
        replySource: 'local_policy',
        childProfileVersionUsed: null,
        asq3ReportContext: { ...turn.asq3ReportContext!, usedForGeneration: false },
        healthExamContext: { ...turn.healthExamContext!, usedForGeneration: false },
        growthJournalContext: { ...turn.growthJournalContext!, usedForGeneration: false },
        childResourceContext: { ...turn.childResourceContext!, usedForGeneration: false },
      },
      conversationBinding(),
    );
    expect(localPolicy.dataScope).toMatchObject({
      childProfile: { status: 'not_recorded', version: null, usedForGeneration: null },
      asq3: { status: 'retrieved', usedForGeneration: false },
      healthExam: { status: 'retrieved', usedForGeneration: false },
      growthJournal: { status: 'retrieved', usedForGeneration: false },
      childResources: { status: 'retrieved', usedForGeneration: false },
    });
  });
});

async function serializeQualityRun(payload: unknown) {
  const app = Fastify();
  app.get(
    '/quality-run',
    { schema: { response: { 200: localAlphaQualityRunResponseSchema } } },
    async (_request, reply) => reply.code(200).send(payload),
  );
  try {
    await app.ready();
    return await app.inject({ method: 'GET', url: '/quality-run' });
  } finally {
    await app.close();
  }
}

function runtimeState(doclingStatus: 'ready' | 'unavailable'): LocalRuntimeDependencyStatus {
  return Object.freeze({
    schemaVersion: '1' as const,
    checkedAt: '2026-10-20T08:00:00.000Z',
    services: Object.freeze([
      Object.freeze({
        id: 'alpha_web' as const,
        label: 'Alpha Web',
        status: 'ready' as const,
        endpoint: 'https://127.0.0.1:3444',
        optional: false,
      }),
      Object.freeze({
        id: 'anythingllm' as const,
        label: 'AnythingLLM',
        status: 'ready' as const,
        endpoint: 'http://127.0.0.1:3001',
        optional: true,
      }),
      Object.freeze({
        id: 'docling' as const,
        label: 'Docling',
        status: doclingStatus,
        endpoint: 'http://127.0.0.1:5002',
        optional: true,
      }),
    ]),
  });
}

function stateWithSelectedParser(
  selectedDocumentParser: 'local_pipeline' | 'docling_local' | 'qwen_ocr',
  qwenAvailable = true,
): LocalAlphaProviderPublicState {
  const state = providerState();
  return Object.freeze({
    ...state,
    selectedProvider: qwenAvailable ? state.selectedProvider : null,
    providers: Object.freeze(
      state.providers.map((entry) =>
        entry.id === 'qwen'
          ? Object.freeze({
              ...entry,
              configured: qwenAvailable,
              selected: qwenAvailable,
              retention: qwenAvailable ? entry.retention : null,
              workspaceId: qwenAvailable ? entry.workspaceId : null,
            })
          : entry,
      ),
    ),
    selectedDocumentParser,
    documentParsers: Object.freeze(
      state.documentParsers.map((parser) =>
        Object.freeze({
          ...parser,
          selected: parser.id === selectedDocumentParser,
          ...(parser.id === 'qwen_ocr' ? { available: qwenAvailable } : {}),
        }),
      ),
    ),
  });
}

function conversationBinding(
  providerId: LocalAlphaQualityRunBinding['providerId'] = 'qwen',
  model = 'qwen-plus',
): LocalAlphaQualityRunBinding {
  return Object.freeze({ providerId, model });
}

function providerState(): LocalAlphaProviderPublicState {
  return Object.freeze({
    selectedProvider: 'qwen',
    selectedDocumentParser: 'qwen_ocr',
    canManage: false,
    persistence: 'local_private_file',
    providers: Object.freeze([
      provider('openai', false, 'gpt-5-mini'),
      provider('minimax', false, 'MiniMax-M2.1'),
      provider('qwen', true, 'qwen-plus-private-test', 'private-workspace'),
      provider('glm', false, 'glm-4.6'),
      provider('kimi', false, 'kimi-k2.5'),
    ]),
    documentParsers: Object.freeze([
      Object.freeze({
        id: 'local_pipeline' as const,
        label: '本地 OCR + 语义理解',
        selected: false,
        available: true,
        providerId: null,
        model: null,
        execution: 'local' as const,
        sourceLeavesDevice: false,
      }),
      Object.freeze({
        id: 'docling_local' as const,
        label: '本地 Docling 文档解析',
        selected: false,
        available: true,
        providerId: 'docling' as const,
        model: 'docling-standard-pipeline',
        execution: 'local' as const,
        sourceLeavesDevice: false,
      }),
      Object.freeze({
        id: 'qwen_ocr' as const,
        label: 'Qwen OCR 文档解析',
        selected: true,
        available: true,
        providerId: 'qwen' as const,
        model: 'qwen3.5-ocr',
        execution: 'cloud' as const,
        sourceLeavesDevice: true,
      }),
    ]),
  });
}

function provider(
  id: 'openai' | 'minimax' | 'qwen' | 'glm' | 'kimi',
  selected: boolean,
  model: string,
  workspaceId: string | null = null,
) {
  return Object.freeze({
    id,
    label: id,
    configured: selected,
    selected,
    model,
    defaultModel: model,
    modelEditable: id !== 'openai',
    workspaceRequired: id === 'qwen',
    retention: selected ? ('none' as const) : null,
    workspaceId,
  });
}

function providerTurn(): LocalPilotTurn {
  return Object.freeze({
    turnId: '018f2b6c-7a00-7000-8000-555555555555',
    requestId: '018f2b6c-7a00-7000-8000-444444444444',
    householdId: '018f2b6c-7a00-7000-8000-111111111111',
    memberId: '018f2b6c-7a00-7000-8000-222222222222',
    visibility: 'member_private',
    conversationId: '018f2b6c-7a00-7000-8000-666666666666',
    request: '宝宝最近怎么样',
    reply: 'private model answer',
    replySource: 'provider',
    providerMetadata: Object.freeze({
      provider: 'qwen',
      model: 'qwen-plus',
      version: '2026-09',
      region: 'cn-beijing',
      retention: 'synthetic-retention-secret-do-not-echo',
      latencyMs: 845,
      inputUnits: 521,
      outputUnits: 73,
      correlationId: 'provider-correlation-secret',
      upstreamRequestId: 'upstream-private-id',
    }),
    childProfileVersionUsed: 4,
    asq3ReportContext: Object.freeze({
      reportId: 'asq-private-id',
      version: 2,
      usedForGeneration: true,
    }),
    healthExamContext: Object.freeze({
      examId: 'health-private-id',
      version: 3,
      usedForGeneration: true,
    }),
    growthJournalContext: Object.freeze({
      status: 'retrieved',
      usedForGeneration: true,
      sources: Object.freeze([
        Object.freeze({
          journalId: 'journal-private-id',
          version: 2,
          observedOn: '2026-10-01',
          interestsCount: 2,
          hasRoutineNotes: true,
        }),
      ]),
    }),
    childResourceContext: Object.freeze({
      intent: 'mixed_progress',
      status: 'retrieved',
      usedForGeneration: true,
      selectionOrigin: 'text_selection',
      target: null,
      sources: Object.freeze([
        Object.freeze({
          kind: 'toy',
          resourceId: 'toy-private-id',
          version: 2,
          label: '小火车',
          events: Object.freeze([
            Object.freeze({ eventId: 'event-private-1', version: 1, occurredOn: '2026-10-01' }),
            Object.freeze({ eventId: 'event-private-2', version: 1, occurredOn: '2026-10-02' }),
          ]),
        }),
        Object.freeze({
          kind: 'book',
          resourceId: 'book-private-id',
          version: 1,
          label: '私密绘本',
          events: Object.freeze([
            Object.freeze({ eventId: 'event-private-3', version: 1, occurredOn: '2026-10-03' }),
          ]),
        }),
      ]),
    }),
    feedback: null,
    feedbackReason: null,
    feedbackAt: null,
    createdAt: '2026-10-20T08:01:00.000Z',
  });
}
