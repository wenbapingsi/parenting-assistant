import type { FastifyRequest } from 'fastify';

/** Route both API prefixes through the same handlers, preserving the raw path and query. */
export function rewritePilotApiUrl(request: FastifyRequest['raw']): string {
  const url = request.url ?? '';
  return url.startsWith('/v1/') ? `/pilot${url}` : url;
}
