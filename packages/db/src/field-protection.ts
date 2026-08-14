/**
 * Stable context passed to a field-protection implementation.
 * Implementations are expected to bind ciphertext integrity to this context.
 */
export type FieldProtectionContext = Readonly<{
  purpose: string;
  recordId?: string;
  householdId?: string;
  memberId?: string;
  channel?: string;
  fieldName?: string;
  relatedRecordIds?: readonly string[];
}>;

/**
 * Integration port for a field-encryption/KMS implementation.
 *
 * This package deliberately does not provide a production algorithm or key
 * management policy. `keyedFingerprint` must be deterministic for a purpose,
 * non-reversible, and computed with secret key material; an ordinary digest is
 * not a conforming implementation. Implementing or injecting this interface
 * does not by itself constitute production security approval.
 */
export interface FieldProtector {
  protectString(plaintext: string, context: FieldProtectionContext): Promise<Uint8Array>;
  revealString(ciphertext: Uint8Array, context: FieldProtectionContext): Promise<string>;
  keyedFingerprint(plaintext: string, purpose: string): Promise<string>;
}

export class MissingFieldProtectorError extends Error {
  readonly code = 'FIELD_PROTECTOR_REQUIRED';

  constructor() {
    super('A configured field protector is required for protected persistence');
    this.name = 'MissingFieldProtectorError';
  }
}

export class FieldProtectionIntegrityError extends Error {
  readonly code = 'FIELD_PROTECTION_INTEGRITY_FAILED';

  constructor() {
    super('Protected household governance data failed its integrity check');
    this.name = 'FieldProtectionIntegrityError';
  }
}
