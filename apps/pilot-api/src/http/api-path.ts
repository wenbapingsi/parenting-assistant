import type { FastifyRequest } from 'fastify';

/** Route both API prefixes through the same handlers, preserving the raw path and query. */
export function rewritePilotApiUrl(request: FastifyRequest['raw']): string {
  const url = request.url ?? '';
  // Match the path prefix in origin-form and absolute-form HTTP request targets.
  return url.replace(/^(https?:\/\/[^/?#]+)?\/v1\//u, '$1/pilot/v1/');
}
