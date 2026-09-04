import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { dirname, isAbsolute, normalize, resolve, sep } from 'node:path';

import { LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE } from '@parenting-assistant/config';

const PROFILE = LOCAL_REAL_TEXT_ALPHA_HTTPS_PROFILE;
const PROOF_MAX_BYTES = 2_048;
const CERTIFICATE_MAX_BYTES = 131_072;
const RESPONSE_MAX_BYTES = 64 * 1_024;
const REQUEST_TIMEOUT_MS = 35_000;
const CSRF_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export const LOCAL_REAL_TEXT_ALPHA_PROOF_FILE_ENV = 'PA_LOCAL_REAL_TEXT_ALPHA_PROOF_FILE' as const;

export class LocalRealTextAlphaClientError extends Error {
  readonly code = 'LOCAL_REAL_TEXT_ALPHA_CLIENT_FAILED';

  constructor() {
    super('Local real-text Alpha client failed');
    this.name = 'LocalRealTextAlphaClientError';
  }
}

export type LocalRealTextAlphaClientResult = Readonly<{
  requestId: string;
  reply: string;
  replySource: 'local_safety' | 'local_policy' | 'provider' | 'provider_fallback' | 'stored_replay';
  createdAt: string;
  replayed: boolean;
  providerFailureCode?:
    | 'provider_authentication_failed'
    | 'provider_rate_limited'
    | 'provider_timeout'
    | 'provider_configuration_invalid'
    | 'provider_request_rejected'
    | 'provider_response_invalid'
    | 'provider_upstream_error'
    | 'intent_mismatch'
    | 'post_safety_rejected';
}>;

type ClientMaterial = Readonly<{ proof: string; certificate: Buffer }>;
type JsonResponse = Readonly<{
  statusCode: number;
  headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  body: string;
}>;
type JsonRequest = (
  input: Readonly<{
    path: string;
    headers: Readonly<Record<string, string>>;
    body: string;
    certificate: Buffer;
  }>,
) => Promise<JsonResponse>;

export type OpenLocalRealTextAlphaClientOptions = Readonly<{
  proofFile: string;
  secretRoot: string;
  /** Test seam only. The runnable client always reads private local files. */
  testOnlyLoadMaterial?: () => Promise<ClientMaterial>;
  /** Test seam only. The runnable client always uses verified loopback TLS. */
  testOnlyRequest?: JsonRequest;
}>;

export type AskLocalRealTextAlphaOptions = OpenLocalRealTextAlphaClientOptions &
  Readonly<{ text: string }>;

export type LocalRealTextAlphaClient = Readonly<{
  ask(text: string): Promise<LocalRealTextAlphaClientResult>;
  close(): void;
}>;

/** Exchanges one private proof and keeps its short session for multiple turns. */
export async function openLocalRealTextAlphaClient(
  options: OpenLocalRealTextAlphaClientOptions,
): Promise<LocalRealTextAlphaClient> {
  let certificate: Buffer | undefined;
  try {
    const material = await (options.testOnlyLoadMaterial?.() ?? loadClientMaterial(options));
    certificate = material.certificate;
    const request = options.testOnlyRequest ?? requestJson;
    const login = await request({
      path: '/pilot/v1/auth/sessions',
      headers: browserPostHeaders(),
      body: JSON.stringify({ proof: validProof(material.proof) }),
      certificate,
    });
    let session: Readonly<{ cookie: string; csrfToken: string }> | undefined =
      validSessionResponse(login);
    let active = true;
    const ownedCertificate = certificate;
    certificate = undefined;
    return Object.freeze({
      async ask(text: string): Promise<LocalRealTextAlphaClientResult> {
        const activeSession = session;
        if (!active || activeSession === undefined) fail();
        try {
          const turn = await request({
            path: '/pilot/v1/private-turns',
            headers: {
              ...browserPostHeaders(),
              cookie: activeSession.cookie,
              'idempotency-key': randomBytes(32).toString('base64url'),
              'x-csrf-token': activeSession.csrfToken,
            },
            body: JSON.stringify({ text: validText(text) }),
            certificate: ownedCertificate,
          });
          return validTurnResponse(turn);
        } catch (error) {
          if (error instanceof LocalRealTextAlphaClientError) throw error;
          throw new LocalRealTextAlphaClientError();
        }
      },
      close(): void {
        if (!active) return;
        active = false;
        session = undefined;
        ownedCertificate.fill(0);
      },
    });
  } catch (error) {
    certificate?.fill(0);
    if (error instanceof LocalRealTextAlphaClientError) throw error;
    throw new LocalRealTextAlphaClientError();
  }
}

