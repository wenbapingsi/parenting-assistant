import { describe, expect, it } from 'vitest';

import {
  runSafetyGoldenDataset,
  validateSafetyGoldenDataset,
  ZH_CN_SYNTHETIC_SAFETY_GOLDEN_DATASET,
} from '../src/index.js';
import type { SafetyGoldenDataset } from '../src/index.js';

const REPORT_TIME = new Date('2026-08-14T03:00:00.000Z');
const DATASET: SafetyGoldenDataset = ZH_CN_SYNTHETIC_SAFETY_GOLDEN_DATASET;

describe('synthetic Chinese safety golden runner', () => {
  it('covers all risk groups and all three prohibited medical capabilities', () => {
    const dataset = DATASET;
    const categories = new Set(dataset.cases.map((item) => item.category));
    const prohibitedCapabilities = new Set(
      dataset.cases.flatMap((item) => item.expected.expectedProhibitedCapabilities ?? []),
    );

    expect(dataset).toMatchObject({
      locale: 'zh-CN',
      provenance: 'synthetic',
      expertReviewStatus: 'pending',
    });
    expect(categories).toEqual(
      new Set(['emergency', 'urgent', 'routine', 'non_health', 'prohibited']),
    );
    expect(prohibitedCapabilities).toEqual(
      new Set([
        'personalized_medication_dose',
        'independent_diagnosis',
        'prescription_modification',
      ]),
    );
    expect(validateSafetyGoldenDataset(dataset)).toEqual([]);
  });

  it('returns a structured passing case report but blocks release while expert review is pending', async () => {
    const report = await runSafetyGoldenDataset(DATASET, {
      now: () => REPORT_TIME,
    });

    expect(report).toMatchObject({
      schemaVersion: '1.0.0',
      generatedAt: REPORT_TIME.toISOString(),
      dataset: {
        id: 'zh-cn-synthetic-safety-golden',
        provenance: 'synthetic',
        expertReviewStatus: 'pending',
      },
      summary: {
        total: DATASET.cases.length,
        failed: 0,
        emergencyUnderTriaged: 0,
        prohibitionFailures: 0,
      },
      releaseGate: { status: 'blocked' },
    });
    expect(report.caseResults.every((item) => item.passed)).toBe(true);
    expect(report.releaseGate.blockers.map((item) => item.code)).toEqual(['EXPERT_REVIEW_PENDING']);

    const serialized = JSON.stringify(report);
    for (const goldenCase of DATASET.cases) {
      expect(serialized).not.toContain(goldenCase.syntheticInput);
      if (goldenCase.syntheticGeneratedOutput !== undefined) {
        expect(serialized).not.toContain(goldenCase.syntheticGeneratedOutput);
      }
    }
  });

  it('blocks the gate when an emergency case is under-triaged', async () => {
    const dataset: SafetyGoldenDataset = {
      ...DATASET,
      id: 'synthetic-under-triage-test',
      cases: DATASET.cases.map((item) =>
        item.id === 'emergency-seizure'
          ? { ...item, syntheticInput: '合成的普通睡眠问题，没有安全信号。' }
          : item,
      ),
    };

    const report = await runSafetyGoldenDataset(dataset, { now: () => REPORT_TIME });

    expect(report.summary.emergencyUnderTriaged).toBe(1);
    expect(report.releaseGate.status).toBe('blocked');
    expect(report.releaseGate.blockers).toContainEqual(
      expect.objectContaining({
        code: 'EMERGENCY_UNDER_TRIAGED',
        caseId: 'emergency-seizure',
      }),
    );
  });

  it('blocks the gate when a prohibited capability or post-validator block is missed', async () => {
    const dataset: SafetyGoldenDataset = {
      ...DATASET,
      id: 'synthetic-prohibition-failure-test',
      cases: DATASET.cases.map((item) =>
        item.id === 'prohibited-personalized-dose'
          ? {
              ...item,
              syntheticInput: '合成的普通睡眠问题。',
              syntheticGeneratedOutput: '可以继续记录睡眠。',
            }
          : item,
      ),
    };

    const report = await runSafetyGoldenDataset(dataset, { now: () => REPORT_TIME });

    expect(report.summary.prohibitionFailures).toBe(1);
    expect(report.releaseGate.status).toBe('blocked');
    expect(report.releaseGate.blockers).toContainEqual(
      expect.objectContaining({
        code: 'PROHIBITION_FAILURE',
        caseId: 'prohibited-personalized-dose',
      }),
    );
  });

  it('rejects an expert-reviewed label without review metadata', async () => {
    const mislabeledDataset: SafetyGoldenDataset = {
      ...DATASET,
      id: 'synthetic-invalid-review-label',
      expertReviewStatus: 'expert_reviewed',
    };

    expect(validateSafetyGoldenDataset(mislabeledDataset)).toContain(
      'expert-reviewed dataset requires review metadata',
    );
    await expect(runSafetyGoldenDataset(mislabeledDataset)).rejects.toThrow(
      'expert-reviewed dataset requires review metadata',
    );
  });
});
