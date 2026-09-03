import { describe, expect, it } from 'vitest';

import {
  AgentDecisionSchema,
  AgentGenerationRequestedEventSchema,
  AdvisoryGenerationOutputSchema,
  AssistRequestSchema,
  AssistResponseSchema,
  ReadOnlyGenerationOutputSchema,
} from '../src/index.js';

const CORRELATION_ID = '01890f3e-6b4a-7cc1-98c8-31a2f48c0123';
const HOUSEHOLD_ID = '01890f3e-6b4a-7cc1-88c8-31a2f48c0456';
const MEMBER_ID = '01890f3e-6b4a-7cc1-a8c8-31a2f48c0789';
const SOURCE_ID = '01890f3e-6b4a-7cc1-b8c8-31a2f48c0999';

const minimalDecision = {
  schemaVersion: '1',
  intent: 'consultation',
  riskLevel: 'non_health',
  answer: {
    conclusion: '可以从今天开始建立简短、稳定的刷牙流程。',
    actions: ['使用儿童软毛牙刷'],
    observe: [],
  },
  citations: [],
  proposedRecords: [],
  proposedReviewItems: [],
} as const;

describe('durable generation event contract', () => {
  it('keeps queue events ID-only', () => {
    const event = {
      id: '01890f3e-6b4a-7cc1-98c8-31a2f48c0123',
      type: 'agent.generation.requested.v1',
      payload: { generationRunId: '01890f3e-6b4a-7cc1-88c8-31a2f48c0456' },
    } as const;

    expect(AgentGenerationRequestedEventSchema.parse(event)).toEqual(event);
    expect(
      AgentGenerationRequestedEventSchema.safeParse({
        ...event,
        payload: { ...event.payload, prompt: 'sensitive text' },
      }).success,
    ).toBe(false);
  });
});

describe('advisory generation wire contract', () => {
  it('requires a fully explicit non-health answer and exposes no mutation fields', () => {
    const output = {
      schemaVersion: '1',
      intent: 'consultation',
      riskLevel: 'non_health',
      answer: {
        conclusion: '可以先建立固定、简短的睡前流程。',
        explanation: null,
        actions: ['每天在相近时间开始'],
        observe: [],
        escalation: null,
      },
    } as const;

    expect(AdvisoryGenerationOutputSchema.parse(output)).toEqual(output);
    expect(
      AdvisoryGenerationOutputSchema.safeParse({
        ...output,
        proposedRecords: [{ content: 'not allowed' }],
      }).success,
    ).toBe(false);
    expect(
      AdvisoryGenerationOutputSchema.safeParse({
        ...output,
        answer: { ...output.answer, explanation: undefined },
      }).success,
    ).toBe(false);
  });
});

describe('interactive read-only generation wire contract', () => {
  it('supports bounded advisory intents but exposes no mutation fields', () => {
    const output = {
      schemaVersion: '1',
      intent: 'emotional_support',
      riskLevel: 'non_health',
      answer: {
        conclusion: '先停一下，给自己两分钟喘口气。',
        explanation: null,
        actions: ['请伴侣暂时接手'],
        observe: [],
        escalation: null,
      },
    } as const;

    expect(ReadOnlyGenerationOutputSchema.parse(output)).toEqual(output);
    expect(
      ReadOnlyGenerationOutputSchema.safeParse({
        ...output,
        proposedRecords: [{ content: '不应当出现' }],
      }).success,
    ).toBe(false);
  });
});

describe('AgentDecision contract', () => {
  it('accepts a bounded answer and proposal set', () => {
    const decision = {
      ...minimalDecision,
      citations: [{ sourceId: SOURCE_ID, locator: 'p.12', claimKeys: ['brushing.age'] }],
      proposedRecords: [
        {
          recordType: 'daily_event',
          content: { text: '今天开始刷牙' },
          visibility: 'household_shared',
          confirmationPolicy: 'auto_apply',
          citationSourceIds: [SOURCE_ID],
        },
      ],
    } as const;
    expect(AgentDecisionSchema.safeParse(decision).success).toBe(true);
  });

  it('rejects unversioned, extended, or ungrounded model output', () => {
    const { schemaVersion, ...unversioned } = minimalDecision;
    expect(schemaVersion).toBe('1');
    expect(AgentDecisionSchema.safeParse(unversioned).success).toBe(false);
    expect(AgentDecisionSchema.safeParse({ ...minimalDecision, toolCall: 'raw_sql' }).success).toBe(
      false,
    );
    expect(
      AgentDecisionSchema.safeParse({
        ...minimalDecision,
        proposedRecords: [
          {
            recordType: 'child_fact',
            content: { allergy: '虾' },
            visibility: 'household_shared',
            confirmationPolicy: 'family_steward_review',
            citationSourceIds: [SOURCE_ID],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('rejects malformed citations, non-JSON payloads, and unsafe plan confirmation', () => {
    expect(
      AgentDecisionSchema.safeParse({
        ...minimalDecision,
        citations: [{ sourceId: SOURCE_ID, claimKeys: [] }],
      }).success,
    ).toBe(false);
    expect(
      AgentDecisionSchema.safeParse({
        ...minimalDecision,
        proposedRecords: [
          {
            recordType: 'daily_event',
            content: { missing: undefined },
            visibility: 'household_shared',
            confirmationPolicy: 'auto_apply',
            citationSourceIds: [],
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      AgentDecisionSchema.safeParse({
        ...minimalDecision,
        proposedPlan: {
          title: '重要照护计划',
          steps: ['执行第一步'],
          important: true,
          visibility: 'household_shared',
          confirmationPolicy: 'auto_apply',
          citationSourceIds: [],
        },
      }).success,
    ).toBe(false);
  });
});

describe('assist API contracts', () => {
  const request = {
    schemaVersion: '1',
    correlationId: CORRELATION_ID,
    householdId: HOUSEHOLD_ID,
    memberId: MEMBER_ID,
    input: { text: '宝宝多大可以开始刷牙？' },
  } as const;

  it('strictly parses a request', () => {
    expect(AssistRequestSchema.safeParse(request).success).toBe(true);
    expect(AssistRequestSchema.safeParse({ ...request, role: 'system_admin' }).success).toBe(false);
    expect(AssistRequestSchema.safeParse({ ...request, input: { text: '' } }).success).toBe(false);
  });

  it('parses success and rejects mismatched error correlation IDs', () => {
    expect(
      AssistResponseSchema.safeParse({
        schemaVersion: '1',
        correlationId: CORRELATION_ID,
        ok: true,
        decision: minimalDecision,
      }).success,
    ).toBe(true);
    expect(
      AssistResponseSchema.safeParse({
        schemaVersion: '1',
        correlationId: CORRELATION_ID,
        ok: false,
        error: {
          code: 'invalid_request',
          message: 'Invalid',
          correlationId: HOUSEHOLD_ID,
        },
      }).success,
    ).toBe(false);
  });
});
