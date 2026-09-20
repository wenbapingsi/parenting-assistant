export const LOCAL_PILOT_PROJECT_NAME = 'parenting-assistant-local-pilot-v1';
export const LOCAL_PILOT_VOLUME_NAME = 'parenting-assistant-local-pilot-postgresql-data-v1';
export const LOCAL_PILOT_VOLUME_CONTRACT = 'local-pilot-synthetic-v1';
export const LOCAL_PILOT_VOLUME_NONCE_LABEL =
  'com.parenting-assistant.local-pilot.initialization-nonce';
export const LOCAL_PILOT_VOLUME_MARKER = 'PA_LOCAL_PILOT_SYNTHETIC_V1';
export const LOCAL_PILOT_MIGRATIONS = Object.freeze([
  Object.freeze({
    name: '0001_local_pilot_rls_contract.up.sql',
    sha256: '645e538a7ea6356b3283ac2d1e6421722a9a6b98befc324f050c157b58958fd7',
  }),
  Object.freeze({
    name: '0002_local_pilot_deletion_stop_use.up.sql',
    sha256: 'c40e9f5e091bedeed9a722e32ab48b8b7d9c941e7662217c5ef2985532b7d3ae',
  }),
  Object.freeze({
    name: '0003_local_pilot_purge_restore.up.sql',
    sha256: '6c63f364bef7d01fac39650d0c43b46ed910a71b32c36fac818157778df6d432',
  }),
  Object.freeze({
    name: '0004_local_pilot_child_profiles.up.sql',
    sha256: '886235c4eba3d00cde7a35aa05aec7d66b43b71d99f14d5c301503a25b66f97e',
  }),
  Object.freeze({
    name: '0005_local_pilot_conversations.up.sql',
    sha256: '3a5e6552e35ee9ed90492c1f197b6c999e21dbc13ba5a154d48f42109a641b82',
  }),
  Object.freeze({
    name: '0006_local_pilot_child_profile_lifecycle.up.sql',
    sha256: '57704b9f370eed2e7cc346cf525885851a2ae7825ac995cabeb9dfa36078e477',
  }),
  Object.freeze({
    name: '0007_local_pilot_conversation_row_lock_privilege.up.sql',
    sha256: '745a16e1f442638f7125b8185524a4e9c6fd859e5dbfca73c3add99310736f90',
  }),
  Object.freeze({
    name: '0008_local_pilot_asq3_reports.up.sql',
    sha256: '9b063a519220abf8101d6fc42ce836f0426d74f9ffa85ed3692e3d91e754b7d8',
  }),
  Object.freeze({
    name: '0009_local_pilot_asq3_guided_workflow.up.sql',
    sha256: '250fd7cec19525bd6db3c9a710ff3f4cb02b4fdba4c747c2447a0b8175bd69c0',
  }),
  Object.freeze({
    name: '0010_local_pilot_structured_document_kinds.up.sql',
    sha256: '2da44825a429f45969c16d63310cfa22f4bc650d51085e85f5c764efce0fc633',
  }),
]);
export const LOCAL_PILOT_SEALED_PGDATA_HBA_BYTES = 76;
export const LOCAL_PILOT_SEALED_PGDATA_HBA_SHA256 =
  'cd13bc626fbd0273256ca91d1f3034ac9b14c35e26f68c9462a732d28ed2bce3';
export const LOCAL_PILOT_SEALED_PGDATA_CONFIG_BYTES = 496;
export const LOCAL_PILOT_SEALED_PGDATA_CONFIG_SHA256 =
  'efe1c866a207e1279c6daa2281913504ce03c66856c7df13776d9f3242f7fef0';

export const LOCAL_PILOT_PRINCIPALS = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000041',
  husbandMemberId: '00000000-0000-7000-8000-000000000042',
  wifeMemberId: '00000000-0000-7000-8000-000000000043',
});

export const LOCAL_PILOT_STATIC_VOLUME_LABELS = Object.freeze({
  'com.parenting-assistant.local-pilot.data-class': 'synthetic-only',
  'com.parenting-assistant.local-pilot.initialized-contract': LOCAL_PILOT_VOLUME_CONTRACT,
  'com.parenting-assistant.local-pilot.exclusive-project': LOCAL_PILOT_PROJECT_NAME,
});

export const LOCAL_PILOT_INITIALIZATION_NONCE_PATTERN = /^[a-f0-9]{64}$/u;
export const LOCAL_PILOT_IMAGE_ID_PATTERN = /^sha256:[a-f0-9]{64}$/u;
export const LOCAL_PILOT_SHA256_PATTERN = /^[a-f0-9]{64}$/u;

export function localPilotVolumeLabels(initializationNonce) {
  if (!LOCAL_PILOT_INITIALIZATION_NONCE_PATTERN.test(initializationNonce)) {
    throw new TypeError('Local pilot initialization nonce is invalid');
  }
  return Object.freeze({
    ...LOCAL_PILOT_STATIC_VOLUME_LABELS,
    [LOCAL_PILOT_VOLUME_NONCE_LABEL]: initializationNonce,
  });
}

export function localPilotVolumeMarker(initializerImageId, initializationNonce, receiptSha256) {
  if (!LOCAL_PILOT_IMAGE_ID_PATTERN.test(initializerImageId)) {
    throw new TypeError('Local pilot initializer image ID is invalid');
  }
  localPilotVolumeLabels(initializationNonce);
  if (!LOCAL_PILOT_SHA256_PATTERN.test(receiptSha256)) {
    throw new TypeError('Local pilot receipt digest is invalid');
  }
  return JSON.stringify({
    contract: LOCAL_PILOT_VOLUME_CONTRACT,
    initializerImageId,
    initializationNonce,
    migrations: LOCAL_PILOT_MIGRATIONS,
    receiptSha256,
    principals: LOCAL_PILOT_PRINCIPALS,
  });
}

export function parseLocalPilotVolumeMarker(value) {
  if (typeof value !== 'string' || value.length > 2_048 || value.includes('\n')) {
    throw new TypeError('Local pilot volume marker is invalid');
  }
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch {
    throw new TypeError('Local pilot volume marker is invalid');
  }
  const initializerImageId = parsed?.initializerImageId;
  const nonce = parsed?.initializationNonce;
  const receiptSha256 = parsed?.receiptSha256;
  if (
    typeof initializerImageId !== 'string' ||
    typeof nonce !== 'string' ||
    typeof receiptSha256 !== 'string' ||
    value !== localPilotVolumeMarker(initializerImageId, nonce, receiptSha256) ||
    Object.getPrototypeOf(parsed) !== Object.prototype
  ) {
    throw new TypeError('Local pilot volume marker is invalid');
  }
  return Object.freeze({ initializerImageId, initializationNonce: nonce, receiptSha256 });
}
