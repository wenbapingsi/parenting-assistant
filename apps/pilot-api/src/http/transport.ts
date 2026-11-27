import type { FastifyRequest } from 'fastify';

import {
  isExactLocalRealTextAlphaWebFetch,
  localRealTextAlphaWebResource,
  type LocalRealTextAlphaWebResource,
} from '../browser-shell-boundary.js';

import { PilotApiError } from './errors.js';

export function requireExactTransportBoundary(
  request: FastifyRequest,
  expectedHost: string,
  expectedOrigin: string,
  realTextAlpha: boolean,
  allowSameSiteNavigation = false,
): void {
  if (!hasExactSingleRawHeader(request, 'host', expectedHost)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  if (
    request.method === 'GET' &&
    (request.routeOptions.url === '/healthz' || request.routeOptions.url === '/readyz')
  ) {
    const origins = rawHeaderValues(request, 'origin');
    if (origins.length > 0 && (origins.length !== 1 || origins[0] !== expectedOrigin)) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
    return;
  }
  const webResource = realTextAlpha
    ? localRealTextAlphaWebResource(request.method, request.url)
    : undefined;
  if (webResource !== undefined) {
    requireExactWebTransportBoundary(request, webResource, allowSameSiteNavigation);
    return;
  }
  if (
    !hasExactSingleRawHeader(request, 'sec-fetch-site', 'same-origin') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-mode', 'cors') ||
    !hasExactSingleRawHeader(request, 'sec-fetch-dest', 'empty')
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
  const origins = rawHeaderValues(request, 'origin');
  if (
    request.method === 'POST' ||
    request.method === 'PUT' ||
    request.method === 'PATCH' ||
    request.method === 'DELETE'
  ) {
    if (origins.length !== 1 || origins[0] !== expectedOrigin) {
      throw new PilotApiError(403, 'forbidden', 'Request forbidden');
    }
  } else if (origins.length > 1 || (origins.length === 1 && origins[0] !== expectedOrigin)) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

function requireExactWebTransportBoundary(
  request: FastifyRequest,
  resource: LocalRealTextAlphaWebResource,
  allowSameSiteNavigation: boolean,
): void {
  if (
    !isExactLocalRealTextAlphaWebFetch(
      resource,
      {
        origins: rawHeaderValues(request, 'origin'),
        sites: rawHeaderValues(request, 'sec-fetch-site'),
        modes: rawHeaderValues(request, 'sec-fetch-mode'),
        destinations: rawHeaderValues(request, 'sec-fetch-dest'),
      },
      allowSameSiteNavigation,
    )
  ) {
    throw new PilotApiError(403, 'forbidden', 'Request forbidden');
  }
}

export function hasExactSingleRawHeader(
  request: FastifyRequest,
  name: string,
  value: string,
): boolean {
  const values = rawHeaderValues(request, name);
  return values.length === 1 && values[0] === value;
}

export function rawHeaderValues(request: FastifyRequest, name: string): string[] {
  const values: string[] = [];
  const raw = request.raw.rawHeaders;
  for (let index = 0; index < raw.length; index += 2) {
    if (raw[index]?.toLowerCase() === name) values.push(raw[index + 1] ?? '');
  }
  return values;
}
