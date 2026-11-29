import { strictObjectSchema } from '../apps/pilot-api/dist/http/schema.js';
import { LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES } from '../apps/pilot-api/dist/local-knowledge-source-catalog.js';
import { asq3SourceMimeTypeSchema } from '../apps/pilot-api/dist/routes/document-input.js';

export const transportDescription =
  'Web requests use HTTPS on the configured origin. The server checks the Host and browser-managed Sec-Fetch-Site (same-origin), Sec-Fetch-Mode (cors) and Sec-Fetch-Dest (empty). Origin must match on writes, and on reads when present.';

const text = { type: 'string' };
const token = { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' };
const idempotency = {
  name: 'Idempotency-Key',
  in: 'header',
  required: true,
  description: 'Canonical unpadded base64url encoding of 32 bytes.',
  schema: token,
};
export const securitySchemes = {
  webSession: {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-pa_pilot_session',
    description: 'Secure, HttpOnly, SameSite=Strict session cookie issued by the Web login flow.',
  },
};
// Router rejections bypass the normal error serializer and include two extra fields.
function routerError(statusCode, code, error) {
  const fields = {
    statusCode: { type: 'integer', const: statusCode },
    code: { type: 'string', const: code },
    error: { type: 'string', const: error },
    message: text,
    requestId: text,
  };
  return strictObjectSchema(Object.keys(fields), fields);
}
function errorAlternatives(routerSchema) {
  return {
    oneOf: [
      { $ref: '#/components/schemas/PilotError' },
      { $ref: '#/components/schemas/' + routerSchema },
    ],
  };
}
export const httpComponents = {
  securitySchemes,
  schemas: {
    RouterBadUrl: routerError(400, 'FST_ERR_BAD_URL', 'Bad Request'),
    RouterParamTooLong: routerError(414, 'FST_ERR_MAX_PARAM_LENGTH', 'Bad Request'),
    RouterInternalError: routerError(500, 'internal_error', 'Internal Server Error'),
  },
  responses: {
    PilotBadRequest: jsonResponse(
      errorAlternatives('RouterBadUrl'),
      'Request rejected by the router or the application.',
    ),
    PilotUriTooLong: jsonResponse(
      { $ref: '#/components/schemas/RouterParamTooLong' },
      'Route parameter exceeds the router length limit.',
    ),
    PilotInternalServerError: jsonResponse(
      errorAlternatives('RouterInternalError'),
      'Internal routing or application error.',
    ),
  },
  parameters: {
    CsrfToken: {
      name: 'X-CSRF-Token',
      in: 'header',
      required: true,
      description: 'The CSRF token issued for the current session.',
      schema: token,
    },
    IdempotencyKey: idempotency,
    MatchingIdempotencyKey: {
      ...idempotency,
      description: idempotency.description + ' Must equal the idempotencyKey in the JSON body.',
    },
  },
};

const preSession = new Set([
  '/v1/auth/login-options',
  '/v1/auth/sessions',
  '/v1/auth/local-identity-sessions',
  '/v1/synthetic-readiness',
]);

const headerKeyCreates = new Set([
  '/v1/private-turns',
  '/v1/private-conversations',
  '/v1/private-conversations/turn-receipt',
  '/v1/private-conversations/{conversationId}/turns',
  '/v1/household/deletion-requests',
  '/v1/asq3-reports',
  '/v1/asq3-reports/{id}/corrections',
  '/v1/health-exams',
  '/v1/health-exams/{id}/corrections',
]);
const matchingKeyCreates = new Set([
  '/v1/child-growth-journals',
  '/v1/books',
  '/v1/books/{bookId}/goals',
  '/v1/books/{bookId}/reading-events',
  '/v1/toys',
  '/v1/toys/{toyId}/abilities',
  '/v1/toys/{toyId}/challenges',
  '/v1/toys/{toyId}/play-events',
]);

const attachmentTypes = new Map([
  ['/v1/asq3-reports/{id}/source', asq3SourceMimeTypeSchema.enum],
  ['/v1/health-exams/{id}/source', asq3SourceMimeTypeSchema.enum],
  ['/v1/admin/knowledge-sources/{versionId}/source', LOCAL_ALPHA_KNOWLEDGE_MIME_TYPES],
]);

function jsonResponse(schema, description) {
  return { description, content: { 'application/json': { schema } } };
}

function downloadResponse(mediaTypes) {
  return {
    description: 'Original file bytes',
    headers: { 'Content-Disposition': { schema: text, description: 'Attachment with file name.' } },
    content: Object.fromEntries(
      mediaTypes.map((type) => [type, { schema: { type: 'string', format: 'binary' } }]),
    ),
  };
}

// The SDK supplies extensible WebAuthn JSON. Describe its public options without restricting extensions.
const credentialType = { type: 'string', enum: ['public-key'] };
const descriptors = {
  type: 'array',
  items: {
    type: 'object',
    required: ['id', 'type'],
    properties: { id: text, type: credentialType, transports: { type: 'array', items: text } },
  },
};
const registrationOptions = {
  type: 'object',
  required: ['rp', 'user', 'challenge', 'pubKeyCredParams'],
  properties: {
    rp: { type: 'object', required: ['name'], properties: { id: text, name: text } },
    user: strictObjectSchema(['id', 'name', 'displayName'], {
      id: text,
      name: text,
      displayName: text,
    }),
    challenge: text,
    pubKeyCredParams: {
      type: 'array',
      items: strictObjectSchema(['type', 'alg'], {
        type: credentialType,
        alg: { type: 'integer' },
      }),
    },
    excludeCredentials: descriptors,
    authenticatorSelection: { type: 'object', additionalProperties: true },
    timeout: { type: 'integer' },
    attestation: text,
    extensions: { type: 'object', additionalProperties: true },
  },
};
const authenticationOptions = {
  type: 'object',
  required: ['challenge'],
  properties: {
    challenge: text,
    rpId: text,
    allowCredentials: descriptors,
    userVerification: text,
    timeout: { type: 'integer' },
    extensions: { type: 'object', additionalProperties: true },
  },
};

// Fastify accepts an extensible object; the WebAuthn verifier consumes these fields.
function describeVerificationBody(operation, purpose) {
  const schema = operation.requestBody.content['application/json'].schema;
  const credential = schema.properties.credential;
  const registers = purpose === 'registration' || purpose === 'recovery';
  const required = registers
    ? ['clientDataJSON', 'attestationObject']
    : ['clientDataJSON', 'authenticatorData', 'signature'];
  // Discoverable authentication must identify the account; a selected credential can omit it.
  if (purpose === 'authentication') required.push('userHandle');
  const properties = Object.fromEntries(required.map((name) => [name, text]));
  if (purpose === 'reissue') properties.userHandle = { anyOf: [text, { type: 'null' }] };
  // Keep the route schema in the intersection, so changes to its validation remain visible.
  schema.properties.credential = {
    allOf: [
      credential,
      {
        type: 'object',
        required: ['id', 'rawId', 'type', 'response'],
        properties: {
          id: text,
          rawId: text,
          type: credentialType,
          response: { type: 'object', required, properties },
          clientExtensionResults: { type: 'object', additionalProperties: true },
        },
      },
    ],
  };
}

function passkeyResponses(purpose, stage) {
  const registers = purpose === 'registration' || purpose === 'recovery';
  let schema;
  let status = 200;
  let cookies;
  if (stage === 'options') {
    schema = strictObjectSchema(['challengeId', 'options'], {
      challengeId: token,
      options: registers ? registrationOptions : authenticationOptions,
    });
    cookies = 'Sets the browser cookie scoped to this challenge for the subsequent verify request.';
  } else if (purpose === 'reissue') {
    schema = strictObjectSchema(['recoveryCode'], { recoveryCode: token });
    cookies = 'Clears the browser challenge cookie.';
  } else {
    status = 201;
    const fields = { csrfToken: token, expiresAt: { type: 'string', format: 'date-time' } };
    if (registers) fields.recoveryCode = token;
    schema = strictObjectSchema(Object.keys(fields), fields);
    cookies = 'Sets the session cookie and clears the browser challenge cookie.';
  }
  const response = jsonResponse(schema, stage === 'options' ? 'WebAuthn challenge' : 'Verified');
  response.headers = { 'Set-Cookie': { description: cookies, schema: text } };
  const responses = { [status]: response };
  for (const error of [400, 401, 403, 404, 429, 500, 503]) {
    responses[error] = { $ref: '#/components/responses/PilotError' };
  }
  return responses;
}

// SSE's event name is a framing field; only data is JSON on the wire.
export function describeConversationStream(operation, schemas) {
  const success = operation.responses[200]?.content;
  const stream = success?.['text/event-stream'];
  if (!stream) return;
  const turn = success['application/json'].schema;
  const id = { type: 'string', format: 'uuid' };
  const coordinates = {
    v: { const: 1 },
    seq: { type: 'integer', minimum: 1 },
    requestId: id,
    conversationId: id,
  };
  function frame(name, fields) {
    const data = { ...coordinates, ...fields };
    return strictObjectSchema(['event', 'data'], {
      event: { type: 'string', const: name },
      data: strictObjectSchema(Object.keys(data), data),
    });
  }
  schemas.ConversationStreamEvent ??= {
    oneOf: [
      frame('opened', {
        mode: { type: 'string', enum: ['preview_allowed', 'final_only', 'replay'] },
      }),
      frame('preview', { text: { type: 'string', minLength: 1 } }),
      frame('final', { turn }),
      frame('replace', { turn, reason: { enum: ['post_safety_rejected', 'provider_fallback'] } }),
      frame('error', {
        code: { enum: ['unauthenticated', 'forbidden', 'not_found'] },
        recovery: { const: 'stop' },
      }),
      frame('error', { code: { const: 'pilot_unavailable' }, recovery: { const: 'lookup' } }),
    ],
  };
  stream['x-decoded-event'] = { $ref: '#/components/schemas/ConversationStreamEvent' };
  const first = '00000000-0000-7000-8000-000000000001';
  const data = { v: 1, seq: 1, requestId: first, conversationId: first, mode: 'final_only' };
  stream.example = 'event: opened\ndata: ' + JSON.stringify(data) + '\n\n';
  operation.description =
    'JSON by default. Explicit Accept: text/event-stream negotiates a UTF-8 event stream when enabled. An opened frame declares whether checked conclusion previews may precede the committed final or replacement. If interrupted, use the read-only turn receipt with the original key.';
}

/** Add HTTP semantics enforced by hooks or handlers, outside Fastify validation/serialization. */
export function applyHttpContract(operation, method, path) {
  const ceremony =
    /^\/v1\/auth\/passkeys\/(registration|recovery|authentication|reissue)\/(options|verify)$/u.exec(
      path,
    );
  const requiresSession = ceremony ? ceremony[1] === 'reissue' : !preSession.has(path);
  operation.security = requiresSession ? [{ webSession: [] }] : [];
  const parameters = [...(operation.parameters ?? [])];
  if (requiresSession && method !== 'GET')
    parameters.push({ $ref: '#/components/parameters/CsrfToken' });
  if (method === 'POST' && headerKeyCreates.has(path)) {
    parameters.push({ $ref: '#/components/parameters/IdempotencyKey' });
  }
  if (method === 'POST' && matchingKeyCreates.has(path)) {
    parameters.push({ $ref: '#/components/parameters/MatchingIdempotencyKey' });
  }
  if (parameters.length) operation.parameters = parameters;
  if (ceremony) {
    // Swagger synthesizes a bodyless 200 when no response schema exists. Keep any responses
    // later declared by the route and remove just that placeholder for the actual 201 flows.
    const declared = { ...operation.responses };
    if (declared[200]?.description === 'Default Response' && !declared[200].content) {
      delete declared[200];
    }
    operation.responses = { ...passkeyResponses(ceremony[1], ceremony[2]), ...declared };
    if (ceremony[2] === 'verify') {
      describeVerificationBody(operation, ceremony[1]);
      operation.description =
        'Send the challengeId and WebAuthn credential from the matching ceremony in the same browser session, with its __Host-pa_passkey_browser_<challengeId> cookie.';
    }
  } else if (method === 'GET' && attachmentTypes.has(path)) {
    const download = downloadResponse(attachmentTypes.get(path));
    const declared = operation.responses[200];
    operation.responses[200] = {
      ...download,
      ...declared,
      headers: { ...download.headers, ...declared?.headers },
      content: { ...download.content, ...declared?.content },
    };
  } else if (
    path === '/v1/auth/session' ||
    path === '/v1/auth/sessions' ||
    path === '/v1/auth/local-identity-sessions' ||
    path === '/v1/household/deletion-requests'
  ) {
    for (const [status, response] of Object.entries(operation.responses)) {
      if (status === '200' || status === '201') {
        const clears = method === 'DELETE' || path === '/v1/household/deletion-requests';
        response.headers = {
          ...response.headers,
          'Set-Cookie': {
            schema: text,
            description: clears
              ? 'Clears the session cookie.'
              : 'Issues or rotates the session cookie.',
          },
        };
      }
    }
  }
  for (const [status, component] of [
    [400, 'PilotBadRequest'],
    [500, 'PilotInternalServerError'],
  ]) {
    if (
      !operation.responses[status] ||
      operation.responses[status].$ref === '#/components/responses/PilotError'
    ) {
      operation.responses[status] = { $ref: '#/components/responses/' + component };
    }
  }
  if (path.includes('{')) {
    operation.responses[414] ??= { $ref: '#/components/responses/PilotUriTooLong' };
  }
  return operation;
}
