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
  414: 'invalid_request',
  429: 'rate_limited',
  500: 'internal_error',
  502: 'upstream_error',
  503: 'pilot_unavailable',
  504: 'upstream_timeout',
};

class RequestSummary {
  readonly requestId: string;
  readonly method: string;
  constructor(
    request: Pick<FastifyRequest, 'id' | 'method'>,
    readonly route: string,
    readonly statusCode: number,
    readonly responseTime: number,
    readonly errorCode: string | undefined,
  ) {
    this.requestId = request.id;
    this.method = METHODS.has(request.method) ? request.method : 'UNKNOWN';
  }
}

function writeSummary(log: FastifyRequest['log'], summary: RequestSummary) {
  if (log.level === 'warn' || log.level === 'error') {
    if (summary.statusCode >= 500) log.error(summary);
    else if (summary.statusCode >= 400) log.warn(summary);
  } else {
    log.info(summary);
  }
}

class RequestLogController extends LogController {
  override requestCompleted(
    error: Error | null | undefined,
    request: FastifyRequest,
    reply: FastifyReply,
  ): void {
    const errorCode =
      mappedCodes.get(reply) ??
      statusErrorCodes[reply.statusCode] ??
      (error || reply.statusCode >= 400 ? 'request_failed' : undefined);
    writeSummary(
      request.server.log,
      new RequestSummary(
        request,
        request.routeOptions.url ?? 'unmatched',
        reply.statusCode,
        reply.elapsedTime,
        errorCode,
      ),
    );
  }
}

export function createRequestLoggingOptions(
  stream?: FastifyLoggerOptions['stream'],
  level: FastifyLoggerOptions['level'] = 'info',
) {
  return {
    requestIdHeader: false,
    logController: new RequestLogController({ disableRequestLogging: true }),
    // These router rejections precede Fastify's response hooks. Preserve its
    // framework fields and attach the same request ID used by the access log.
    frameworkErrors(error, request, reply) {
      const start = performance.now();
      const { code } = error;
      const badPath = code === 'FST_ERR_BAD_URL' || code === 'FST_ERR_MAX_PARAM_LENGTH';
      const statusCode = badPath ? (code === 'FST_ERR_BAD_URL' ? 400 : 414) : 500;
      const body = JSON.stringify(
        badPath
          ? {
              error: 'Bad Request',
              code,
              message: error.message,
              statusCode,
              requestId: request.id,
            }
          : {
              error: 'Internal Server Error',
              code: 'internal_error',
              message: 'Unexpected error from async constraint',
              statusCode,
              requestId: request.id,
            },
      );
      reply.raw.once('finish', () => {
        writeSummary(
          request.log,
          new RequestSummary(
            request,
            'unmatched',
            statusCode,
            performance.now() - start,
            statusErrorCodes[statusCode],
          ),
        );
      });
      reply.raw.writeHead(statusCode, {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      });
      reply.raw.end(body);
    },
    logger: {
      level,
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
  } satisfies FastifyServerOptions;
}
