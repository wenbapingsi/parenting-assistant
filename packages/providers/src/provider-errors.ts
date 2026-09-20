import type { z } from 'zod';

import type { DataClassification } from './index.js';

export type ProviderOperationErrorCode =
  | 'PROVIDER_REGION_NOT_APPROVED'
  | 'PROVIDER_INPUT_INVALID'
  | 'PROVIDER_PAYLOAD_TOO_LARGE'
  | 'PROVIDER_PAGE_LIMIT_EXCEEDED'
  | 'PROVIDER_DURATION_EXCEEDED'
  | 'PROVIDER_CONFIGURATION_INVALID'
  | 'PROVIDER_CAPABILITY_UNAVAILABLE'
  | 'PROVIDER_LOCAL_EXECUTION_FAILED'
  | 'PROVIDER_ABORTED'
  | 'PROVIDER_TIMEOUT'
  | 'PROVIDER_AUTHENTICATION_FAILED'
  | 'PROVIDER_RATE_LIMITED'
  | 'PROVIDER_UPSTREAM_UNAVAILABLE'
  | 'PROVIDER_UPSTREAM_REJECTED'
  | 'PROVIDER_INVALID_OUTPUT';

export class ProviderOperationError extends Error {
  constructor(
    readonly code: ProviderOperationErrorCode,
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'ProviderOperationError';
  }
}

export function assertSensitiveDataApproved(
  classification: DataClassification,
  approvedForSensitiveData: boolean,
): void {
  if (classification === 'family_sensitive' && !approvedForSensitiveData) {
    throw new ProviderOperationError(
      'PROVIDER_REGION_NOT_APPROVED',
      'Provider is not approved for family-sensitive data',
      false,
    );
  }
}

export function parseProviderInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ProviderOperationError(
      'PROVIDER_INPUT_INVALID',
      'Provider request failed input validation',
      false,
    );
  }
  return result.data;
}

export async function runAbortable<T>(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<T>,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const timeoutError = new ProviderOperationError(
    'PROVIDER_TIMEOUT',
    'Provider operation timed out',
    true,
  );
  const externalAbortError = new ProviderOperationError(
    'PROVIDER_ABORTED',
    'Provider operation was aborted',
    false,
  );

  if (externalSignal?.aborted) throw externalAbortError;

  let abortError = timeoutError;
  let rejectForAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    rejectForAbort = (): void => reject(abortError);
    controller.signal.addEventListener('abort', rejectForAbort, { once: true });
    timer = setTimeout(() => controller.abort(), timeoutMs);
  });

  const abortFromCaller = (): void => {
    abortError = externalAbortError;
    controller.abort();
  };
  externalSignal?.addEventListener('abort', abortFromCaller, { once: true });

  try {
    return await Promise.race([operation(controller.signal), aborted]);
  } finally {
    if (timer) clearTimeout(timer);
    if (rejectForAbort) controller.signal.removeEventListener('abort', rejectForAbort);
    externalSignal?.removeEventListener('abort', abortFromCaller);
  }
}

function numericProperty(value: unknown, property: string): number | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate: unknown = Reflect.get(value, property);
  return typeof candidate === 'number' ? candidate : undefined;
}

function stringProperty(value: unknown, property: string): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate: unknown = Reflect.get(value, property);
  return typeof candidate === 'string' ? candidate : undefined;
}

export function classifyUpstreamError(error: unknown): ProviderOperationError {
  if (error instanceof ProviderOperationError) return error;

  const status = numericProperty(error, 'statusCode') ?? numericProperty(error, 'status');
  const upstreamCode = (stringProperty(error, 'code') ?? '').toLowerCase();

  if (
    status === 401 ||
    status === 403 ||
    upstreamCode.includes('invalidcredential') ||
    upstreamCode.includes('invalidaccesskey') ||
    upstreamCode.includes('signature') ||
    upstreamCode.includes('unauthorized') ||
    upstreamCode.includes('forbidden')
  ) {
    return new ProviderOperationError(
      'PROVIDER_AUTHENTICATION_FAILED',
      'Provider authentication failed',
      false,
    );
  }
  if (status === 429 || upstreamCode.includes('throttl') || upstreamCode.includes('ratelimit')) {
    return new ProviderOperationError(
      'PROVIDER_RATE_LIMITED',
      'Provider rate limit exceeded',
      true,
    );
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return new ProviderOperationError(
      'PROVIDER_UPSTREAM_REJECTED',
      'Provider rejected the request',
      false,
    );
  }
  return new ProviderOperationError(
    'PROVIDER_UPSTREAM_UNAVAILABLE',
    'Provider is temporarily unavailable',
    true,
  );
}
