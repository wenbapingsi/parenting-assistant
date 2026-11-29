import {
  ProviderOperationError,
  type OcrMimeType,
  type OcrProvider,
  type RawDocumentProvider,
} from '@parenting-assistant/providers';
import { LocalRawDocumentAnalysisError } from '../local-raw-document-analysis.js';
import { strictObjectSchema } from '../http/schema.js';

import {
  type DocumentParserFailureCode,
  LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
} from './document-input.js';

export const LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/jpeg',
  'image/png',
] as const satisfies readonly OcrMimeType[]);

export function documentParserFailureCode(error: unknown): DocumentParserFailureCode {
  return error instanceof ProviderOperationError ? error.code : 'PROVIDER_FAILURE_UNKNOWN';
}

export function rawDocumentParserFailureCode(error: unknown): DocumentParserFailureCode {
  if (error instanceof ProviderOperationError) return error.code;
  if (error instanceof LocalRawDocumentAnalysisError) return 'PROVIDER_INVALID_OUTPUT';
  return 'PROVIDER_FAILURE_UNKNOWN';
}

export function publicLocalRawDocumentProvider(provider: RawDocumentProvider): Readonly<{
  provider: Readonly<{
    id: string;
    label: string;
    execution: 'local';
    sourceLeavesDevice: false;
  }>;
  capabilities: Readonly<{
    supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
    maxInputBytes: number;
    maxPages: number;
  }>;
}> {
  const supportedMimeTypes = LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.filter((mimeType) =>
    provider.capabilities.supportedMimeTypes.includes(mimeType),
  );
  if (
    !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
    provider.capabilities.execution !== 'local' ||
    provider.capabilities.sourceLeavesDevice ||
    supportedMimeTypes.length < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxInputBytes) ||
    provider.capabilities.maxInputBytes < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxPages) ||
    provider.capabilities.maxPages < 1
  ) {
    throw new TypeError('Local raw document composition is invalid');
  }
  return Object.freeze({
    provider: Object.freeze({
      id: provider.provider,
      label: '本地 Docling 文档解析',
      execution: 'local' as const,
      sourceLeavesDevice: false as const,
    }),
    capabilities: Object.freeze({
      supportedMimeTypes: Object.freeze(supportedMimeTypes),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        provider.capabilities.maxInputBytes,
      ),
      maxPages: provider.capabilities.maxPages,
    }),
  });
}

export function publicLocalAsq3OcrProvider(provider: OcrProvider): Readonly<{
  provider: Readonly<{
    id: string;
    label: string;
    execution: 'local' | 'cloud';
    sourceLeavesDevice: boolean;
  }>;
  capabilities: Readonly<{
    supportedMimeTypes: readonly (typeof LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES)[number][];
    maxInputBytes: number;
    maxPages: number;
  }>;
}> {
  const supportedMimeTypes = LOCAL_PILOT_ASQ3_OCR_SOURCE_MIME_TYPES.filter((mimeType) =>
    provider.capabilities.supportedMimeTypes.includes(mimeType),
  );
  if (
    !/^[a-z][a-z0-9-]{1,63}$/u.test(provider.provider) ||
    supportedMimeTypes.length < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxInputBytes) ||
    provider.capabilities.maxInputBytes < 1 ||
    !Number.isSafeInteger(provider.capabilities.maxPages) ||
    provider.capabilities.maxPages < 1
  ) {
    throw new TypeError('Local OCR composition is invalid');
  }
  const execution = provider.capabilities.execution;
  return Object.freeze({
    provider: Object.freeze({
      id: provider.provider,
      label:
        provider.provider === 'macos-vision-ocr'
          ? '本地 OCR（macOS Vision）'
          : provider.provider === 'aliyun-ocr'
            ? '阿里云 OCR'
            : execution === 'local'
              ? '本地 OCR'
              : '云端 OCR',
      execution,
      sourceLeavesDevice: provider.capabilities.sourceLeavesDevice,
    }),
    capabilities: Object.freeze({
      supportedMimeTypes: Object.freeze(supportedMimeTypes),
      maxInputBytes: Math.min(
        LOCAL_PILOT_ASQ3_SOURCE_MAX_BYTES,
        provider.capabilities.maxInputBytes,
      ),
      maxPages: provider.capabilities.maxPages,
    }),
  });
}

export const asq3OcrProviderResponseSchema = strictObjectSchema(
  ['id', 'label', 'execution', 'sourceLeavesDevice'],
  {
    id: { type: 'string' },
    label: { type: 'string' },
    execution: { type: 'string', enum: ['local', 'cloud'] },
    sourceLeavesDevice: { type: 'boolean' },
  },
);
