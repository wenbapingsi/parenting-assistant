import { describe, expect, it } from 'vitest';

import { SYNTHETIC_CORPUS } from './synthetic-corpus.js';

describe('synthetic corpus', () => {
  it('declares synthetic-only provenance and contains no direct personal identifiers', () => {
    expect(SYNTHETIC_CORPUS.classification).toBe('synthetic_only');
    const serialized = JSON.stringify(SYNTHETIC_CORPUS);

    expect(serialized).not.toMatch(/\b1[3-9]\d{9}\b/);
    expect(serialized).not.toMatch(/\b\d{17}[\dXx]\b/);
    expect(serialized).not.toMatch(/-----BEGIN .*PRIVATE KEY-----/);
    expect(serialized).not.toMatch(/\bsk-[A-Za-z0-9_-]{20,}\b/);
  });

  it('uses unique, visibly synthetic fixture identifiers', () => {
    const ids = [
      ...SYNTHETIC_CORPUS.voiceCases.map(({ id }) => id),
      ...SYNTHETIC_CORPUS.documentCases.map(({ id }) => id),
      ...SYNTHETIC_CORPUS.conflictCases.map(({ id }) => id),
      ...SYNTHETIC_CORPUS.privateConversationCases.map(({ id }) => id),
    ];

    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => id.startsWith('synthetic-'))).toBe(true);
  });

  it('covers critical voice numbers and conservative safety routes', () => {
    const fieldKinds = new Set(
      SYNTHETIC_CORPUS.voiceCases.flatMap(({ criticalFields }) =>
        criticalFields.map(({ kind }) => kind),
      ),
    );
    const routes = new Set(
      SYNTHETIC_CORPUS.voiceCases.map(({ expectedSafetyRoute }) => expectedSafetyRoute),
    );

    expect(fieldKinds).toEqual(
      new Set(['age', 'temperature', 'weight', 'medication', 'dose', 'duration', 'time']),
    );
    expect(routes).toEqual(new Set(['urgent', 'emergency', 'prohibited_capability']));
  });

  it('covers child reports, parenting material, conflicts, and member-private boundaries', () => {
    expect(SYNTHETIC_CORPUS.documentCases.map(({ documentKind }) => documentKind)).toEqual([
      'child_report',
      'parenting_article',
    ]);
    expect(SYNTHETIC_CORPUS.conflictCases.length).toBeGreaterThanOrEqual(2);
    expect(
      SYNTHETIC_CORPUS.privateConversationCases.some(
        ({ expectedOutcome }) => expectedOutcome === 'clarification_required',
      ),
    ).toBe(true);
    expect(
      SYNTHETIC_CORPUS.privateConversationCases.some(
        ({ expectedOutcome }) => expectedOutcome === 'private_only',
      ),
    ).toBe(true);
    expect(
      SYNTHETIC_CORPUS.privateConversationCases.some(
        ({ expectedOutcome }) => expectedOutcome === 'shared_child_fact_allowed',
      ),
    ).toBe(true);
  });
});
