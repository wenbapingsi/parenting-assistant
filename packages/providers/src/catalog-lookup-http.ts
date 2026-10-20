import { TextDecoder } from 'node:util';

import { ProviderOperationError, classifyUpstreamError, runAbortable } from './provider-errors.js';

const UTF8 = new TextDecoder('utf-8', { fatal: true });

export type CatalogLookupRequestInit = Readonly<{
  method: 'GET' | 'POST';
  headers: Readonly<Record<string, string>>;
  body?: string;
  cache: 'no-store';
  credentials: 'omit';
  redirect: 'error';
  signal: AbortSignal;
}>;

/** Test seam only. Runtime composition should use platform fetch. */
export type CatalogLookupFetch = (
  input: string,
  init: CatalogLookupRequestInit,
) => Promise<Response>;

export const defaultCatalogLookupFetch: CatalogLookupFetch = async (input, init) =>
  await globalThis.fetch(input, init);

export async function fetchBoundedCatalogJson(
  options: Readonly<{
    fetcher: CatalogLookupFetch;
    url: string;
    init: Omit<CatalogLookupRequestInit, 'signal'>;
    timeoutMs: number;
    signal?: AbortSignal;
    maximumResponseBytes: number;
    providerName: string;
  }>,
): Promise<unknown> {
  return await runAbortable(
    options.timeoutMs,
    async (signal) => {
      let response: Response;
      try {
        response = await options.fetcher(options.url, { ...options.init, signal });
      } catch (error) {
        throw classifyUpstreamError(error);
      }
      if (!response.ok) {
        await cancelResponseBody(response);
        throw classifyUpstreamError({ status: response.status });
      }
      return await readBoundedJson(
        response,
        signal,
        options.maximumResponseBytes,
        options.providerName,
      );
    },
    options.signal,
  );
}

async function readBoundedJson(
  response: Response,
  signal: AbortSignal,
  maximumResponseBytes: number,
  providerName: string,
): Promise<unknown> {
  const mediaType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') {
    await cancelResponseBody(response);
    throw invalidOutput(providerName);
  }
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    if (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > maximumResponseBytes) {
      await cancelResponseBody(response);
      throw invalidOutput(providerName);
    }
  }
  if (response.body === null) throw invalidOutput(providerName);

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const cancelForAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener('abort', cancelForAbort, { once: true });
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (!(next.value instanceof Uint8Array)) throw invalidOutput(providerName);
      total += next.value.byteLength;
      if (total > maximumResponseBytes) {
        cancelForAbort();
        throw invalidOutput(providerName);
      }
      chunks.push(next.value);
    }
  } catch (error) {
    if (error instanceof ProviderOperationError) throw error;
    throw invalidOutput(providerName);
  } finally {
    signal.removeEventListener('abort', cancelForAbort);
    reader.releaseLock();
  }
  if (total === 0) throw invalidOutput(providerName);

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(UTF8.decode(bytes)) as unknown;
  } catch {
    throw invalidOutput(providerName);
  }
}

async function cancelResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Preserve the fixed, redacted provider classification.
  }
}

export function invalidCatalogOutput(providerName: string): ProviderOperationError {
  return invalidOutput(providerName);
}

function invalidOutput(providerName: string): ProviderOperationError {
  return new ProviderOperationError(
    'PROVIDER_INVALID_OUTPUT',
    `${providerName} returned an invalid catalog response`,
    false,
  );
}