/**
 * Exchanges one private proof and submits one turn without putting either the
 * bearer or family text in command-line arguments, environment values, or logs.
 */
export async function askLocalRealTextAlpha(
  options: AskLocalRealTextAlphaOptions,
): Promise<LocalRealTextAlphaClientResult> {
  const text = validText(options.text);
  let client: LocalRealTextAlphaClient | undefined;
  try {
    client = await openLocalRealTextAlphaClient({
      proofFile: options.proofFile,
      secretRoot: options.secretRoot,
      ...(options.testOnlyLoadMaterial === undefined
        ? {}
        : { testOnlyLoadMaterial: options.testOnlyLoadMaterial }),
      ...(options.testOnlyRequest === undefined
        ? {}
        : { testOnlyRequest: options.testOnlyRequest }),
    });
    return await client.ask(text);
  } catch (error) {
    if (error instanceof LocalRealTextAlphaClientError) throw error;
    throw new LocalRealTextAlphaClientError();
  } finally {
    client?.close();
  }
}

async function loadClientMaterial(
  options: OpenLocalRealTextAlphaClientOptions,
): Promise<ClientMaterial> {
  const secretRoot = validAbsolutePath(options.secretRoot);
  const proofFile = validAbsolutePath(options.proofFile);
  const proofParent = dirname(proofFile);
  await assertPrivateDirectory(secretRoot);
  await assertPrivateDirectory(proofParent);
  const proofBytes = await readPrivateFile(proofFile, PROOF_MAX_BYTES);
  const certificateBytes = await readPrivateFile(
    resolve(secretRoot, 'tls-certificate.pem'),
    CERTIFICATE_MAX_BYTES,
  );
  try {
    const proof = proofBytes.toString('utf8');
    if (Buffer.from(proof, 'utf8').compare(proofBytes) !== 0) fail();
    return Object.freeze({ proof, certificate: Buffer.from(certificateBytes) });
  } finally {
    proofBytes.fill(0);
    certificateBytes.fill(0);
  }
}

function validAbsolutePath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !isAbsolute(value) ||
    normalize(value) !== value ||
    value.endsWith(sep) ||
    value.includes('\0')
  ) {
    fail();
  }
  return value;
}

async function assertPrivateDirectory(path: string): Promise<void> {
  if ((await realpath(path)) !== path) fail();
  const stats = await lstat(path, { bigint: true });
  const effectiveUserId = process.geteuid?.();
  if (
    effectiveUserId === undefined ||
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(effectiveUserId) ||
    (stats.mode & 0o7777n) !== 0o700n
  ) {
    fail();
  }
}

async function readPrivateFile(path: string, maximumBytes: number): Promise<Buffer> {
  const before = await lstat(path, { bigint: true });
  const effectiveUserId = process.geteuid?.();
  const permissions = before.mode & 0o7777n;
  if (
    effectiveUserId === undefined ||
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.uid !== BigInt(effectiveUserId) ||
    (permissions !== 0o400n && permissions !== 0o600n) ||
    before.size < 1n ||
    before.size > BigInt(maximumBytes)
  ) {
    fail();
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const scratch = Buffer.alloc(maximumBytes + 1);
  try {
    const opened = await handle.stat({ bigint: true });
    if (
      opened.dev !== before.dev ||
      opened.ino !== before.ino ||
      opened.size !== before.size ||
      opened.mode !== before.mode ||
      opened.uid !== before.uid ||
      opened.nlink !== before.nlink
    ) {
      fail();
    }
    let offset = 0;
    while (offset < scratch.byteLength) {
      const read = await handle.read(scratch, offset, scratch.byteLength - offset, null);
      if (read.bytesRead === 0) break;
      offset += read.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      after.size !== opened.size ||
      after.mtimeNs !== opened.mtimeNs ||
      offset < 1 ||
      offset > maximumBytes ||
      BigInt(offset) !== after.size
    ) {
      fail();
    }
    return Buffer.from(scratch.subarray(0, offset));
  } finally {
    scratch.fill(0);
    await handle.close();
  }
}

function validText(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length < 1 || value.length > 16_000) {
    fail();
  }
  const encoded = Buffer.from(JSON.stringify({ text: value }), 'utf8');
  try {
    if (encoded.byteLength > 17 * 1_024) fail();
  } finally {
    encoded.fill(0);
  }
  return value;
}

