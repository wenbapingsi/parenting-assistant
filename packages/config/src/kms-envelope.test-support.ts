import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

import type { KmsUnwrapRequest } from './field-key-provider.js';

/** Test-only stand-in for a KMS, with an ephemeral wrapping key per instance. */
export class SyntheticEnvelopeKms {
  readonly #wrappingKey = randomBytes(32);
  readonly wrappingKeyId = 'synthetic-field-kek';
  readonly purpose = 'field-keyring';
  unwrapCalls = 0;
  lastPlaintext: Buffer | undefined;

  seal(plaintext: Uint8Array): Buffer {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#wrappingKey, nonce);
    cipher.setAAD(binding(this.wrappingKeyId, this.purpose));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
  }

  options(envelope: Uint8Array) {
    return {
      wrappingKeyId: this.wrappingKeyId,
      purpose: this.purpose,
      envelope,
      unwrap: async (request: KmsUnwrapRequest): Promise<Uint8Array> => {
        this.unwrapCalls++;
        const { envelope, wrappingKeyId, purpose } = request;
        const decipher = createDecipheriv(
          'aes-256-gcm',
          this.#wrappingKey,
          envelope.subarray(0, 12),
        );
        decipher.setAAD(binding(wrappingKeyId, purpose));
        decipher.setAuthTag(envelope.subarray(12, 28));
        const scratch = decipher.update(envelope.subarray(28));
        try {
          this.lastPlaintext = Buffer.concat([scratch, decipher.final()]);
          return this.lastPlaintext;
        } finally {
          scratch.fill(0);
        }
      },
    };
  }
}

function binding(wrappingKeyId: string, purpose: string): Buffer {
  return Buffer.from(JSON.stringify([wrappingKeyId, purpose]));
}
