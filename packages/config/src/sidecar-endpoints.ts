/** Origins are set by the deployment. Each client appends its own fixed API path. */
export type SidecarEndpoints = Readonly<{
  docling: string;
  anythingllm: string;
  ragflow: string;
}>;

export const DEFAULT_SIDECAR_ENDPOINTS: SidecarEndpoints = Object.freeze({
  docling: 'http://127.0.0.1:5002',
  anythingllm: 'http://127.0.0.1:3001',
  ragflow: 'http://127.0.0.1:9380',
});

export function isSidecarOrigin(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 64) return false;
  const url = URL.parse(value);
  return (
    url !== null &&
    url.origin === value &&
    url.protocol === 'http:' &&
    (url.hostname === '127.0.0.1' || url.hostname === '[::1]') &&
    url.port !== '' &&
    url.port !== '0'
  );
}

export function parseSidecarEndpoints(
  env: Readonly<Record<string, string | undefined>> = {},
): SidecarEndpoints {
  function origin(key: string, fallback: string) {
    const value = env[key] === undefined ? fallback : env[key];
    if (!isSidecarOrigin(value)) throw new TypeError('Invalid deployment setting ' + key);
    return value;
  }
  return Object.freeze({
    docling: origin('PA_DOCLING_ORIGIN', DEFAULT_SIDECAR_ENDPOINTS.docling),
    anythingllm: origin('PA_ANYTHINGLLM_ORIGIN', DEFAULT_SIDECAR_ENDPOINTS.anythingllm),
    ragflow: origin('PA_RAGFLOW_ORIGIN', DEFAULT_SIDECAR_ENDPOINTS.ragflow),
  });
}
