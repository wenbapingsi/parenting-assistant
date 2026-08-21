import { Buffer } from 'node:buffer';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import process from 'node:process';

const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 16 * 1024;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/u;
const config = loadConfiguration();
const attempts = new Map();
const terminalResults = new Map();
const bodyDigests = new Map();
let businessDeliveries = 0;
let mode = 'normal';
let stopping = false;

const server = createServer(async (request, response) => {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');

  if (request.headers.host !== `${HOST}:${config.port}`) {
    respondJson(response, 400, { code: 'invalid_host' });
    return;
  }

  if (request.method === 'GET' && request.url === '/health') {
    if (!authorized(request, config.sendToken)) {
      respondJson(response, 401, { code: 'unauthorized' });
      return;
    }
    response.statusCode = stopping ? 503 : 204;
    response.end();
    return;
  }

  if (request.method === 'GET' && request.url === '/state') {
    if (!authorized(request, config.controlToken)) {
      respondJson(response, 401, { code: 'unauthorized' });
      return;
    }
    respondJson(response, 200, {
      mode,
      attempts: sum(attempts.values()),
      businessDeliveries,
      idempotencyKeys: attempts.size,
      bodyDigests: [...bodyDigests.values()].sort(),
    });
    return;
  }

  if (request.method === 'POST' && request.url === '/control/mode') {
    if (!authorized(request, config.controlToken)) {
      respondJson(response, 401, { code: 'unauthorized' });
      return;
    }
    const body = await readJson(request);
    if (body === undefined || (body.mode !== 'normal' && body.mode !== 'accept_hang')) {
      respondJson(response, 400, { code: 'invalid_mode' });
      return;
    }
    mode = body.mode;
    respondJson(response, 200, { mode });
    return;
  }

  if (request.method === 'POST' && request.url === '/send') {
    if (!authorized(request, config.sendToken)) {
      respondJson(response, 401, { code: 'unauthorized' });
      return;
    }
    const body = await readJson(request);
    const requestValue = outboundRequest(body);
    if (requestValue === undefined) {
      respondJson(response, 400, { code: 'invalid_request' });
      return;
    }

    attempts.set(requestValue.idempotencyKey, (attempts.get(requestValue.idempotencyKey) ?? 0) + 1);
    const bodyDigest = createHash('sha256').update(requestValue.text, 'utf8').digest('hex');
    const retainedBodyDigest = bodyDigests.get(requestValue.idempotencyKey);
    if (retainedBodyDigest !== undefined && retainedBodyDigest !== bodyDigest) {
      respondJson(response, 409, { code: 'idempotency_content_conflict' });
      return;
    }
    let result = terminalResults.get(requestValue.idempotencyKey);
    if (result === undefined) {
      result = Object.freeze({
        status: 'sent',
        externalMessageId: `mock_sink_${createHash('sha256')
          .update(requestValue.idempotencyKey, 'utf8')
          .digest('hex')
          .slice(0, 24)}`,
        delivered: true,
      });
      terminalResults.set(requestValue.idempotencyKey, result);
      bodyDigests.set(requestValue.idempotencyKey, bodyDigest);
      businessDeliveries += 1;
    }

    // The remote effect and its idempotency result are durable in this process,
    // but the caller receives no acknowledgement. The worker must classify the
    // local result as outcome-unknown and never send again after restart.
    if (mode === 'accept_hang') return;
    respondJson(response, 200, result);
    return;
  }

  respondJson(response, 404, { code: 'not_found' });
});

server.requestTimeout = 5_000;
server.headersTimeout = 5_000;
server.on('clientError', (_error, socket) => socket.destroy());

await new Promise((resolve, reject) => {
  const onError = (error) => reject(error);
  server.once('error', onError);
  server.listen(config.port, HOST, () => {
    server.off('error', onError);
    resolve();
  });
});
process.stdout.write('PERSISTENT_SYNTHETIC_SINK_READY\n');

const stop = () => {
  if (stopping) return;
  stopping = true;
  server.closeAllConnections();
  server.close((error) => {
    if (error !== undefined) {
      process.exitCode = 1;
      process.stderr.write('PERSISTENT_SYNTHETIC_SINK_STOP_FAILED\n');
    }
  });
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

function loadConfiguration() {
  const port = Number(process.env['PA_SINK_FIXTURE_PORT']);
  const sendToken = process.env['PA_SINK_FIXTURE_SEND_TOKEN'];
  const controlToken = process.env['PA_SINK_FIXTURE_CONTROL_TOKEN'];
  if (
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65_535 ||
    typeof sendToken !== 'string' ||
    !TOKEN_PATTERN.test(sendToken) ||
    typeof controlToken !== 'string' ||
    !TOKEN_PATTERN.test(controlToken) ||
    sendToken === controlToken
  ) {
    throw new Error('PERSISTENT_SYNTHETIC_SINK_CONFIGURATION_INVALID');
  }
  return Object.freeze({ port, sendToken, controlToken });
}

function authorized(request, expectedToken) {
  const supplied = request.headers.authorization;
  const expected = `Bearer ${expectedToken}`;
  const suppliedBuffer = Buffer.from(typeof supplied === 'string' ? supplied : '', 'utf8');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  const candidate =
    suppliedBuffer.byteLength === expectedBuffer.byteLength
      ? suppliedBuffer
      : Buffer.alloc(expectedBuffer.byteLength);
  return (
    timingSafeEqual(expectedBuffer, candidate) && suppliedBuffer.byteLength === candidate.byteLength
  );
}

async function readJson(request) {
  if (request.headers['content-type'] !== 'application/json') return undefined;
  const chunks = [];
  let length = 0;
  try {
    for await (const chunk of request) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.byteLength;
      if (length > MAX_BODY_BYTES) {
        request.destroy();
        return undefined;
      }
      chunks.push(bytes);
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return record(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function outboundRequest(value) {
  if (!record(value)) return undefined;
  const keys = Object.keys(value).sort();
  const expectedKeys = [
    'accountId',
    'externalUserId',
    'idempotencyKey',
    'kind',
    'outboundMessageId',
    'text',
  ];
  if (
    keys.length !== expectedKeys.length ||
    keys.some((key, index) => key !== expectedKeys[index]) ||
    value.kind !== 'text' ||
    !boundedString(value.outboundMessageId, 1, 128) ||
    !boundedString(value.idempotencyKey, 16, 256) ||
    !boundedString(value.accountId, 1, 256) ||
    !boundedString(value.externalUserId, 1, 256) ||
    !boundedString(value.text, 1, 4096)
  ) {
    return undefined;
  }
  return Object.freeze({ idempotencyKey: value.idempotencyKey, text: value.text });
}

function record(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function boundedString(value, minimum, maximum) {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function respondJson(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(body));
}

function sum(values) {
  let total = 0;
  for (const value of values) total += value;
  return total;
}
