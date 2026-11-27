import {
  LogController,
  type FastifyLoggerOptions,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';

import { isLoggablePilotErrorCode } from './errors.js';

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const mappedCodes = new WeakMap<FastifyReply, string>();

export function recordRequestError(reply: FastifyReply, code: string): void {
  if (isLoggablePilotErrorCode(code)) mappedCodes.set(reply, code);
}

// Some responses (such as a missing route or an unavailable database probe)
// set the status directly and never enter the application's error handler.
const statusErrorCodes: Readonly<Partial<Record<number, string>>> = {
  400: 'invalid_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  429: 'rate_limited',
  500: 'internal_error',
  502: 'upstream_error',
  503: 'pilot_unavailable',
  504: 'upstream_timeout',
};

class RequestSummary {
  readonly requestId: string;
  readonly method: string;
  readonly route: string;
  readonly statusCode: number;
  readonly responseTime: number;
  readonly errorCode: string | undefined;

  constructor(request: FastifyRequest, reply: FastifyReply, error: Error | null | undefined) {
    this.requestId = request.id;
    this.method = METHODS.has(request.method) ? request.method : 'UNKNOWN';
    this.route = request.routeOptions.url ?? 'unmatched';
    this.statusCode = reply.statusCode;
    this.responseTime = reply.elapsedTime;
    this.errorCode = mappedCodes.get(reply) ?? statusErrorCodes[reply.statusCode];
    if (this.errorCode === undefined && (error || reply.statusCode >= 400)) {
      this.errorCode = 'request_failed';
    }
  }
}

class RequestLogController extends LogController {
  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    request.server.log.info(new RequestSummary(request, reply, error));
  }
}

export function createRequestLoggingOptions(stream?: FastifyLoggerOptions['stream']) {
  return {
    requestIdHeader: false,
    logController: new RequestLogController({ disableRequestLogging: true }),
    logger: {
      base: null,
      timestamp: false,
      ...(stream === undefined ? {} : { stream }),
      hooks: {
        // Fastify and its plugins can log free-form strings or raw errors,
        // including outside the normal request lifecycle. Admit only our record.
        logMethod([record], writeLog) {
          if (record instanceof RequestSummary) writeLog.call(this, { summary: record });
        },
        // Pino adds its own level and child bindings to every envelope. Only
        // the server-created summary is part of the persisted access record.
        streamWrite(line) {
          const { summary } = JSON.parse(line) as { summary: RequestSummary };
          return JSON.stringify(summary) + '\n';
        },
      },
    },
  } satisfies Pick<FastifyServerOptions, 'requestIdHeader' | 'logController' | 'logger'>;
}