function validProof(value: unknown): string {
  if (typeof value !== 'string' || value.length < 32 || value.length > PROOF_MAX_BYTES) fail();
  if (value.trim() !== value || hasAsciiControlCharacter(value)) fail();
  return value;
}

function hasAsciiControlCharacter(value: string): boolean {
  return [...value].some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && (codePoint <= 31 || codePoint === 127);
  });
}

function browserPostHeaders(): Readonly<Record<string, string>> {
  return Object.freeze({
    host: `${PROFILE.listen.host}:${PROFILE.listen.port}`,
    origin: PROFILE.audience,
    'sec-fetch-site': 'same-origin',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
    'content-type': 'application/json',
  });
}

function validSessionResponse(
  response: JsonResponse,
): Readonly<{ cookie: string; csrfToken: string }> {
  if (response.statusCode !== 201) fail();
  const decoded = parseObject(response.body, ['csrfToken', 'expiresAt']);
  const csrfToken = decoded['csrfToken'];
  const expiresAt = decoded['expiresAt'];
  if (
    typeof csrfToken !== 'string' ||
    !CSRF_PATTERN.test(csrfToken) ||
    typeof expiresAt !== 'string' ||
    !Number.isFinite(Date.parse(expiresAt))
  ) {
    fail();
  }
  const rawCookie: string | readonly string[] | undefined = response.headers['set-cookie'];
  let cookieHeader: string | undefined;
  if (typeof rawCookie === 'string') {
    cookieHeader = rawCookie;
  } else if (Array.isArray(rawCookie) && rawCookie.length === 1) {
    const candidate: unknown = rawCookie[0];
    if (typeof candidate === 'string') cookieHeader = candidate;
  }
  const cookie = cookieHeader?.split(';')[0];
  if (
    typeof cookie !== 'string' ||
    !cookie.startsWith('__Host-pa_pilot_session=') ||
    cookie.length > 8_192
  ) {
    fail();
  }
  return Object.freeze({ cookie, csrfToken });
}

function validTurnResponse(response: JsonResponse): LocalRealTextAlphaClientResult {
  if (response.statusCode !== 200 && response.statusCode !== 201) fail();
  const decoded = parseObject(
    response.body,
    ['requestId', 'reply', 'replySource', 'createdAt', 'replayed'],
    ['providerFailureCode'],
  );
  const requestId = decoded['requestId'];
  const reply = decoded['reply'];
  const replySource = decoded['replySource'];
  const createdAt = decoded['createdAt'];
  const replayed = decoded['replayed'];
  const providerFailureCode = decoded['providerFailureCode'];
  if (
    typeof requestId !== 'string' ||
    !UUID_V7_PATTERN.test(requestId) ||
    typeof reply !== 'string' ||
    reply.length < 1 ||
    !isReplySource(replySource) ||
    typeof createdAt !== 'string' ||
    !Number.isFinite(Date.parse(createdAt)) ||
    typeof replayed !== 'boolean' ||
    replayed !== (replySource === 'stored_replay') ||
    (providerFailureCode !== undefined &&
      (replySource !== 'provider_fallback' ||
        replayed ||
        !isProviderFailureCode(providerFailureCode)))
  ) {
    fail();
  }
  return Object.freeze({
    requestId,
    reply,
    replySource,
    createdAt,
    replayed,
    ...(providerFailureCode === undefined ? {} : { providerFailureCode }),
  });
}

function isReplySource(value: unknown): value is LocalRealTextAlphaClientResult['replySource'] {
  return (
    value === 'local_safety' ||
    value === 'local_policy' ||
    value === 'provider' ||
    value === 'provider_fallback' ||
    value === 'stored_replay'
  );
}

function isProviderFailureCode(
  value: unknown,
): value is NonNullable<LocalRealTextAlphaClientResult['providerFailureCode']> {
  return (
    value === 'provider_authentication_failed' ||
    value === 'provider_rate_limited' ||
    value === 'provider_timeout' ||
    value === 'provider_configuration_invalid' ||
    value === 'provider_request_rejected' ||
    value === 'provider_response_invalid' ||
    value === 'provider_upstream_error' ||
    value === 'intent_mismatch' ||
    value === 'post_safety_rejected'
  );
}

