import { describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_OCR_PROVIDER_SELECTION,
  ProviderOperationError,
  selectOcrProvider,
  type OcrProvider,
  type OcrProviderCapabilities,
} from './index.js';

function fixtureProvider(
  provider: string,
  execution: OcrProviderCapabilities['execution'],
): OcrProvider {
  return {
    provider,
    approvedForSensitiveData: true,
    capabilities: {
      execution,
      supportedMimeTypes: ['image/jpeg'],
      maxInputBytes: 1_024,
      maxPages: 1,
      coordinateSpace: execution === 'local' ? 'normalized-top-left' : 'pixel-top-left',
      requiresCredentials: execution === 'cloud',
      sourceLeavesDevice: execution === 'cloud',
    },
    recognize: vi.fn(),
  };
}

describe('OCR provider selection', () => {
  it('defaults explicitly to local and supports an explicit cloud choice', () => {
    const local = fixtureProvider('local-fixture', 'local');
    const aliyun = fixtureProvider('aliyun-fixture', 'cloud');

    expect(DEFAULT_OCR_PROVIDER_SELECTION).toBe('local');
    expect(selectOcrProvider(undefined, { local, aliyun })).toBe(local);
    expect(selectOcrProvider('local', { local, aliyun })).toBe(local);
    expect(selectOcrProvider('aliyun', { local, aliyun })).toBe(aliyun);
  });

  it('fails closed instead of falling back when cloud is selected but absent', () => {
    const local = fixtureProvider('local-fixture', 'local');

    const error = captureError(() => selectOcrProvider('aliyun', { local }));
    expect(error).toBeInstanceOf(ProviderOperationError);
    expect(error).toMatchObject({ code: 'PROVIDER_CAPABILITY_UNAVAILABLE', retryable: false });
  });

  it('rejects unknown selections and mislabeled execution boundaries', () => {
    const local = fixtureProvider('local-fixture', 'local');
    const cloud = fixtureProvider('cloud-fixture', 'cloud');

    const unknownSelection = captureError(() => selectOcrProvider('automatic', { local }));
    const mislabeledBoundary = captureError(() => selectOcrProvider('local', { local: cloud }));
    expect(unknownSelection).toBeInstanceOf(ProviderOperationError);
    expect(unknownSelection).toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
    expect(mislabeledBoundary).toBeInstanceOf(ProviderOperationError);
    expect(mislabeledBoundary).toMatchObject({
      code: 'PROVIDER_CONFIGURATION_INVALID',
      retryable: false,
    });
  });
});

function captureError(operation: () => unknown): unknown {
  try {
    operation();
  } catch (error) {
    return error;
  }
  throw new Error('Expected operation to fail');
}
