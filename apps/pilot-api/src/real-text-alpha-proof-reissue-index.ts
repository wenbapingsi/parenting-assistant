import process from 'node:process';

import {
  LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE,
  reissueLocalRealTextAlphaProof,
} from './real-text-alpha-proof-reissue.js';

try {
  if (process.argv.length !== 3) {
    throw new Error(LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE);
  }
  const member = process.argv[2];
  if (member !== 'husband' && member !== 'wife') {
    throw new Error(LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE);
  }
  const result = await reissueLocalRealTextAlphaProof({
    adminDatabaseUrl: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_ADMIN_DATABASE_URL'),
    member,
    proofRoot: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_PROOF_ROOT'),
    secretRoot: requiredEnvironment('PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT'),
  });
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch {
  process.exitCode = 1;
  process.stderr.write(`${LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE}\n`);
}

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.length === 0) {
    throw new Error(LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_ERROR_CODE);
  }
  return value;
}