function parseObject(
  value: string,
  exactKeys: readonly string[],
  optionalKeys: readonly string[] = [],
): Record<string, unknown> {
  let decoded: unknown;
  try {
    decoded = JSON.parse(value) as unknown;
  } catch {
    fail();
  }
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) fail();
  const keys = Object.keys(decoded);
  if (
    exactKeys.some((key) => !keys.includes(key)) ||
    keys.some((key) => !exactKeys.includes(key) && !optionalKeys.includes(key))
  ) {
    fail();
  }
  return decoded as Record<string, unknown>;
}

async function requestJson(
  input: Readonly<{
    path: string;
    headers: Readonly<Record<string, string>>;
    body: string;
    certificate: Buffer;
  }>,
): Promise<JsonResponse> {
  return await new Promise<JsonResponse>((resolvePromise, rejectPromise) => {
    const body = Buffer.from(input.body, 'utf8');
    let bodyCleared = false;
    let settled = false;
    let clearActiveResponse = (): void => undefined;
    const clearBody = (): void => {
      if (bodyCleared) return;
      bodyCleared = true;
      body.fill(0);
    };
    const rejectOnce = (error: unknown): void => {
      clearBody();
      clearActiveResponse();
      if (settled) return;
      settled = true;
      rejectPromise(error instanceof Error ? error : new LocalRealTextAlphaClientError());
    };

    let request: ReturnType<typeof httpsRequest>;
    try {
      request = httpsRequest(
        {
          hostname: PROFILE.listen.host,
          port: PROFILE.listen.port,
          path: input.path,
          method: 'POST',
          headers: { ...input.headers, 'content-length': String(body.byteLength) },
          ca: input.certificate,
          rejectUnauthorized: true,
          minVersion: 'TLSv1.3',
          maxVersion: 'TLSv1.3',
          timeout: REQUEST_TIMEOUT_MS,
          // Node's global HTTPS agent keeps sockets alive by default. Each CLI
          // exchange is deliberately isolated so no authenticated connection
          // survives the request that owns it.
          agent: false,
        },
        (response) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          let responseEnded = false;
          let chunksCleared = false;
          const clearChunks = (): void => {
            if (chunksCleared) return;
            chunksCleared = true;
            for (const chunk of chunks) chunk.fill(0);
            chunks.length = 0;
            clearActiveResponse = (): void => undefined;
          };
          clearActiveResponse = clearChunks;
          const rejectResponse = (error: unknown): void => {
            clearChunks();
            rejectOnce(error);
          };

          response.on('data', (chunk: Buffer | string) => {
            const copy = Buffer.isBuffer(chunk) ? Buffer.from(chunk) : Buffer.from(chunk, 'utf8');
            if (settled) {
              copy.fill(0);
              return;
            }
            bytes += copy.byteLength;
            if (bytes > RESPONSE_MAX_BYTES) {
              copy.fill(0);
              rejectResponse(new LocalRealTextAlphaClientError());
              response.destroy();
              return;
            }
            chunks.push(copy);
          });
          response.once('error', rejectResponse);
          response.once('aborted', () => rejectResponse(new LocalRealTextAlphaClientError()));
          response.once('close', () => {
            if (!responseEnded) rejectResponse(new LocalRealTextAlphaClientError());
          });
          response.once('end', () => {
            responseEnded = true;
            if (settled) {
              clearChunks();
              return;
            }
            const responseBody = Buffer.concat(chunks);
            try {
              const result = {
                statusCode: response.statusCode ?? 0,
                headers: response.headers,
                body: responseBody.toString('utf8'),
              };
              settled = true;
              resolvePromise(result);
            } finally {
              responseBody.fill(0);
              clearChunks();
            }
          });
        },
      );
    } catch (error) {
      rejectOnce(error);
      return;
    }
    request.once('finish', clearBody);
    request.once('timeout', () => request.destroy(new LocalRealTextAlphaClientError()));
    request.once('error', rejectOnce);
    try {
      request.end(body);
    } catch (error) {
      request.destroy();
      rejectOnce(error);
    }
  });
}

function fail(): never {
  throw new LocalRealTextAlphaClientError();
}
