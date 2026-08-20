import {
  ChannelSendResultSchema,
  OutboundSendRequestSchema,
  type ChannelSendResult,
  type MockChannelTransport,
  type OutboundSendRequest,
} from '@parenting-assistant/channels';

const MAX_RESPONSE_BYTES = 16 * 1024;
const SYNTHETIC_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/u;

export type LoopbackSyntheticChannelTransportOptions = Readonly<{
  endpoint: string;
  token: string;
  fetchImplementation?: typeof fetch;
}>;

/**
 * Test-only transport to a loopback sink that outlives worker restarts.
 * The sink owns the stable remote idempotency ledger used by the P1.3 live
 * acceptance suite. No non-loopback URL or redirect is permitted.
 */
export class LoopbackSyntheticChannelTransport implements MockChannelTransport {
  readonly #endpoint: string;
  readonly #healthEndpoint: string;
  readonly #token: string;
  readonly #fetch: typeof fetch;

  constructor(options: LoopbackSyntheticChannelTransportOptions) {
    this.#endpoint = validatedSinkEndpoint(options.endpoint);
    this.#healthEndpoint = new URL('/health', this.#endpoint).toString();
    if (!SYNTHETIC_TOKEN_PATTERN.test(options.token)) {
      throw new TypeError('Persistent synthetic sink token is invalid');
    }
    this.#token = options.token;
    this.#fetch = options.fetchImplementation ?? fetch;
  }

  async readiness(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    try {
      const response = await this.#fetch(this.#healthEndpoint, {
        method: 'GET',
        redirect: 'error',
        signal,
        headers: { authorization: `Bearer ${this.#token}` },
      });
      if (response.status === 204) return true;
      await response.body?.cancel();
      return false;
    } catch {
      return false;
    }
  }

  async send(
    request: OutboundSendRequest,
    options: Readonly<{ signal: AbortSignal }>,
  ): Promise<ChannelSendResult> {
    if (options.signal.aborted) throw syntheticSinkFailure();
    const parsed = OutboundSendRequestSchema.safeParse(request);
    if (!parsed.success) throw syntheticSinkFailure();

    try {
      const response = await this.#fetch(this.#endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: options.signal,
        headers: {
          authorization: `Bearer ${this.#token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(parsed.data),
      });
      if (!response.ok || response.status !== 200) {
        await response.body?.cancel();
        throw syntheticSinkFailure();
      }
      const declaredLength = response.headers.get('content-length');
      if (
        declaredLength !== null &&
        (!/^\d{1,8}$/u.test(declaredLength) || Number(declaredLength) > MAX_RESPONSE_BYTES)
      ) {
        await response.body?.cancel();
        throw syntheticSinkFailure();
      }
      const body = await readBoundedResponseBody(response);
      const result = ChannelSendResultSchema.safeParse(JSON.parse(body) as unknown);
      if (!result.success) throw syntheticSinkFailure();
      return Object.freeze(result.data);
    } catch {
      throw syntheticSinkFailure();
    }
  }
}

async function readBoundedResponseBody(response: Response): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result: unknown = await reader.read();
      if (typeof result !== 'object' || result === null || Array.isArray(result)) {
        throw syntheticSinkFailure();
      }
      const candidate = result as Readonly<Record<string, unknown>>;
      if (candidate['done'] === true) break;
      const value = candidate['value'];
      if (candidate['done'] !== false || !(value instanceof Uint8Array)) {
        throw syntheticSinkFailure();
      }
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw syntheticSinkFailure();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

export function validatedSinkEndpoint(value: string): string {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new TypeError('Persistent synthetic sink endpoint is invalid');
  }
  if (
    endpoint.protocol !== 'http:' ||
    endpoint.hostname !== '127.0.0.1' ||
    endpoint.port.length === 0 ||
    endpoint.pathname !== '/send' ||
    endpoint.username.length !== 0 ||
    endpoint.password.length !== 0 ||
    endpoint.search.length !== 0 ||
    endpoint.hash.length !== 0
  ) {
    throw new TypeError('Persistent synthetic sink endpoint is invalid');
  }
  const port = Number(endpoint.port);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new TypeError('Persistent synthetic sink endpoint is invalid');
  }
  return endpoint.toString();
}

function syntheticSinkFailure(): Error {
  return new Error('PERSISTENT_SYNTHETIC_SINK_UNAVAILABLE');
}
