import { isUint8Array } from 'node:util/types';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { BlobStore, BlobStoreError, type BlobReference } from './blob-store.js';
import { FieldProtectionIntegrityError } from './field-protection.js';
import type { Queryable } from './index.js';
import type { ReportSourceRevision } from './report-source-transfer.js';

type HouseholdStore = Readonly<{ householdId: string; store: BlobStore }>;

/** Only deployment-provided stores may serve an authorized database reference. */
export class ReportSourceBlobReader {
  readonly #bindings = new Map<string, HouseholdStore>();

  constructor(bindings: readonly HouseholdStore[]) {
    for (const { householdId, store } of bindings) {
      if (
        typeof householdId !== 'string' ||
        !OPAQUE_ID_PATTERN.test(householdId) ||
        !(store instanceof BlobStore)
      ) {
        throw new BlobStoreError('invalid');
      }
      const key = this.#key(store.binding.backendId, store.binding.namespaceId);
      if (this.#bindings.has(key)) throw new BlobStoreError('invalid');
      this.#bindings.set(key, { householdId, store });
    }
    Object.freeze(this);
  }

  static isInstance(value: unknown): value is ReportSourceBlobReader {
    return typeof value === 'object' && value !== null && #bindings in value;
  }

  #key(backendId: string, namespaceId: string): string {
    return backendId + '/' + namespaceId;
  }

  async read(householdId: string, ref: BlobReference): Promise<Uint8Array> {
    const binding = this.#bindings.get(this.#key(ref.backendId, ref.namespaceId));
    if (!binding || binding.householdId !== householdId) throw new BlobStoreError('unavailable');
    return binding.store.read(ref);
  }
}

type SourceLocation = {
  source_kind: unknown;
  source_generation: number;
  source_ciphertext: unknown;
  backend_id: string | null;
  namespace_id: string | null;
  object_key: string | null;
  object_version: string | null;
  object_format: string | null;
  ciphertext_byte_length: number | null;
  ciphertext_sha256: string | null;
};

/** Called within the requesting member's transaction after checking the report action. */
export async function resolveReportSourceCiphertext(
  input: Readonly<{
    transaction: Queryable;
    source: ReportSourceRevision;
    reader?: ReportSourceBlobReader | undefined;
    signal?: AbortSignal | undefined;
  }>,
): Promise<Uint8Array> {
  const { transaction, source, reader, signal } = input;
  signal?.throwIfAborted();
  const { rows } = await transaction.query<SourceLocation>(
    `SELECT source_kind, source_generation, source_ciphertext,
            backend_id, namespace_id, object_key, object_version, object_format,
            ciphertext_byte_length, ciphertext_sha256
       FROM pa_local_pilot_resolve_report_source($1::uuid, $2::text, $3::integer)`,
    [source.reportId, source.documentType, source.version],
  );
  signal?.throwIfAborted();
  const row = rows[0];
  if (rows.length !== 1 || !row) throw new FieldProtectionIntegrityError();

  if (row.source_kind === 'postgres') {
    if (
      row.source_generation !== 0 ||
      !isUint8Array(row.source_ciphertext) ||
      row.backend_id !== null ||
      row.namespace_id !== null ||
      row.object_key !== null ||
      row.object_version !== null ||
      row.object_format !== null ||
      row.ciphertext_byte_length !== null ||
      row.ciphertext_sha256 !== null
    ) {
      throw new FieldProtectionIntegrityError();
    }
    return row.source_ciphertext;
  }

  if (
    !reader ||
    row.source_kind !== 'blob' ||
    !Number.isInteger(row.source_generation) ||
    row.source_generation < 1 ||
    row.source_ciphertext !== null ||
    typeof row.backend_id !== 'string' ||
    typeof row.namespace_id !== 'string' ||
    typeof row.object_key !== 'string' ||
    typeof row.object_version !== 'string' ||
    row.object_format !== 'PASQ1' ||
    typeof row.ciphertext_byte_length !== 'number' ||
    typeof row.ciphertext_sha256 !== 'string'
  ) {
    throw new FieldProtectionIntegrityError();
  }
  const bytes = await reader.read(source.householdId, {
    backendId: row.backend_id,
    namespaceId: row.namespace_id,
    key: row.object_key,
    version: row.object_version,
    format: row.object_format,
    byteLength: row.ciphertext_byte_length,
    sha256: row.ciphertext_sha256,
  });
  signal?.throwIfAborted();
  return bytes;
}
