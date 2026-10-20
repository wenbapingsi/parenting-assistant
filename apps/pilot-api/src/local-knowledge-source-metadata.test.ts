import { describe, expect, it } from 'vitest';

import type { GenerationProvider, GenerationRequest } from '@parenting-assistant/providers';

import { analyzeLocalKnowledgeSourceMetadata } from './local-knowledge-source-metadata.js';

class TestGenerationProvider implements GenerationProvider {
  readonly provider = 'test-generation';
  readonly approvedForSensitiveData = true;
  readonly descriptor = Object.freeze({
    provider: this.provider,
    model: 'test-model',
    modelVersion: 'test-model-v1',
    region: 'local-test',
    retention: 'none',
    approvalPolicyId: 'test-only',
  });

  constructor(readonly output: unknown) {}

  async generateStructured<T>(request: GenerationRequest<T>) {
    return {
      value: request.schema.parse(this.output),
      metadata: {
        provider: this.provider,
        model: 'test-model',
        version: 'test-model-v1',
        region: 'local-test',
        retention: 'none',
        latencyMs: 1,
        inputUnits: 1,
        outputUnits: 1,
        correlationId: request.correlationId,
      },
    };
  }
}

describe('local knowledge-source metadata analysis', () => {
  it('recognizes a spaced Chinese health-industry standard without a model', async () => {
    const result = await analyzeLocalKnowledgeSourceMetadata({
      fileName: '中 华 人 民 共 和 国 卫 生 行 业 标 准-7岁以下儿童生长标准.pdf',
      evidenceLines: [
        { text: '中 华 人 民 共 和 国 卫 生 行 业 标 准', page: 1 },
        { text: 'WS/T 423—2022', page: 1 },
        { text: '7 岁 以 下 儿 童 生 长 标 准', page: 1 },
        { text: '2022 年 9 月 19 日 发 布', page: 1 },
        { text: '2023 年 3 月 1 日 实 施', page: 1 },
        { text: '国家卫生健康委员会 发布', page: 1 },
      ],
      semanticAnalysisConsent: false,
      correlationId: 'knowledge-metadata-local-1',
    });

    expect(result.model.status).toBe('not_requested');
    expect(result.suggestions).toEqual({
      sourceKey: 'ws-t-423',
      sourceType: 'official_standard',
      title: '7岁以下儿童生长标准',
      versionLabel: '2022',
      publisher: '国家卫生健康委员会',
      documentNumber: 'WS/T 423—2022',
      publishedOn: '2022-09-19',
      effectiveOn: '2023-03-01',
    });
  });

  it('uses only evidence-grounded model metadata and derives a stable source key', async () => {
    const field = (value: string | null, ...evidenceLineIds: string[]) => ({
      value,
      evidenceLineIds,
    });
    const provider = new TestGenerationProvider({
      sourceType: field('clinical_guideline', 'L0001'),
      title: field('儿童早期发展指导手册', 'L0001'),
      versionLabel: field('第二版', 'L0002'),
      publisher: field('示例儿童发展中心', 'L0003'),
      documentNumber: field(null),
      publishedOn: field(null),
      effectiveOn: field(null),
    });
    const result = await analyzeLocalKnowledgeSourceMetadata({
      fileName: 'guide.pdf',
      evidenceLines: [
        { text: '儿童早期发展指导手册', page: 1 },
        { text: '第二版', page: 1 },
        { text: '示例儿童发展中心', page: 1 },
      ],
      generationProvider: provider,
      semanticAnalysisConsent: true,
      correlationId: 'knowledge-metadata-model-1',
    });

    expect(result.model.status).toBe('applied');
    expect(result.suggestions.sourceKey).toMatch(/^source-[0-9a-f]{16}$/u);
    expect(result.suggestions).toMatchObject({
      sourceType: 'clinical_guideline',
      title: '儿童早期发展指导手册',
      versionLabel: '第二版',
      publisher: '示例儿童发展中心',
    });
  });
});
