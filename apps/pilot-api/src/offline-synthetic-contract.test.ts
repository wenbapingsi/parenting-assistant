import { describe, expect, it } from 'vitest';

import {
  createLocalPilotOfflineReceipt,
  localPilotReceiptSha256,
  parseLocalPilotOfflineReceipt,
  renderLocalPilotOutputComplete,
  renderLocalPilotPgdataCompletionMarker,
} from './offline-synthetic-contract.js';

const NONCE = 'a'.repeat(64);
const DIGEST = 'b'.repeat(64);
const IMAGE_ID = `sha256:${'c'.repeat(64)}`;
const HUSBAND_EXPIRES_AT = '2099-01-01T00:00:00.000Z';
const HUSBAND_UNUSED_EXPIRES_AT = '2099-01-01T00:05:00.000Z';
const WIFE_EXPIRES_AT = '2099-01-01T00:10:00.000Z';
const RECEIPT =
  '{"contract":"local-pilot-synthetic-initialization-receipt-v1",' +
  '"profile":"local-pilot-synthetic-https-v1",' +
  `"initializerImageId":"${IMAGE_ID}",` +
  `"initializationNonce":"${NONCE}",` +
  '"volumeName":"parenting-assistant-local-pilot-postgresql-data-v1",' +
  '"migrations":[{"name":"0001_local_pilot_rls_contract.up.sql",' +
  '"sha256":"645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7"},' +
  '{"name":"0002_local_pilot_deletion_stop_use.up.sql",' +
  '"sha256":"c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae"},' +
  '{"name":"0003_local_pilot_purge_restore.up.sql",' +
  '"sha256":"6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432"},' +
  '{"name":"0004_local_pilot_child_profiles.up.sql",' +
  '"sha256":"886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e"}],' +
  '"principals":{"householdId":"00000000-0000-7000-8000-000000000041",' +
  '"husbandMemberId":"00000000-0000-7000-8000-000000000042",' +
  '"wifeMemberId":"00000000-0000-7000-8000-000000000043"},' +
  `"proofs":{"husband":{"expiresAt":"${HUSBAND_EXPIRES_AT}"},` +
  `"husbandUnused":{"expiresAt":"${HUSBAND_UNUSED_EXPIRES_AT}"},` +
  `"wife":{"expiresAt":"${WIFE_EXPIRES_AT}"}}}`;

