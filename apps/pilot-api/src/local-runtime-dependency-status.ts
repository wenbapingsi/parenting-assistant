import {
  DEFAULT_SIDECAR_ENDPOINTS,
  type SidecarEndpoints,
} from '@parenting-assistant/config/sidecar-endpoints';

export type { SidecarEndpoints };

const LOCAL_RUNTIME_PROBE_TIMEOUT_MS = 1_500;

const LOCAL_RUNTIME_DEPENDENCIES = [
  { id: 'anythingllm', label: 'AnythingLLM', readyPath: '/api/ping' },
  { id: 'docling', label: 'Docling', readyPath: '/ready' },
] as const;

export type LocalRuntimeDependencyState = Readonly<{
  id: 'alpha_web' | 'anythingllm' | 'docling';
  label: string;
  status: 'ready' | 'unavailable';
  endpoint: string;
  optional: boolean;
}>;

export type LocalRuntimeDependencyStatus = Readonly<{
  schemaVersion: '1';
  checkedAt: string;
  services: readonly LocalRuntimeDependencyState[];
}>;

type ProbeOptions = Readonly<{
  webOrigin?: string;
  sidecarEndpoints?: SidecarEndpoints;
  fetch?: typeof fetch;
  now?: () => Date;
  signal?: AbortSignal;
  timeoutMs?: number;
}>;

/**
 * Probes only sidecars from validated deployment settings. The Web endpoint is the verified
 * browser origin and is never used as an outgoing URL. It exposes no upstream
 * response body, credentials, container metadata, or user-controlled endpoint.
 */
export async function probeLocalRuntimeDependencies(
  options: ProbeOptions = {},
): Promise<LocalRuntimeDependencyStatus> {
  const fetch_ = options.fetch ?? globalThis.fetch;
  const endpoints = options.sidecarEndpoints ?? DEFAULT_SIDECAR_ENDPOINTS;
  const now = options.now ?? (() => new Date());
  const timeoutMs = options.timeoutMs ?? LOCAL_RUNTIME_PROBE_TIMEOUT_MS;
  options.signal?.throwIfAborted();

  const dependencyStates = await Promise.all(
    LOCAL_RUNTIME_DEPENDENCIES.map(async (dependency): Promise<LocalRuntimeDependencyState> =>
      Object.freeze({
        id: dependency.id,
        label: dependency.label,
        status: await probeReadyEndpoint(
          endpoints[dependency.id] + dependency.readyPath,
          fetch_,
          timeoutMs,
          options.signal,
        ),
        endpoint: endpoints[dependency.id],
        optional: true,
      }),
    ),
  );
  options.signal?.throwIfAborted();

  return Object.freeze({
    schemaVersion: '1',
    checkedAt: now().toISOString(),
    services: Object.freeze([
      Object.freeze({
        id: 'alpha_web',
        label: 'Alpha Web',
        status: 'ready',
        endpoint: options.webOrigin ?? 'https://127.0.0.1:3444',
        optional: false,
      }),
      ...dependencyStates,
    ]),
  });
}

async function probeReadyEndpoint(
  endpoint: string,
  fetch_: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<'ready' | 'unavailable'> {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(signal?.reason);
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  let response: Response | undefined;
  try {
    response = await fetch_(endpoint, {
      method: 'GET',
      headers: Object.freeze({ accept: 'application/json' }),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    return response.ok ? 'ready' : 'unavailable';
  } catch {
    signal?.throwIfAborted();
    return 'unavailable';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
    await response?.body?.cancel().catch(() => undefined);
  }
}
