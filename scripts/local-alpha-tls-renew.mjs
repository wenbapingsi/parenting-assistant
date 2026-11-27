import { execFile } from 'node:child_process';
import { constants as cryptoConstants, X509Certificate } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import process from 'node:process';
import { createSecureContext } from 'node:tls';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const DEFAULT_SECRET_ROOT = join(homedir(), '.parenting-assistant-alpha-private', 'alpha-secrets');
const CERTIFICATE_FILE = 'tls-certificate.pem';
const PRIVATE_KEY_FILE = 'tls-private-key.pem';
const RENEW_BEFORE_MS = 7 * 24 * 60 * 60 * 1_000;
const MIN_CERTIFICATE_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const MAX_CERTIFICATE_LIFETIME_MS = 397 * 24 * 60 * 60 * 1_000;
const SERVER_AUTH_OID = '1.3.6.1.5.5.7.3.1';
const ALLOWED_SIGNATURE_OIDS = new Set([
  '1.2.840.113549.1.1.11',
  '1.2.840.113549.1.1.12',
  '1.2.840.10045.4.3.2',
  '1.2.840.10045.4.3.3',
]);

export class LocalAlphaTlsRenewError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LocalAlphaTlsRenewError';
    this.code = code;
  }
}

export async function runLocalAlphaTlsRenewCommand(
  arguments_ = [],
  environment = process.env,
  dependencies = defaultDependencies(),
  output = process.stdout,
) {
  if (arguments_.length !== 0) invalidUsage();
  const secretRoot = requiredSecretRoot(environment);
  const now = dependencies.now();
  const current = await dependencies.inspect(secretRoot, now);
  if (current.coversLocalhost !== false && current.validToMs - now.getTime() >= RENEW_BEFORE_MS) {
    output.write(
      `本地 HTTPS 证书仍有效至 ${new Date(current.validToMs).toISOString()}，无需续签。\n`,
    );
    return 0;
  }
  await dependencies.assertPortFree();
  const renewed = await dependencies.renew(secretRoot, now);
  output.write(
    `本地 HTTPS 证书已续签至 ${new Date(renewed.validToMs).toISOString()}；数据库、proof、provider 配置和家庭资料均未改变。\n`,
  );
  return 0;
}

function defaultDependencies() {
  return Object.freeze({
    now: () => new Date(),
    inspect: inspectTlsPair,
    assertPortFree,
    renew: renewTlsPair,
  });
}

function requiredSecretRoot(environment) {
  const configured = environment.PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT;
  if (configured === undefined) return DEFAULT_SECRET_ROOT;
  if (
    typeof configured !== 'string' ||
    configured.trim() !== configured ||
    configured.length === 0
  ) {
    throw new LocalAlphaTlsRenewError(
      'ALPHA_TLS_RENEW_ROOT_INVALID',
      'PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT 必须是现有私有 bundle 的绝对路径。',
    );
  }
  return configured;
}

async function inspectTlsPair(secretRoot, now) {
  const root = await exactPrivateRoot(secretRoot);
  const certificatePath = join(root, CERTIFICATE_FILE);
  const privateKeyPath = join(root, PRIVATE_KEY_FILE);
  await Promise.all([assertPrivateFile(certificatePath), assertPrivateFile(privateKeyPath)]);
  const [certificateBytes, privateKeyBytes] = await Promise.all([
    readFile(certificatePath),
    readFile(privateKeyPath),
  ]);
  try {
    return inspectPairBytes(certificateBytes, privateKeyBytes, now, false);
  } catch {
    throw new LocalAlphaTlsRenewError(
      'ALPHA_TLS_RENEW_SOURCE_INVALID',
      '现有本地 TLS 文件不符合固定证书/密钥合同，已拒绝覆盖。',
    );
  } finally {
    certificateBytes.fill(0);
    privateKeyBytes.fill(0);
  }
}

