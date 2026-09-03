import process from 'node:process';

import {
  LOCAL_PILOT_OFFLINE_INIT_FAILED,
  assertLocalPilotInitializationNonce,
  assertLocalPilotInitializerImageId,
} from './offline-synthetic-contract.js';
import {
  prepareLocalPilotSyntheticOfflineInitialization,
  sealLocalPilotSyntheticOfflineOutput,
  writeLocalPilotSyntheticPgdataCompletionMarker,
} from './offline-synthetic-initializer.js';

const mode = process.argv[2];

try {
  if (process.argv.length !== 3) fail();
  const initializerImageId = process.env['PA_LOCAL_PILOT_INIT_IMAGE_ID'];
  assertLocalPilotInitializerImageId(initializerImageId);
  const nonce = process.env['PA_LOCAL_PILOT_INIT_NONCE'];
  assertLocalPilotInitializationNonce(nonce);
  const outputUid = exactPositiveIdentity(process.env['PA_LOCAL_PILOT_OUTPUT_UID']);
  const outputGid = exactPositiveIdentity(process.env['PA_LOCAL_PILOT_OUTPUT_GID']);
  switch (mode) {
    case 'prepare':
      await prepareLocalPilotSyntheticOfflineInitialization(
        initializerImageId,
        nonce,
        outputUid,
        outputGid,
      );
      break;
    case 'seal-output':
      await sealLocalPilotSyntheticOfflineOutput(initializerImageId, nonce, outputUid, outputGid);
      break;
    case 'write-marker':
      await writeLocalPilotSyntheticPgdataCompletionMarker(
        initializerImageId,
        nonce,
        outputUid,
        outputGid,
      );
      break;
    default:
      fail();
  }
} catch {
  process.exitCode = 70;
}

function exactPositiveIdentity(value: unknown): number {
  if (typeof value !== 'string' || /^[1-9][0-9]{0,9}$/u.exec(value)?.[0] !== value) {
    fail();
  }
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result > 2_147_483_647) fail();
  return result;
}

function fail(): never {
  throw new Error(LOCAL_PILOT_OFFLINE_INIT_FAILED);
}
