import { Buffer } from 'node:buffer';
import { constants } from 'node:fs';
import { open, readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, normalize, sep } from 'node:path';
import process from 'node:process';
import { pathToFileURL, URL } from 'node:url';
import { TextDecoder } from 'node:util';

const FAILED = 'LOCAL_PILOT_RECOVERY_RUNNER_FAILED';
const SUCCESS = 'LOCAL_PILOT_RECOVERY_RUNNER_OK';
const DATABASE_URL_PATH = '/run/secrets/database-url';
const RUNNER_PATH = '/workspace/apps/pilot-api/dist/offline-purge-recovery-runner.js';
const SOCKET_DIRECTORY = '/run/parenting-pilot-recovery/postgresql';
const DATABASE_NAME = 'parenting_pilot_synthetic_v1';
const MAINTENANCE_ROLE = 'parenting_pilot_synthetic_maintenance_v1';
const PASSWORD_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const MAX_SECRET_BYTES = 2_048;
const UTF8 = new TextDecoder('utf-8', { fatal: true });

let secretBytes;
let passwordBytes;
let parsedUrl;
let databaseUrl;
try {
  assertCleanInvocation();
  secretBytes = await readStablePrivateSecret();
  databaseUrl = UTF8.decode(secretBytes);
  parsedUrl = parseExactMaintenanceUrl(databaseUrl);
  passwordBytes = Buffer.from(parsedUrl.password, 'utf8');
  await invokeExactRunner(databaseUrl);
} catch {
  process.stderr.write(`${FAILED}\n`);
  process.exitCode = 70;
} finally {
  if (parsedUrl !== undefined) parsedUrl.password = '';
  databaseUrl = undefined;
  passwordBytes?.fill(0);
  secretBytes?.fill(0);
}

function assertCleanInvocation() {
  if (process.argv.length !== 2) fail();
  for (const name of ['DATABASE_URL', 'PGPASSWORD', 'PGPASSFILE', 'PGSERVICE', 'PGSERVICEFILE']) {
    if (Object.hasOwn(process.env, name)) fail();
  }
  if (process.env.HOME !== '/nonexistent' || process.env.NODE_ENV !== 'production') fail();
}

async function readStablePrivateSecret() {
  await assertReadOnlyMount(DATABASE_URL_PATH);
  let handle;
  let bytes;
  try {
    handle = await open(DATABASE_URL_PATH, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    assertExactSecretMetadata(before);
    bytes = Buffer.alloc(Number(before.size));
    const read = await handle.read(bytes, 0, bytes.length, 0);
    if (read.bytesRead !== bytes.length) fail();
    const after = await handle.stat({ bigint: true });
    assertSameStableFile(before, after);
    if ((await realpath(DATABASE_URL_PATH)) !== DATABASE_URL_PATH) fail();
    return bytes;
  } catch {
    bytes?.fill(0);
    fail();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function assertExactSecretMetadata(stats) {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== 1n ||
    stats.size < 1n ||
    stats.size > BigInt(MAX_SECRET_BYTES) ||
    (stats.mode & 0o7777n) !== 0o400n ||
    stats.uid === 0n ||
    stats.gid === 0n ||
    stats.uid === 999n ||
    stats.gid === 999n
  ) {
    fail();
  }
}

function assertSameStableFile(before, after) {
  for (const key of ['dev', 'ino', 'mode', 'nlink', 'uid', 'gid', 'size', 'mtimeNs', 'ctimeNs']) {
    if (before[key] !== after[key]) fail();
  }
}

async function assertReadOnlyMount(path) {
  if (!isAbsolute(path) || normalize(path) !== path) fail();
  const mountInfo = await readFile('/proc/self/mountinfo', 'utf8');
  let match;
  for (const line of mountInfo.split('\n')) {
    if (line === '') continue;
    const separator = line.indexOf(' - ');
    if (separator < 0) fail();
    const fields = line.slice(0, separator).split(' ');
    if (fields.length < 6) fail();
    const mountPoint = decodeMountField(fields[4]);
    if (path !== mountPoint && !path.startsWith(`${mountPoint}${sep}`)) continue;
    if (match === undefined || mountPoint.length > match.mountPoint.length) {
      match = { mountPoint, options: fields[5].split(',') };
    }
  }
  if (match === undefined || !match.options.includes('ro') || match.options.includes('rw')) fail();
}

function decodeMountField(value) {
  return value.replaceAll(/\\(?:040|011|012|134)/gu, (encoded) => {
    switch (encoded) {
      case '\\040':
        return ' ';
      case '\\011':
        return '\t';
      case '\\012':
        return '\n';
      case '\\134':
        return '\\';
      default:
        fail();
    }
  });
}

function parseExactMaintenanceUrl(value) {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > MAX_SECRET_BYTES ||
    value.includes('\0') ||
    value.includes('\r') ||
    value.includes('\n')
  ) {
    fail();
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    fail();
  }
  if (
    url.toString() !== value ||
    url.protocol !== 'postgresql:' ||
    url.username !== MAINTENANCE_ROLE ||
    !PASSWORD_PATTERN.test(url.password) ||
    url.hostname !== 'localhost' ||
    url.port !== '' ||
    url.pathname !== `/${DATABASE_NAME}` ||
    url.hash !== '' ||
    url.searchParams.size !== 1 ||
    url.searchParams.get('host') !== SOCKET_DIRECTORY
  ) {
    fail();
  }
  return url;
}

async function invokeExactRunner(url) {
  const stats = await exactRunnerStats();
  if (stats.size < 1n || stats.size > 1_048_576n) fail();
  let module;
  try {
    module = await import(pathToFileURL(RUNNER_PATH).href);
  } catch {
    fail();
  }
  if (typeof module.runLocalPilotRecovery !== 'function') fail();
  const result = await module.runLocalPilotRecovery(
    Object.freeze({ databaseUrl: url, socketDirectory: SOCKET_DIRECTORY }),
  );
  if (result !== SUCCESS) fail();
}

async function exactRunnerStats() {
  let handle;
  try {
    handle = await open(RUNNER_PATH, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await handle.stat({ bigint: true });
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n) fail();
    const after = await handle.stat({ bigint: true });
    assertSameStableFile(before, after);
    if ((await realpath(RUNNER_PATH)) !== RUNNER_PATH || dirname(RUNNER_PATH) === RUNNER_PATH)
      fail();
    return after;
  } catch {
    fail();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

function fail() {
  throw new Error(FAILED);
}
