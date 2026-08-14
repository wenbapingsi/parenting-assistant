import { z } from 'zod';
import { describe, expect, it } from 'vitest';

import {
  MockGenerationProvider,
  PolicyEnforcedGenerationProvider,
  ProviderPolicyError,
  type GenerationProvider,
} from './index.js';

const responseSchema = z.object({ answer: z.string().min(1) });

const request = {
  schema: responseSchema,
  systemInstructions: 'synthetic instructions',
  userInput: 'synthetic input',
  context: {},
  classification: 'synthetic' as const,
  correlationId: 'cor_12345678',
  timeoutMs: 50,
};

describe('generation providers', () => {
  it('validates structured output', async () => {
    const provider = new MockGenerationProvider(() => ({ answer: '可执行回答' }));
    await expect(provider.generateStructured(request)).resolves.toMatchObject({
      value: { answer: '可执行回答' },
      metadata: { provider: 'mock', retention: 'none' },
    });
  });

  it('rejects invalid output', async () => {
    const provider = new MockGenerationProvider(() => ({ answer: '' }));
    await expect(provider.generateStructured(request)).rejects.toMatchObject({
      code: 'PROVIDER_INVALID_OUTPUT',
    });
  });

  it('blocks sensitive data for unapproved providers', async () => {
    const unapproved: GenerationProvider = {
      provider: 'external-test',
      approvedForSensitiveData: false,
      generateStructured: async <T>() => ({
        value: { answer: 'never reached' } as T,
        metadata: {
          provider: 'external-test',
          model: 'test',
          version: '1',
          region: 'unknown',
          retention: 'unknown',
          latencyMs: 0,
          correlationId: 'cor_12345678',
        },
      }),
    };
    const provider = new PolicyEnforcedGenerationProvider(unapproved);

    await expect(
      provider.generateStructured({ ...request, classification: 'family_sensitive' }),
    ).rejects.toBeInstanceOf(ProviderPolicyError);
  });

  it('applies a bounded timeout', async () => {
    const provider = new MockGenerationProvider(
      () => new Promise((resolve) => setTimeout(() => resolve({ answer: 'late' }), 100)),
    );

    await expect(provider.generateStructured({ ...request, timeoutMs: 5 })).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
    });
  });
});
