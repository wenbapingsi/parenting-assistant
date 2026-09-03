import process from 'node:process';

import {
  bootstrapLocalRealTextAlpha,
  LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE,
} from './real-text-alpha-bootstrap.js';

try {
  if (process.argv.length !== 2) throw new Error(LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE);
  const result = await bootstrapLocalRealTextAlpha({
    adminDatabaseUrl: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL'),
    proofRoot: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT'),
    secretRoot: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT'),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch {
  process.exitCode = 1;
  process.stderr.write(`${LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE}\n`);
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(LOCAL_REAL_TEXT_ALPHA_BOOTSTRAP_ERROR_CODE);
  }
  return value;
}
