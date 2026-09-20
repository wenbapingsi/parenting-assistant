import { z } from 'zod';

import type { OcrProvider } from './media.js';
import { ProviderOperationError } from './provider-errors.js';

export const OCR_PROVIDER_SELECTIONS = ['local', 'aliyun'] as const;
export type OcrProviderSelection = (typeof OCR_PROVIDER_SELECTIONS)[number];
export const DEFAULT_OCR_PROVIDER_SELECTION: OcrProviderSelection = 'local';

export type OcrProviderRegistry = Readonly<{
  local: OcrProvider;
  aliyun?: OcrProvider;
}>;

/** Selects exactly one configured provider. It deliberately never falls back across the device boundary. */
export function selectOcrProvider(selection: unknown, providers: OcrProviderRegistry): OcrProvider {
  const parsed = z
    .enum(OCR_PROVIDER_SELECTIONS)
    .safeParse(selection ?? DEFAULT_OCR_PROVIDER_SELECTION);
  if (!parsed.success) throw invalidSelection();

  const provider = parsed.data === 'local' ? providers.local : providers.aliyun;
  if (!provider) {
    throw new ProviderOperationError(
      'PROVIDER_CAPABILITY_UNAVAILABLE',
      'Selected OCR provider is not configured',
      false,
    );
  }
  if (provider.capabilities.execution !== (parsed.data === 'local' ? 'local' : 'cloud')) {
    throw invalidSelection();
  }
  return provider;
}

function invalidSelection(): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_CONFIGURATION_INVALID',
    'OCR provider selection is invalid',
    false,
  );
}