async function renewTlsPair(secretRoot, now) {
  const root = await exactPrivateRoot(secretRoot);
  const certificatePath = join(root, CERTIFICATE_FILE);
  const privateKeyPath = join(root, PRIVATE_KEY_FILE);
  const stage = await mkdtemp(join(dirname(root), '.parenting-alpha-tls-renew-'));
  await chmod(stage, 0o700);
  const stagedCertificate = join(stage, 'new-certificate.pem');
  const stagedPrivateKey = join(stage, 'new-private-key.pem');
  const backupCertificate = join(stage, 'old-certificate.pem');
  const backupPrivateKey = join(stage, 'old-private-key.pem');
  let certificateReplaced = false;
  let privateKeyReplaced = false;
  try {
    await copyFile(certificatePath, backupCertificate, fsConstants.COPYFILE_EXCL);
    await copyFile(privateKeyPath, backupPrivateKey, fsConstants.COPYFILE_EXCL);
    await Promise.all([chmod(backupCertificate, 0o400), chmod(backupPrivateKey, 0o400)]);
    await generateTlsPair(stage, stagedCertificate, stagedPrivateKey);
    const [certificateBytes, privateKeyBytes] = await Promise.all([
      readFile(stagedCertificate),
      readFile(stagedPrivateKey),
    ]);
    let generated;
    try {
      generated = inspectPairBytes(certificateBytes, privateKeyBytes, now, true);
    } finally {
      certificateBytes.fill(0);
      privateKeyBytes.fill(0);
    }
    await rename(stagedCertificate, certificatePath);
    certificateReplaced = true;
    await rename(stagedPrivateKey, privateKeyPath);
    privateKeyReplaced = true;
    await inspectTlsPair(root, now);
    return generated;
  } catch {
    await restoreTlsPair({
      certificatePath,
      privateKeyPath,
      backupCertificate,
      backupPrivateKey,
      certificateReplaced,
      privateKeyReplaced,
    });
    throw new LocalAlphaTlsRenewError(
      'ALPHA_TLS_RENEW_FAILED',
      '本地 HTTPS 证书续签失败；旧证书/密钥已尽力恢复，未修改数据库或其他私有配置。',
    );
  } finally {
    for (const path of [stagedCertificate, stagedPrivateKey, backupCertificate, backupPrivateKey]) {
      await unlink(path).catch((error) => {
        if (error?.code !== 'ENOENT') throw error;
      });
    }
    await rmdir(stage).catch(() => undefined);
  }
}

async function generateTlsPair(stage, certificate, privateKey) {
  await execFileAsync(
    '/usr/bin/openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-pkeyopt',
      'ec_param_enc:named_curve',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=parenting-local-real-text-alpha',
      '-days',
      '365',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'keyUsage=critical,digitalSignature',
      '-addext',
      'extendedKeyUsage=serverAuth',
      '-keyout',
      privateKey,
      '-out',
      certificate,
    ],
    {
      cwd: stage,
      env: { LANG: 'C', LC_ALL: 'C', PATH: '/usr/bin:/bin' },
      timeout: 10_000,
      maxBuffer: 16_384,
    },
  );
  await Promise.all([chmod(certificate, 0o400), chmod(privateKey, 0o400)]);
}

function inspectPairBytes(certificateBytes, privateKeyBytes, now, requireCurrent) {
  createSecureContext({
    cert: certificateBytes,
    key: privateKeyBytes,
    minVersion: 'TLSv1.3',
    maxVersion: 'TLSv1.3',
    secureOptions: cryptoConstants.SSL_OP_NO_TICKET,
  });
  const certificate = new X509Certificate(certificateBytes);
  const validFromMs = certificate.validFromDate.getTime();
  const validToMs = certificate.validToDate.getTime();
  const lifetimeMs = validToMs - validFromMs;
  const coversLocalhost =
    certificate.subjectAltName === 'IP Address:127.0.0.1, DNS:localhost' &&
    certificate.checkHost('localhost', { subject: 'never' }) === 'localhost';
  if (
    !Number.isSafeInteger(validFromMs) ||
    !Number.isSafeInteger(validToMs) ||
    (requireCurrent && (now.getTime() < validFromMs || now.getTime() >= validToMs)) ||
    lifetimeMs < MIN_CERTIFICATE_LIFETIME_MS ||
    lifetimeMs > MAX_CERTIFICATE_LIFETIME_MS ||
    certificate.ca ||
    (!coversLocalhost &&
      (requireCurrent || certificate.subjectAltName !== 'IP Address:127.0.0.1')) ||
    certificate.checkIP('127.0.0.1') !== '127.0.0.1' ||
    certificate.keyUsage.length !== 1 ||
    certificate.keyUsage[0] !== SERVER_AUTH_OID ||
    !ALLOWED_SIGNATURE_OIDS.has(certificate.signatureAlgorithmOid) ||
    !allowedPublicKey(certificate)
  ) {
    throw new TypeError('Invalid local TLS pair');
  }
  return Object.freeze({ validFromMs, validToMs, coversLocalhost });
}

