import type { LocalRealTextPilotPaf2Keyring } from '@parenting-assistant/config';
import { NodeAes256GcmKeyringFieldProtector } from '@parenting-assistant/db';

/** Derive before the caller releases the borrowed keyring. Alpha writes PAF2 only. */
export function createPilotFieldProtector(
  keyring: LocalRealTextPilotPaf2Keyring,
): NodeAes256GcmKeyringFieldProtector {
  return new NodeAes256GcmKeyringFieldProtector({
    activeKeyId: keyring.activeKeyId,
    fingerprintKeyId: keyring.fingerprintKeyId,
    keys: keyring.keys.map(({ keyId, masterKey }) => ({ keyId, masterKey })),
  });
}
