import { createHash, randomBytes } from 'node:crypto';
import { lstat, open, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { Client } from 'pg';

import { readManagedPilotIssuerSettings } from './managed-pilot-postgres.mjs';

const memberIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const help = [
  '签发或补发：npm run account:claim -- issue <家庭 UUID> <成员 UUID> <私有目录中的新文件绝对路径>',
  '撤回：npm run account:claim -- revoke <家庭 UUID> <成员 UUID>',
  '使用 PA_MANAGED_PG_* 连接设置和 ISSUER_ROLE、ISSUER_PASSWORD。成功后再将文件私下交给本人。',
].join('\n');

class ClaimFailure extends Error {}

async function validateDestination(path) {
  if (!isAbsolute(path) || path !== resolve(path)) {
    throw new ClaimFailure('领取码文件需要规范的绝对路径。');
  }
  const directory = dirname(path);
  const info = await lstat(directory);
  if (
    (await realpath(directory)) !== directory ||
    !info.isDirectory() ||
    info.uid !== process.geteuid?.() ||
    (info.mode & 0o7777) !== 0o700
  ) {
    throw new ClaimFailure('请使用本人拥有的仓库外 0700 私有目录。');
  }
  for (let ancestor = directory; ; ancestor = dirname(ancestor)) {
    if (
      await lstat(join(ancestor, '.git')).then(
        () => true,
        (error) => {
          if (error.code === 'ENOENT') return false;
          throw error;
        },
      )
    )
      throw new ClaimFailure('请将领取码交付文件保存在代码仓库之外。');
    if (ancestor === dirname(ancestor)) break;
  }
  return directory;
}

// A new file is durable before BEGIN. It only becomes a usable credential when
// the database transaction commits and the operator receives "issued".
async function prepareFile(destination, code) {
  const directory = await validateDestination(destination);
  const file = await open(destination, 'wx', 0o600);
  let identity;
  try {
    identity = await file.stat({ bigint: true });
    await file.writeFile(code + '\n', 'ascii');
    await file.sync();
    const directoryFile = await open(directory, 'r');
    try {
      await directoryFile.sync();
    } finally {
      await directoryFile.close();
    }
    return identity;
  } catch (error) {
    // A failed initial fstat still leaves an open descriptor. Identify its
    // inode again before unlinking, since the destination may have changed.
    identity ??= await file.stat({ bigint: true }).catch(() => undefined);
    if (identity) await removeOwnFile(destination, identity).catch(() => undefined);
    throw error;
  } finally {
    await file.close();
  }
}

async function removeOwnFile(path, identity) {
  const actual = await lstat(path, { bigint: true });
  if (actual.dev === identity.dev && actual.ino === identity.ino) await unlink(path);
}

const issuerCheck = `
  SELECT current_user = $1 AND session_user = $1 AND current_database() = $2
     AND pg_catalog.current_setting('role') = 'none'
     AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
     AND pg_catalog.current_setting('server_version_num')::integer / 10000 = 17 AS ok
    FROM pg_catalog.pg_roles WHERE rolname = session_user`;

export async function runAccountClaim(args, env, newClient = (config) => new Client(config)) {
  const [action, householdId, memberId, destination] = args;
  if (
    !memberIdPattern.test(householdId ?? '') ||
    !memberIdPattern.test(memberId ?? '') ||
    !((action === 'issue' && args.length === 4) || (action === 'revoke' && args.length === 3))
  )
    throw new ClaimFailure(help);

  const settings = await readManagedPilotIssuerSettings(env).catch(() => {
    throw new ClaimFailure('请检查数据库连接设置及独立签发账号凭据。');
  });
  const { host, port, database, schemaName, users, ssl } = settings;
  const client = newClient({
    host,
    port,
    database,
    ...users.issuer,
    ssl,
    sslnegotiation: 'postgres',
    options: '-c search_path=pg_catalog',
    client_encoding: 'UTF8',
    application_name: 'offline-account-claim',
    connectionTimeoutMillis: 10_000,
    statement_timeout: 10_000,
    lock_timeout: 5_000,
  });
  let identity;
  let commitSent = false;
  let transaction = false;
  try {
    client.on('error', () => {}); // Connection failures surface through connect/query with a redacted response.
    await client.connect();
    const actor = await client.query(issuerCheck, [users.issuer.user, database]);
    if (actor.rows.length !== 1 || actor.rows[0].ok !== true) throw new Error();
    let digest = null;
    if (action === 'issue') {
      const code = randomBytes(32).toString('base64url');
      try {
        identity = await prepareFile(destination, code);
      } catch (error) {
        if (error instanceof ClaimFailure) throw error;
        throw new ClaimFailure('无法创建新的私有交付文件，请核对目录权限并使用未占用的路径。');
      }
      digest = createHash('sha256').update(code, 'ascii').digest();
    }
    await client.query('BEGIN');
    transaction = true;
    const { rows } = await client.query(
      `SELECT "${schemaName}".pa_local_pilot_manage_account_claim($1::uuid,$2::uuid,$3::text,$4::bytea) AS expiry`,
      [householdId, memberId, action, digest],
    );
    if (
      rows.length !== 1 ||
      (action === 'issue' ? !(rows[0].expiry instanceof Date) : rows[0].expiry !== null)
    )
      throw new Error();
    const expiresAt = action === 'issue' ? rows[0].expiry.toISOString() : undefined;
    commitSent = true;
    await client.query('COMMIT');
    return { status: action === 'issue' ? 'issued' : 'revoked', expiresAt };
  } catch (error) {
    if (commitSent)
      throw new ClaimFailure('提交结果未确认。请暂缓交付；使用新的文件路径补发，或重新撤回。');
    if (transaction) await client.query('ROLLBACK').catch(() => undefined);
    if (identity) await removeOwnFile(destination, identity).catch(() => undefined);
    if (error instanceof ClaimFailure) throw error;
    throw new ClaimFailure('操作未完成。请核对家庭、成员、账号状态、数据库版本和签发账号配置。');
  } finally {
    await client.end().catch(() => undefined);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') process.stdout.write(help + '\n');
  else {
    try {
      const result = await runAccountClaim(args, process.env);
      process.stdout.write(JSON.stringify(result) + '\n');
    } catch (error) {
      process.stderr.write(
        (error instanceof ClaimFailure ? error.message : '领取码操作未完成。') + '\n',
      );
      process.exitCode = 1;
    }
  }
}
