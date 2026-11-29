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
  '"sha256":"886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e"},' +
  '{"name":"0005_local_pilot_conversations.up.sql",' +
  '"sha256":"3a5e6552e35ee9ed90492c1f197b6c999e21dbc13ba5a154d48f42109a641b82"},' +
  '{"name":"0006_local_pilot_child_profile_lifecycle.up.sql",' +
  '"sha256":"57704b9f370eed2e7cc346cf525885851a2ae7825ac995cabeb9dfa36078e477"},' +
  '{"name":"0007_local_pilot_conversation_row_lock_privilege.up.sql",' +
  '"sha256":"745a16e1f442638f7125b8185524a4e9c6fd859e5dbfca73c3add99310736f90"},' +
  '{"name":"0008_local_pilot_asq3_reports.up.sql",' +
  '"sha256":"9b063a519220abf8101d6fc42ce836f0426d74f9ffa85ed3692e3d91e754b7d8"},' +
  '{"name":"0009_local_pilot_asq3_guided_workflow.up.sql",' +
  '"sha256":"250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0"},' +
  '{"name":"0010_local_pilot_structured_document_kinds.up.sql",' +
  '"sha256":"2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633"},' +
  '{"name":"0011_local_pilot_asq3_report_deletion.up.sql",' +
  '"sha256":"2bdf15ae409e6bdbd14a12496425e23e1fc54c9c3605c4360347e7a9e24308a3"},' +
  '{"name":"0012_local_pilot_child_toys_and_books.up.sql",' +
  '"sha256":"09f9df371ac854eb9406744a2129ba72bffdd94e1195c961ccb40c71f4225edb"},' +
  '{"name":"0013_local_pilot_child_resource_owner_privileges.up.sql",' +
  '"sha256":"f6fecf11c5cb64a776cc239904be295b89e791b3087fb97975a28e6ce0714242"},' +
  '{"name":"0014_local_pilot_health_exam_deletion.up.sql",' +
  '"sha256":"17d3c73080b67e980691887ab89cb52f861f5ae0392ef167bfae6963e9ff0d89"},' +
  '{"name":"0015_local_pilot_presentation_failure_code.up.sql",' +
  '"sha256":"199ccc186cd6bb7920ee819e581cbea8dce03850e99a4ba5f7c20efd2054c6da"},' +
  '{"name":"0016_local_pilot_child_growth_journals.up.sql",' +
  '"sha256":"d1ad4210d051db9d0f7469b67397f358617969ef6ec9cd2003dca939d5f521c3"},' +
  '{"name":"0017_local_pilot_structured_document_lineage.up.sql",' +
  '"sha256":"3ca14b7cfa9c4fa4eef8c4da4dc1d80d64109e313dc6fe425a67d94ce7805033"},' +
  '{"name":"0018_local_pilot_review_work_items.up.sql",' +
  '"sha256":"e556de01a918ed67608dad741bf36f7338e4419fd2bf811ea631bb2cd3b15c51"},' +
  '{"name":"0019_local_pilot_member_authority.up.sql",' +
  '"sha256":"7cffebd0ccbe994ba634960ad170d9f5b5f40d89111cd91c8a4661f44787e5b3"},' +
  '{"name":"0020_local_pilot_report_authority.up.sql",' +
  '"sha256":"d6af9da35dc656c7a0b2d2cc065499d2690da612f1d42a01185248661d29cf2c"},' +
  '{"name":"0021_local_pilot_growth_authority.up.sql",' +
  '"sha256":"37c236aa586703e1f5745719f4bfad5e78f050d8e5c206ee1ebac1a1c9eb18ce"},' +
  '{"name":"0022_local_pilot_member_governance.up.sql",' +
  '"sha256":"29254f4312730ca72249012e97c2a6e34426ebe25aca636ac323c8e9078ba1cb"},' +
  '{"name":"0023_local_pilot_member_accounts.up.sql",' +
  '"sha256":"7c52dc8784c78502d01bbe69298dd685a395a502fff29f00ba22df98b2bb7075"},' +
  '{"name":"0024_local_pilot_account_claims.up.sql",' +
  '"sha256":"b8e16559aac9b393ab70de85320380a77028d1cbd30f2c9a817f77f8ceec4415"},' +
  '{"name":"0025_local_pilot_web_passkeys.up.sql",' +
  '"sha256":"ac14d6f18a62ea4c95bb9f994f13b301ee4aa0842ffd39ffebb8ae607b48520f"},' +
  '{"name":"0026_local_pilot_admin_conversation_review.up.sql",' +
  '"sha256":"631b176a133fc3840b26e81acef410df3022b21562f488ff308b56b93ae32653"},' +
  '{"name":"0027_local_pilot_web_account_recovery.up.sql",' +
  '"sha256":"3a57583e4c162fa4fef759e73a4590322e6f7a9316b7a18f3cbd85c677888ff1"},' +
  '{"name":"0028_local_pilot_report_source_locations.up.sql",' +
  '"sha256":"873e91cb81900a7dcb523c83d314a9de7841dbed500bbd5b75fc046d6189393a"},' +
  '{"name":"0029_local_pilot_report_object_writes.up.sql",' +
  '"sha256":"5d271270e21dc4e0d12efb13713f7ef5ac3ac081aef832e82bb1a24c558bcada"},' +
  '{"name":"0030_local_pilot_knowledge_catalog.up.sql",' +
  '"sha256":"3fb380aa3e22aa231d8d9accdaefa95bfee709a608f6fbe1efc45a0d721bd18f"},' +
  '{"name":"0031_local_pilot_background_jobs.up.sql",' +
  '"sha256":"28dda2a36e4c80eff99e20e7eac29af5e629e6de2789866e2d836ee1b491ddb4"},' +
  '{"name":"0032_local_pilot_report_uploads.up.sql",' +
  '"sha256":"031a3e157a24176a94a7de6ab5e20595df7b8c0c2d54555a900162cc7971d5c7"},' +
  '{"name":"0033_local_pilot_report_review.up.sql",' +
  '"sha256":"c2897cee7f92302c5678a907e83ddc0a5c1857b7c08beafa0934c9c3c990a115"},' +
  '{"name":"0034_local_pilot_push_subscriptions.up.sql",' +
  '"sha256":"163797cb54d1579c551ccd8232161148ca589800cbb7a55ecdf1204a143ea930"},' +
  '{"name":"0035_local_pilot_push_dispatch.up.sql",' +
  '"sha256":"d3c0d7ee2873bfdd8f49fb3bcc64b5e1d56914f2e2e9ef375922ffb62a8baf77"},' +
  '{"name":"0036_local_pilot_web_rate_limit.up.sql",' +
  '"sha256":"dcca9d4c4b42bc44b6712cd94ffa6baf409d4f4adf77e68ad54e740a5eed404b"}],' +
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
      '314e69dfcbaa0935025e997495124f076efaa97d954400cdd95d0b3e0d01830e',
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
        '"sha256":"886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e"},' +
        '{"name":"0005_local_pilot_conversations.up.sql",' +
        '"sha256":"3a5e6552e35ee9ed90492c1f197b6c999e21dbc13ba5a154d48f42109a641b82"},' +
        '{"name":"0006_local_pilot_child_profile_lifecycle.up.sql",' +
        '"sha256":"57704b9f370eed2e7cc346cf525885851a2ae7825ac995cabeb9dfa36078e477"},' +
        '{"name":"0007_local_pilot_conversation_row_lock_privilege.up.sql",' +
        '"sha256":"745a16e1f442638f7125b8185524a4e9c6fd859e5dbfca73c3add99310736f90"},' +
        '{"name":"0008_local_pilot_asq3_reports.up.sql",' +
        '"sha256":"9b063a519220abf8101d6fc42ce836f0426d74f9ffa85ed3692e3d91e754b7d8"},' +
        '{"name":"0009_local_pilot_asq3_guided_workflow.up.sql",' +
        '"sha256":"250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0"},' +
        '{"name":"0010_local_pilot_structured_document_kinds.up.sql",' +
        '"sha256":"2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633"},' +
        '{"name":"0011_local_pilot_asq3_report_deletion.up.sql",' +
        '"sha256":"2bdf15ae409e6bdbd14a12496425e23e1fc54c9c3605c4360347e7a9e24308a3"},' +
        '{"name":"0012_local_pilot_child_toys_and_books.up.sql",' +
        '"sha256":"09f9df371ac854eb9406744a2129ba72bffdd94e1195c961ccb40c71f4225edb"},' +
        '{"name":"0013_local_pilot_child_resource_owner_privileges.up.sql",' +
        '"sha256":"f6fecf11c5cb64a776cc239904be295b89e791b3087fb97975a28e6ce0714242"},' +
        '{"name":"0014_local_pilot_health_exam_deletion.up.sql",' +
        '"sha256":"17d3c73080b67e980691887ab89cb52f861f5ae0392ef167bfae6963e9ff0d89"},' +
        '{"name":"0015_local_pilot_presentation_failure_code.up.sql",' +
        '"sha256":"199ccc186cd6bb7920ee819e581cbea8dce03850e99a4ba5f7c20efd2054c6da"},' +
        '{"name":"0016_local_pilot_child_growth_journals.up.sql",' +
        '"sha256":"d1ad4210d051db9d0f7469b67397f358617969ef6ec9cd2003dca939d5f521c3"},' +
        '{"name":"0017_local_pilot_structured_document_lineage.up.sql",' +
        '"sha256":"3ca14b7cfa9c4fa4eef8c4da4dc1d80d64109e313dc6fe425a67d94ce7805033"},' +
        '{"name":"0018_local_pilot_review_work_items.up.sql",' +
        '"sha256":"e556de01a918ed67608dad741bf36f7338e4419fd2bf811ea631bb2cd3b15c51"},' +
        '{"name":"0019_local_pilot_member_authority.up.sql",' +
        '"sha256":"7cffebd0ccbe994ba634960ad170d9f5b5f40d89111cd91c8a4661f44787e5b3"},' +
        '{"name":"0020_local_pilot_report_authority.up.sql",' +
        '"sha256":"d6af9da35dc656c7a0b2d2cc065499d2690da612f1d42a01185248661d29cf2c"},' +
        '{"name":"0021_local_pilot_growth_authority.up.sql",' +
        '"sha256":"37c236aa586703e1f5745719f4bfad5e78f050d8e5c206ee1ebac1a1c9eb18ce"},' +
        '{"name":"0022_local_pilot_member_governance.up.sql",' +
        '"sha256":"29254f4312730ca72249012e97c2a6e34426ebe25aca636ac323c8e9078ba1cb"},' +
        '{"name":"0023_local_pilot_member_accounts.up.sql",' +
        '"sha256":"7c52dc8784c78502d01bbe69298dd685a395a502fff29f00ba22df98b2bb7075"},' +
        '{"name":"0024_local_pilot_account_claims.up.sql",' +
        '"sha256":"b8e16559aac9b393ab70de85320380a77028d1cbd30f2c9a817f77f8ceec4415"},' +
        '{"name":"0025_local_pilot_web_passkeys.up.sql",' +
        '"sha256":"ac14d6f18a62ea4c95bb9f994f13b301ee4aa0842ffd39ffebb8ae607b48520f"},' +
        '{"name":"0026_local_pilot_admin_conversation_review.up.sql",' +
        '"sha256":"631b176a133fc3840b26e81acef410df3022b21562f488ff308b56b93ae32653"},' +
        '{"name":"0027_local_pilot_web_account_recovery.up.sql",' +
        '"sha256":"3a57583e4c162fa4fef759e73a4590322e6f7a9316b7a18f3cbd85c677888ff1"},' +
        '{"name":"0028_local_pilot_report_source_locations.up.sql",' +
        '"sha256":"873e91cb81900a7dcb523c83d314a9de7841dbed500bbd5b75fc046d6189393a"},' +
        '{"name":"0029_local_pilot_report_object_writes.up.sql",' +
        '"sha256":"5d271270e21dc4e0d12efb13713f7ef5ac3ac081aef832e82bb1a24c558bcada"},' +
        '{"name":"0030_local_pilot_knowledge_catalog.up.sql",' +
        '"sha256":"3fb380aa3e22aa231d8d9accdaefa95bfee709a608f6fbe1efc45a0d721bd18f"},' +
        '{"name":"0031_local_pilot_background_jobs.up.sql",' +
        '"sha256":"28dda2a36e4c80eff99e20e7eac29af5e629e6de2789866e2d836ee1b491ddb4"},' +
        '{"name":"0032_local_pilot_report_uploads.up.sql",' +
        '"sha256":"031a3e157a24176a94a7de6ab5e20595df7b8c0c2d54555a900162cc7971d5c7"},' +
        '{"name":"0033_local_pilot_report_review.up.sql",' +
        '"sha256":"c2897cee7f92302c5678a907e83ddc0a5c1857b7c08beafa0934c9c3c990a115"},' +
        '{"name":"0034_local_pilot_push_subscriptions.up.sql",' +
        '"sha256":"163797cb54d1579c551ccd8232161148ca589800cbb7a55ecdf1204a143ea930"},' +
        '{"name":"0035_local_pilot_push_dispatch.up.sql",' +
        '"sha256":"d3c0d7ee2873bfdd8f49fb3bcc64b5e1d56914f2e2e9ef375922ffb62a8baf77"},' +
        '{"name":"0036_local_pilot_web_rate_limit.up.sql",' +
        '"sha256":"dcca9d4c4b42bc44b6712cd94ffa6baf409d4f4adf77e68ad54e740a5eed404b"}],' +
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