describe('offline synthetic initialization contract', () => {
  it('renders and parses one exact canonical receipt', () => {
    const receipt = JSON.stringify(
      createLocalPilotOfflineReceipt(
        IMAGE_ID,
        NONCE,
        HUSBAND_EXPIRES_AT,
        HUSBAND_UNUSED_EXPIRES_AT,
        WIFE_EXPIRES_AT,
      ),
    );

    expect(receipt).toBe(RECEIPT);
    expect(parseLocalPilotOfflineReceipt(receipt, IMAGE_ID, NONCE)).toEqual(JSON.parse(RECEIPT));
    expect(localPilotReceiptSha256(receipt)).toBe(
      '90dd11b330ef9565a72035b04367e4740a0db566176efb76fd4a6bf93a1668a3',
    );
  });

  it('renders the exact publish completion and final PGDATA marker shapes', () => {
    expect(renderLocalPilotOutputComplete(IMAGE_ID, NONCE, DIGEST)).toBe(
      `{"contract":"local-pilot-synthetic-output-v1","initializerImageId":"${IMAGE_ID}",` +
        `"initializationNonce":"${NONCE}",` +
        `"receiptSha256":"${DIGEST}"}`,
    );
    expect(renderLocalPilotPgdataCompletionMarker(IMAGE_ID, NONCE, DIGEST)).toBe(
      `{"contract":"local-pilot-synthetic-v1","initializerImageId":"${IMAGE_ID}",` +
        `"initializationNonce":"${NONCE}",` +
        '"migrations":[{"name":"0001_local_pilot_rls_contract.up.sql",' +
        '"sha256":"645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7"},' +
        '{"name":"0002_local_pilot_deletion_stop_use.up.sql",' +
        '"sha256":"c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae"},' +
        '{"name":"0003_local_pilot_purge_restore.up.sql",' +
        '"sha256":"6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432"},' +
        '{"name":"0004_local_pilot_child_profiles.up.sql",' +
        '"sha256":"886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e"}],' +
        `"receiptSha256":"${DIGEST}",` +
        '"principals":{"householdId":"00000000-0000-7000-8000-000000000041",' +
        '"husbandMemberId":"00000000-0000-7000-8000-000000000042",' +
        '"wifeMemberId":"00000000-0000-7000-8000-000000000043"}}',
    );
  });

  it('fails closed on noncanonical or mismatched receipt input', () => {
    const canonical = JSON.parse(RECEIPT) as { migrations: unknown[] };
    const missingSuccessor = JSON.stringify({
      ...canonical,
      migrations: canonical.migrations.slice(0, 3),
    });
    const reordered = JSON.stringify({
      ...canonical,
      migrations: canonical.migrations.toReversed(),
    });
    for (const malformed of [
      `${RECEIPT}\n`,
      RECEIPT.replace('"contract":', '"extra":true,"contract":'),
      RECEIPT.replace(NONCE, 'b'.repeat(64)),
      RECEIPT.replace(HUSBAND_EXPIRES_AT, '2099-01-01T00:00:00Z'),
      RECEIPT.replace('00000000-0000-7000-8000-000000000041', 'not-the-household'),
      `{${RECEIPT.slice(1, -1).split(',').reverse().join(',')}}`,
      missingSuccessor,
      reordered,
    ]) {
      expect(() => parseLocalPilotOfflineReceipt(malformed, IMAGE_ID, NONCE)).toThrow(
        'LOCAL_PILOT_OFFLINE_INIT_FAILED',
      );
    }
  });

  it('rejects invalid nonce, digest, and proof instant syntax', () => {
    expect(() =>
      createLocalPilotOfflineReceipt(
        IMAGE_ID,
        'A'.repeat(64),
        HUSBAND_EXPIRES_AT,
        HUSBAND_UNUSED_EXPIRES_AT,
        WIFE_EXPIRES_AT,
      ),
    ).toThrow('LOCAL_PILOT_OFFLINE_INIT_FAILED');
    expect(() =>
      createLocalPilotOfflineReceipt(
        IMAGE_ID,
        `${NONCE}\n`,
        HUSBAND_EXPIRES_AT,
        HUSBAND_UNUSED_EXPIRES_AT,
        WIFE_EXPIRES_AT,
      ),
    ).toThrow('LOCAL_PILOT_OFFLINE_INIT_FAILED');
    expect(() =>
      createLocalPilotOfflineReceipt(
        IMAGE_ID,
        NONCE,
        'invalid',
        HUSBAND_UNUSED_EXPIRES_AT,
        WIFE_EXPIRES_AT,
      ),
    ).toThrow('LOCAL_PILOT_OFFLINE_INIT_FAILED');
    expect(() =>
      createLocalPilotOfflineReceipt(
        IMAGE_ID,
        NONCE,
        HUSBAND_EXPIRES_AT,
        'invalid',
        WIFE_EXPIRES_AT,
      ),
    ).toThrow('LOCAL_PILOT_OFFLINE_INIT_FAILED');
    expect(() => renderLocalPilotOutputComplete(IMAGE_ID, NONCE, 'c'.repeat(63))).toThrow(
      'LOCAL_PILOT_OFFLINE_INIT_FAILED',
    );
    expect(() => renderLocalPilotOutputComplete('not-an-image-id', NONCE, DIGEST)).toThrow(
      'LOCAL_PILOT_OFFLINE_INIT_FAILED',
    );
    expect(() => renderLocalPilotOutputComplete(`${IMAGE_ID}\n`, NONCE, DIGEST)).toThrow(
      'LOCAL_PILOT_OFFLINE_INIT_FAILED',
    );
    expect(() => renderLocalPilotOutputComplete(IMAGE_ID, NONCE, `${DIGEST}\n`)).toThrow(
      'LOCAL_PILOT_OFFLINE_INIT_FAILED',
    );
  });
});
