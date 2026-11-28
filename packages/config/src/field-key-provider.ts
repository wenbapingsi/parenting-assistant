import { isUint8Array } from 'node:util/types';

/** Boot-time source of the serialized PAF2 keyring. The caller clears the returned bytes. */
export interface KeyProvider {
  readonly source: 'file' | 'kms-envelope';
  loadKeyring(verifiedKeyringFile: () => Uint8Array): Promise<Uint8Array>;
}

/** The secret loader owns filesystem traversal, permission and identity checks. */
export class FileKeyProvider implements KeyProvider {
  readonly source = 'file';

  async loadKeyring(verifiedKeyringFile: () => Uint8Array): Promise<Uint8Array> {
    return verifiedKeyringFile();
  }
}

export type KmsUnwrapRequest = Readonly<{
  envelope: Uint8Array;
  wrappingKeyId: string;
  purpose: string;
}>;

type KmsEnvelopeOptions = KmsUnwrapRequest &
  Readonly<{
    /** Authenticate the envelope against both trusted bindings. Transfer ownership of the plaintext. */
    unwrap: (input: KmsUnwrapRequest) => Promise<Uint8Array>;
  }>;

/** The cloud client is injected explicitly. No deployment or SDK is selected by default. */
export class KmsEnvelopeKeyProvider implements KeyProvider {
  readonly source = 'kms-envelope';
  readonly #request: KmsUnwrapRequest;
  readonly #unwrap: KmsEnvelopeOptions['unwrap'];

  constructor({ envelope, wrappingKeyId, purpose, unwrap }: KmsEnvelopeOptions) {
    this.#request = Object.freeze({ envelope, wrappingKeyId, purpose });
    this.#unwrap = unwrap;
  }

  async loadKeyring(): Promise<Uint8Array> {
    const { envelope, wrappingKeyId, purpose } = this.#request;
    if (
      !isUint8Array(envelope) ||
      envelope.byteLength === 0 ||
      typeof wrappingKeyId !== 'string' ||
      wrappingKeyId.trim().length === 0 ||
      typeof purpose !== 'string' ||
      purpose.trim().length === 0
    ) {
      throw new Error('FIELD_KEY_PROVIDER_UNAVAILABLE');
    }
    try {
      const plaintext = await this.#unwrap(this.#request);
      if (!isUint8Array(plaintext)) throw new Error();
      return plaintext;
    } catch {
      // Transport errors may contain request bytes or provider details.
      throw new Error('FIELD_KEY_PROVIDER_UNAVAILABLE');
    }
  }
}
