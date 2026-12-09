import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '@parenting-assistant/config';
import { startLocalPilotRealTextAlphaHttpsService } from '../apps/pilot-api/dist/real-text-alpha-https-service.js';
import { buildLocalRealTextAlphaRuntimeEnvironment } from './local-real-text-alpha.mjs';

const origin = 'https://family.deployment.test';
const browserHeaders = {
  host: new URL(origin).host,
  origin,
  'sec-fetch-site': 'same-origin',
  'sec-fetch-mode': 'cors',
  'sec-fetch-dest': 'empty',
};
const loginOptions = '/v1/auth/login-options';

export async function prepareSyntheticBundle(dir, databaseUrl) {
  await mkdir(dir, { mode: 0o700 });
  const key = () => randomBytes(32).toString('base64url');
  const keyring = {
    activeKeyId: 'fixture',
    fingerprintKeyId: 'fixture',
    keys: [{ keyId: 'fixture', masterKey: key() }],
  };
  for (const [name, value] of Object.entries({
    'database-url': databaseUrl,
    'paf2-keyring.json': JSON.stringify(keyring),
    'proof-signing-key': key(),
    'session-signing-key': key(),
    'request-id-key': key(),
  })) {
    await writeFile(join(dir, name), value, { flag: 'wx', mode: 0o400 });
  }
  const privateKey = join(dir, 'tls-private-key.pem');
  const certificate = join(dir, 'tls-certificate.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      // LibreSSL can encode explicit parameters for this curve, which Chrome rejects.
      '-pkeyopt',
      'ec_param_enc:named_curve',
      '-nodes',
      '-sha256',
      '-subj',
      '/CN=localhost',
      '-days',
      '3',
      '-addext',
      'subjectAltName=IP:127.0.0.1,DNS:localhost',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
      '-addext',
      'extendedKeyUsage=serverAuth',
      '-out',
      certificate,
      '-keyout',
      privateKey,
    ],
    { stdio: 'ignore', timeout: 10000 },
  );
  await Promise.all([chmod(certificate, 0o400), chmod(privateKey, 0o400)]);
  return readFile(certificate);
}

async function listen(server, host) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, resolve);
  });
  return server.address().port;
}

async function close(server) {
  await new Promise((resolve) => server.close(resolve));
}

async function request(transport, options) {
  return new Promise((resolve, reject) => {
    const req = transport.get({ agent: false, ...options }, async (res) => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      } catch (error) {
        reject(error);
      }
    });
    req.setTimeout(5000, () => req.destroy(new Error('fixture request timed out')));
    req.once('error', reject);
  });
}

export async function prepareWebDeployment(root, { database, schema, roles, port }, publicOrigin) {
  const bundle = join(root, 'bundle');
  const databaseUrl =
    'postgresql://' +
    roles.RUNTIME +
    ':' +
    roles.RUNTIME +
    '-ci-only@127.0.0.1:' +
    port +
    '/' +
    database;
  const ca = await prepareSyntheticBundle(bundle, databaseUrl);
  const environment = {
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: bundle,
    PA_LISTEN_HOST: '127.0.0.1',
    PA_PUBLIC_ORIGIN: publicOrigin,
    PA_DATABASE_URL: databaseUrl,
    PA_DB_HOST: '127.0.0.1',
    PA_DB_PORT: String(port),
    PA_DB_NAME: database,
    PA_DB_SCHEMA: schema,
    PA_DB_RUNTIME_ROLE: roles.RUNTIME,
    PA_DB_ISSUER_ROLE: roles.ISSUER,
    PA_DB_MAINTENANCE_ROLE: roles.MAINTENANCE,
    PA_LOG_LEVEL: 'silent',
  };
  return { ca, environment, databaseUrl };
}

export async function verifyWebDeployment(target) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pa-web-config-'));
  const servers = [];
  let service;
  try {
    const { ca, environment, databaseUrl } = await prepareWebDeployment(root, target, origin);
    const reserve = http.createServer();
    const backendPort = await listen(reserve, '127.0.0.1');
    await close(reserve);
    environment.PA_LISTEN_PORT = String(backendPort);
    const start = (trusted) =>
      startLocalPilotRealTextAlphaHttpsService({
        config: loadConfig(
          buildLocalRealTextAlphaRuntimeEnvironment(
            { ...environment, PA_TRUSTED_PROXIES: trusted },
            databaseUrl,
            { node: process.versions.node, npm: '11' },
          ),
        ),
      });
    const get = (path, headers = {}) =>
      request(https, {
        hostname: '127.0.0.1',
        servername: 'localhost',
        port: backendPort,
        ca,
        path,
        headers: { ...browserHeaders, ...headers },
      });
    service = await start('127.0.0.1');
    assert.equal((await get('/readyz')).status, 200);
    assert.equal(
      (await get('/readyz', { host: 'unconfigured.test', 'x-forwarded-host': browserHeaders.host }))
        .status,
      403,
    );
    assert.equal((await get('/readyz', { origin: 'https://unconfigured.test' })).status, 403);

    // Forward the immediate client socket address, as the configured proxy does.
    // Linux routes 127/8 over lo even when Docker has IPv6 disabled. On macOS,
    // use ::1 for the second client without adding a loopback alias.
    const passed = [];
    for (const host of ['127.0.0.1', process.platform === 'linux' ? '127.0.0.2' : '::1']) {
      const proxy = http.createServer(async (incoming, outgoing) => {
        try {
          const response = await get(loginOptions, {
            'x-forwarded-for': incoming.socket.remoteAddress,
          });
          outgoing.writeHead(response.status, response.headers).end(response.body);
        } catch {
          outgoing.writeHead(502).end();
        }
      });
      const proxyPort = await listen(proxy, host);
      servers.push(proxy);
      passed.push(() =>
        request(http, { hostname: host, localAddress: host, port: proxyPort, path: '/' }),
      );
    }
    const first = await passed[0]();
    assert.equal(first.status, 200);
    const methods = JSON.parse(first.body);
    assert.equal(methods.quickLogin, false);
    assert.equal(methods.proofLogin, false);
    assert.equal(methods.passkeyLogin, true);
    const remaining = (response) => {
      assert.equal(response.status, 200);
      const value = Number(response.headers['x-ratelimit-remaining']);
      assert.ok(Number.isInteger(value));
      return value;
    };
    const available = remaining(await passed[0]());
    assert.equal(available, remaining(first) - 1);
    assert.equal(remaining(await passed[1]()), remaining(first));
    for (let used = 0; used < available; used++) {
      assert.equal((await passed[0]()).status, 200);
    }
    const exhausted = await passed[0]();
    assert.equal(exhausted.status, 429);
    assert.equal(JSON.parse(exhausted.body).code, 'rate_limited');
    assert.equal(remaining(await passed[1]()), remaining(first) - 1);

    for (const allowlist of ['', '192.0.2.99']) {
      await service.close();
      service = undefined;
      service = await start(allowlist);
      const fromFirst = await get(loginOptions, { 'x-forwarded-for': '192.0.2.1' });
      const fromSecond = await get(loginOptions, { 'x-forwarded-for': '192.0.2.2' });
      assert.equal(remaining(fromSecond), remaining(fromFirst) - 1);
    }
    process.stdout.write(
      'B1/B3: alternate HTTPS listener, public origin and runtime database passed; trusted proxy clients received separate rate limits and direct requests shared their socket limit.\n',
    );
  } finally {
    try {
      await Promise.all(servers.map(close));
    } finally {
      try {
        await service?.close();
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
}
