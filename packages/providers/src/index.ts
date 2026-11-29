import type { z } from 'zod';

export * from './aliyun-nls.js';
export * from './aliyun-ocr.js';
export * from './anythingllm-knowledge.js';
export * from './anythingllm-knowledge-documents.js';
export * from './catalog-lookup.js';
export * from './docling-raw-document.js';
export * from './document-parsing.js';
export * from './knowledge-retrieval.js';
export * from './google-books-book-catalog.js';
export * from './mainland-openai-compatible.js';
export * from './macos-vision-ocr.js';
export * from './media.js';
export * from './ocr-selection.js';
export * from './openai-responses.js';
export * from './open-library-book-catalog.js';
export * from './provider-errors.js';
export * from './qwen-document-ocr.js';
export * from './qwen-resource-photo-understanding.js';
export * from './qwen-web-catalog.js';
export * from './ragflow-knowledge.js';
export * from './raw-document.js';
export * from './resource-photo-understanding.js';

export type DataClassification = 'synthetic' | 'family_sensitive';

export type GenerationProviderDescriptor = Readonly<{
  provider: string;
  model: string;
  modelVersion: string;
  region: string;
  retention: string;
  approvalPolicyId: string;
}>;

export type ProviderMetadata = Readonly<{
  provider: string;
  model: string;
  version: string;
  region: string;
  retention: string;
  latencyMs: number;
  inputUnits?: number;
  outputUnits?: number;
  correlationId: string;
  upstreamRequestId?: string;
}>;

export type GenerationRequest<T> = Readonly<{
  schema: z.ZodType<T>;
  systemInstructions: string;
  userInput: string;
  context: Readonly<Record<string, unknown>>;
  classification: DataClassification;
  correlationId: string;
  timeoutMs: number;
  requestId?: string;
  schemaName?: string;
  schemaVersion?: string;
  promptTemplateVersion?: string;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  /** Only an eligible read-only caller supplies this hook. The text still needs its safety check. */
  onConclusionCandidate?: (conclusion: string, signal: AbortSignal) => Promise<void>;
}>;

export type GenerationResult<T> = Readonly<{
  value: T;
  metadata: ProviderMetadata;
}>;

export interface GenerationProvider {
  readonly provider: string;
  readonly approvedForSensitiveData: boolean;
  readonly descriptor?: GenerationProviderDescriptor | undefined;
  readonly supportsConclusionPreview?: boolean | undefined;
  generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>>;
}

export class ProviderPolicyError extends Error {
  readonly code: 'PROVIDER_REGION_NOT_APPROVED' | 'PROVIDER_INVALID_OUTPUT' | 'PROVIDER_TIMEOUT';

  constructor(
    code: 'PROVIDER_REGION_NOT_APPROVED' | 'PROVIDER_INVALID_OUTPUT' | 'PROVIDER_TIMEOUT',
    message: string,
  ) {
    super(message);
    this.name = 'ProviderPolicyError';
    this.code = code;
  }
}

export type MockGenerator = (request: Omit<GenerationRequest<unknown>, 'schema'>) => unknown;

export class MockGenerationProvider implements GenerationProvider {
  readonly provider = 'mock';
  readonly approvedForSensitiveData = true;
  readonly descriptor: GenerationProviderDescriptor = Object.freeze({
    provider: this.provider,
    model: 'deterministic-fixture',
    modelVersion: '1',
    region: 'local',
    retention: 'none',
    approvalPolicyId: 'local-deterministic-fixture-v1',
  });

  constructor(private readonly generator: MockGenerator) {}

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    const startedAt = Date.now();
    const { schema, ...generatorRequest } = request;
    void schema;
    const value = await runWithTimeout(
      Promise.resolve(this.generator(generatorRequest)),
      request.timeoutMs,
    );
    const parsed = request.schema.safeParse(value);
    if (!parsed.success) {
      throw new ProviderPolicyError(
        'PROVIDER_INVALID_OUTPUT',
        'Provider output failed schema validation',
      );
    }

    return {
      value: parsed.data,
      metadata: {
        provider: this.provider,
        model: 'deterministic-fixture',
        version: '1',
        region: 'local',
        retention: 'none',
        latencyMs: Date.now() - startedAt,
        correlationId: request.correlationId,
      },
    };
  }
}

export class PolicyEnforcedGenerationProvider implements GenerationProvider {
  get provider(): string {
    return this.delegate.provider;
  }

  get approvedForSensitiveData(): boolean {
    return this.delegate.approvedForSensitiveData;
  }

  get descriptor(): GenerationProviderDescriptor | undefined {
    return this.delegate.descriptor;
  }

  get supportsConclusionPreview(): boolean {
    return this.delegate.supportsConclusionPreview === true;
  }

  constructor(private readonly delegate: GenerationProvider) {}

  async generateStructured<T>(request: GenerationRequest<T>): Promise<GenerationResult<T>> {
    if (request.classification === 'family_sensitive' && !this.delegate.approvedForSensitiveData) {
      throw new ProviderPolicyError(
        'PROVIDER_REGION_NOT_APPROVED',
        'Provider is not approved for family-sensitive data',
      );
    }
    return this.delegate.generateStructured(request);
  }
}

export async function runWithTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ProviderPolicyError('PROVIDER_TIMEOUT', 'Provider operation timed out'));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