function allowedPublicKey(certificate) {
  const publicKey = certificate.publicKey;
  const details = publicKey.asymmetricKeyDetails;
  if (publicKey.asymmetricKeyType === 'rsa') {
    return details?.modulusLength === 3_072 || details?.modulusLength === 4_096;
  }
  if (publicKey.asymmetricKeyType === 'ec') {
    return details?.namedCurve === 'prime256v1' || details?.namedCurve === 'secp384r1';
  }
  return false;
}

async function restoreTlsPair(input) {
  if (input.certificateReplaced) {
    await rename(input.backupCertificate, input.certificatePath).catch(() => undefined);
  }
  if (input.privateKeyReplaced) {
    await rename(input.backupPrivateKey, input.privateKeyPath).catch(() => undefined);
  }
}

async function exactPrivateRoot(secretRoot) {
  if (!isAbsolute(secretRoot) || secretRoot.includes('\0')) invalidRoot();
  let metadata;
  let resolved;
  try {
    [metadata, resolved] = await Promise.all([lstat(secretRoot), realpath(secretRoot)]);
  } catch {
    invalidRoot();
  }
  if (
    !metadata.isDirectory() ||
    metadata.isSymbolicLink() ||
    (metadata.mode & 0o777) !== 0o700 ||
    resolved !== secretRoot ||
    (typeof process.getuid === 'function' && metadata.uid !== process.getuid())
  ) {
    invalidRoot();
  }
  return resolved;
}

async function assertPrivateFile(path) {
  const metadata = await lstat(path);
  if (
    !metadata.isFile() ||
    metadata.isSymbolicLink() ||
    metadata.nlink !== 1 ||
    (metadata.mode & 0o777) !== 0o400 ||
    (typeof process.getuid === 'function' && metadata.uid !== process.getuid())
  ) {
    throw new TypeError('Invalid private TLS file');
  }
}

async function assertPortFree() {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(
        new LocalAlphaTlsRenewError(
          'ALPHA_TLS_RENEW_SERVICE_RUNNING',
          '127.0.0.1:3444 正在使用；请先运行 npm run alpha:web:stop，再续签证书。',
        ),
      ),
    );
    server.listen({ host: '127.0.0.1', port: 3444, exclusive: true }, () => {
      server.close((error) => (error === undefined ? resolve() : reject(error)));
    });
  });
}

function invalidRoot() {
  throw new LocalAlphaTlsRenewError(
    'ALPHA_TLS_RENEW_ROOT_INVALID',
    '私有 runtime bundle 根目录不存在、不是 0700 实目录或不属于当前用户。',
  );
}

function invalidUsage() {
  throw new LocalAlphaTlsRenewError(
    'ALPHA_TLS_RENEW_COMMAND_INVALID',
    '用法：node scripts/local-alpha-tls-renew.mjs',
  );
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    process.exitCode = await runLocalAlphaTlsRenewCommand(process.argv.slice(2));
  } catch (error) {
    const normalized =
      error instanceof LocalAlphaTlsRenewError
        ? error
        : new LocalAlphaTlsRenewError(
            'ALPHA_TLS_RENEW_FAILED',
            '本地 HTTPS 证书续签失败；未修改数据库或其他私有配置。',
          );
    process.stderr.write(`${normalized.code}\n${normalized.message}\n`);
    process.exitCode = 1;
  }
}
