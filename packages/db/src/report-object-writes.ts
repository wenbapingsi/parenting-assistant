import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { OPAQUE_ID_PATTERN } from '@parenting-assistant/contracts';
import { BlobStore, BlobStoreError, type BlobReference } from './blob-store.js';
import { type FieldProtector } from './field-protection.js';
import type { PrincipalTransactionScope, Queryable } from './index.js';
import { decodeReportSource, type ReportSourceIdentity } from './report-source-codec.js';

export type ReportObjectWriteRequest = PrincipalTransactionScope &
  ReportSourceIdentity & {
    expectedVersion: number;
    sourceMediaType: string;
    envelope: string;
    parentId?: string;
    parentVersion?: number;
  };
type StoredCoordinates = {
  backend_id: string;
  namespace_id: string;
  object_key: string;
  object_version: string;
  ciphertext_byte_length: number;
  ciphertext_sha256: string;
};

function reference(row: StoredCoordinates): BlobReference {
  return {
    backendId: row.backend_id,
    namespaceId: row.namespace_id,
    key: row.object_key,
    version: row.object_version,
    format: 'PASQ1',
    byteLength: row.ciphertext_byte_length,
    sha256: row.ciphertext_sha256,
  };
}

// This ID identifies the member's attempt at one business revision, independent of encryption randomness.
async function writeId(
  protector: FieldProtector,
  input: Pick<
    ReportObjectWriteRequest,
    'householdId' | 'memberId' | 'documentType' | 'reportId' | 'expectedVersion'
  >,
): Promise<string> {
  const scopedId = await protector.keyedFingerprint(
    JSON.stringify([
      input.householdId,
      input.memberId,
      input.documentType,
      input.reportId,
      input.expectedVersion,
    ]),
    'report-object-write-id:v1',
  );
  const digest = createHash('sha256').update(scopedId).digest('hex');
  return [
    digest.slice(0, 8),
    digest.slice(8, 12),
    digest.slice(12, 16),
    digest.slice(16, 20),
    digest.slice(20, 32),
  ].join('-');
}

export { assertLocalPilotMaintenanceCatalogContract as assertReportWriterCatalog } from './local-pilot-database.js';

export type ReportObjectIntent = Omit<
  ReportObjectWriteRequest,
  'envelope' | 'parentId' | 'parentVersion'
> & {
  id: string;
  digest: string;
};

/** Only the authenticated member process handles the application envelope. */
export async function prepareReportObjectIntent(
  protector: FieldProtector,
  input: ReportObjectWriteRequest,
): Promise<ReportObjectIntent> {
  const { envelope, parentId, parentVersion, ...source } = input;
  const payload = [
    envelope,
    input.sourceMediaType,
    input.sourceFingerprint,
    input.sourceByteSize,
    parentId ?? null,
    parentVersion ?? null,
  ];
  const fingerprint = await protector.keyedFingerprint(
    JSON.stringify(payload),
    'report-object-write-input:v1',
  );
  return {
    ...source,
    id: await writeId(protector, input),
    digest: createHash('sha256').update(fingerprint).digest('hex'),
  };
}

export async function bindReportObjectIntent(
  transaction: Queryable,
  { id, digest }: ReportObjectIntent,
) {
  await transaction.query(
    "SELECT set_config('app.report_object_write_id',$1,true), set_config('app.report_object_input_sha256',$2,true)",
    [id, digest],
  );
}

async function withJournalTransaction<T>(
  pool: Pool,
  operation: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      discard = true;
    }
    throw error instanceof BlobStoreError ? error : new BlobStoreError('unavailable');
  } finally {
    client.release(discard);
  }
}

/** Drain one abandoned upload or exact-version deletion. Tombstones protect a restored backup too. */
export async function reclaimRetiredReportObject(pool: Pool, store: BlobStore): Promise<boolean> {
  const binding = [store.binding.backendId, store.binding.namespaceId];
  return withJournalTransaction(pool, async (client) => {
    const { rows } = await client.query<StoredCoordinates>(
      `SELECT * FROM local_pilot_report_object_cleanup WHERE backend_id=$1 AND namespace_id=$2
         AND completed_at IS NULL ORDER BY object_key LIMIT 1 FOR UPDATE SKIP LOCKED`,
      binding,
    );
    const entry = rows[0];
    if (entry) {
      const live = await client.query(
        'SELECT 1 FROM local_pilot_report_blob_sources WHERE backend_id=$1 AND namespace_id=$2 AND object_key=$3',
        [...binding, entry.object_key],
      );
      if (live.rowCount !== 0) throw new BlobStoreError('conflict');
      await store.remove(reference(entry));
      await client.query(
        `UPDATE local_pilot_report_object_cleanup SET completed_at=statement_timestamp()
       WHERE backend_id=$1 AND namespace_id=$2 AND object_key=$3 AND object_version=$4`,
        [...binding, entry.object_key, entry.object_version],
      );
      return true;
    }
    const abandoned = await client.query<StoredCoordinates & { write_id: string }>(
      `SELECT * FROM local_pilot_report_object_writes WHERE backend_id=$1 AND namespace_id=$2
         AND state='abandoned' ORDER BY write_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
      binding,
    );
    const intent = abandoned.rows[0];
    if (intent) {
      const version = intent.object_version ?? (await store.reconcile(reference(intent)))?.version;
      // A pending remote PUT can arrive after an empty read. Keep the tombstone for reconciliation.
      if (!version) throw new BlobStoreError('unavailable');
      await client.query(
        "UPDATE local_pilot_report_object_writes SET state='reconciled',object_version=$2 WHERE write_id=$1",
        [intent.write_id, version],
      );
      return true;
    }
    return false;
  });
}

/** Trusted, household-bound adapter. Its separate, fixed-schema pool must never be used for member requests. */
export class PgReportObjectWriter {
  #publishing = 0;
  readonly #pool: Pool;
  readonly #household: string;
  readonly #store: BlobStore;
  readonly #protector: FieldProtector;

  constructor(options: {
    householdId: string;
    store: BlobStore;
    journalPool: Pool;
    fieldProtector: FieldProtector;
  }) {
    if (!OPAQUE_ID_PATTERN.test(options.householdId) || !(options.store instanceof BlobStore))
      throw new BlobStoreError('invalid');
    this.#pool = options.journalPool;
    this.#household = options.householdId;
    this.#store = options.store;
    this.#protector = options.fieldProtector;
  }

  static isInstance(value: unknown): value is PgReportObjectWriter {
    return typeof value === 'object' && value !== null && #store in value;
  }

  async stage(
    transaction: Queryable,
    input: ReportObjectWriteRequest,
    encrypted: Uint8Array,
  ): Promise<Uint8Array> {
    const intent = await prepareReportObjectIntent(this.#protector, input);
    const container = await this.reserve(intent, encrypted);
    await bindReportObjectIntent(transaction, intent);
    return container;
  }

  /** Reserve and verify storage only. The requesting member publishes in their own database transaction. */
  async reserve(input: ReportObjectIntent, encrypted: Uint8Array): Promise<Uint8Array> {
    if (
      input.householdId !== this.#household ||
      input.id !== (await writeId(this.#protector, input)) ||
      !/^[a-f0-9]{64}$/u.test(input.digest)
    )
      throw new BlobStoreError('invalid');
    const { id, digest } = input;
    const submitted = Buffer.from(encrypted);
    const draft = this.#store.prepare('PASQ1', submitted);
    // A mismatched keyring must fail before durable bytes are reserved for this attempt.
    (await decodeReportSource(this.#protector, input, submitted)).fill(0);
    // Commit the initial ciphertext and key before a PUT can have external effects.
    await withJournalTransaction(this.#pool, async (client) => {
      await client.query(
        `INSERT INTO local_pilot_report_object_writes
         (write_id, household_id, member_id, report_id, document_type, expected_version,
          expected_generation, input_sha256, source_media_type, source_fingerprint, source_byte_size,
          source_ciphertext, ciphertext_byte_length,ciphertext_sha256,backend_id,namespace_id,object_key)
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE((SELECT source_generation FROM local_pilot_report_blob_sources
           WHERE household_id=$2 AND report_id=$4),0),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
         ON CONFLICT (write_id) DO NOTHING`,
        [
          id,
          input.householdId,
          input.memberId,
          input.reportId,
          input.documentType,
          input.expectedVersion,
          digest,
          input.sourceMediaType,
          input.sourceFingerprint,
          input.sourceByteSize,
          submitted,
          draft.byteLength,
          draft.sha256,
          draft.backendId,
          draft.namespaceId,
          draft.key,
        ],
      );
    });
    return withJournalTransaction(this.#pool, async (client) => {
      const { rows } = await client.query<
        StoredCoordinates & { state: string; source_ciphertext: Buffer }
      >(
        `SELECT * FROM local_pilot_report_object_writes WHERE write_id=$1 AND input_sha256=$2
           AND household_id=$3 AND backend_id=$4 AND namespace_id=$5 FOR UPDATE`,
        [id, digest, input.householdId, draft.backendId, draft.namespaceId],
      );
      const row = rows[0];
      if (!row || (row.state !== 'planned' && row.state !== 'verified'))
        throw new BlobStoreError('conflict');
      const ref = reference(row);
      // Use only the reserved container even if a retry produced fresh encrypted bytes.
      if (!row.source_ciphertext.equals(submitted)) {
        (await decodeReportSource(this.#protector, input, row.source_ciphertext)).fill(0);
      }
      if (row.state === 'planned') {
        const receipt =
          (await this.#store.reconcile(ref)) ?? (await this.#store.put(ref, row.source_ciphertext));
        await client.query(
          "UPDATE local_pilot_report_object_writes SET object_version=$2,state='verified' WHERE write_id=$1",
          [id, receipt.version],
        );
      } else {
        await this.#store.read(ref);
      }
      return row.source_ciphertext;
    });
  }

  get binding() {
    return this.#store.binding;
  }

  async publishUpload(id: string): Promise<BlobReference> {
    this.#publishing++;
    try {
      return await withJournalTransaction(this.#pool, async (client) => {
        const { rows } = await client.query<{
          item:
            | null
            | (ReportSourceIdentity & {
                plainLength: number;
                backendId: string;
                namespaceId: string;
                finalKey: string;
                plannedCiphertext: string;
                finalVersion: string | null;
                finalLength: number;
                finalSha256: string;
              });
        }>('SELECT pa_upload_publishable($1::uuid) AS item', [id]);
        const row = rows[0]?.item;
        if (
          !row ||
          row.householdId !== this.#household ||
          row.backendId !== this.binding.backendId ||
          row.namespaceId !== this.binding.namespaceId
        )
          throw new BlobStoreError('conflict');
        const draft = {
          ...this.binding,
          key: row.finalKey,
          format: 'PASQ1' as const,
          byteLength: row.finalLength,
          sha256: row.finalSha256,
        };
        if (row.finalVersion) {
          const ref = { ...draft, version: row.finalVersion };
          await this.#store.read(ref);
          return ref;
        }
        const bytes = Buffer.from(row.plannedCiphertext, 'hex');
        // Verify the encrypted plan in the final report context before touching the original store.
        (
          await decodeReportSource(
            this.#protector,
            { ...row, sourceByteSize: row.plainLength },
            bytes,
          )
        ).fill(0);
        const ref = await this.#store.put(draft, bytes);
        const saved = await client.query<{ ok: boolean }>(
          'SELECT pa_upload_published($1::uuid,$2::text) AS ok',
          [id, ref.version],
        );
        if (saved.rows[0]?.ok !== true) throw new BlobStoreError('conflict');
        return ref;
      });
    } finally {
      this.#publishing--;
    }
  }

  async retireUpload(key: string): Promise<boolean> {
    if (this.#publishing) return false;
    return withJournalTransaction(this.#pool, async (client) => {
      const { rows } = await client.query<StoredCoordinates>(
        `SELECT * FROM local_pilot_report_upload_cleanup WHERE object_key=$1 AND scope='final'
          AND backend_id=$2 AND namespace_id=$3 AND due_at<=clock_timestamp() FOR UPDATE`,
        [key, this.binding.backendId, this.binding.namespaceId],
      );
      if (!rows[0] || this.#publishing) return false;
      const live = await client.query(
        'SELECT 1 FROM local_pilot_report_blob_sources WHERE backend_id=$1 AND namespace_id=$2 AND object_key=$3',
        [this.binding.backendId, this.binding.namespaceId, key],
      );
      if (live.rowCount !== 0) throw new BlobStoreError('conflict');
      await this.#store.discardInterruptedWrite(key);
      const expected = reference(rows[0]);
      const ref = rows[0].object_version ? expected : await this.#store.reconcile(expected);
      if (ref) await this.#store.remove(ref);
      if (await this.#store.reconcile(expected)) throw new BlobStoreError('integrity');
      const done = await client.query<{ ok: boolean }>(
        'SELECT pa_upload_cleanup_done($1::uuid,$2::text) AS ok',
        [key, ref?.version ?? null],
      );
      return done.rows[0]?.ok === true;
    });
  }

  /** Stop an unpublished intent whose outcome has been reviewed by the trusted operator. */
  async abandonWrite(id: string): Promise<boolean> {
    return withJournalTransaction(this.#pool, async (client) => {
      const result = await client.query(
        `UPDATE local_pilot_report_object_writes SET state='abandoned'
           WHERE write_id=$1 AND household_id=$2 AND backend_id=$3 AND namespace_id=$4
           AND state IN ('planned','verified')`,
        [id, this.#household, this.#store.binding.backendId, this.#store.binding.namespaceId],
      );
      return result.rowCount === 1;
    });
  }

  async reclaimOne(): Promise<boolean> {
    return reclaimRetiredReportObject(this.#pool, this.#store);
  }

  /** For a paused deployment, restore the authenticated original without altering business versions. */
  async restoreOriginal(reportId: string): Promise<boolean> {
    if (!OPAQUE_ID_PATTERN.test(reportId)) throw new BlobStoreError('invalid');
    return withJournalTransaction(this.#pool, async (client) => {
      await client.query("SELECT set_config('app.report_object_restore_id',$1,true)", [reportId]);
      const report = (
        await client.query<{
          version: number;
          document_type: ReportSourceIdentity['documentType'];
          source_byte_size: number;
          source_fingerprint: string;
        }>(
          'SELECT version,document_type,source_byte_size,source_fingerprint FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=$2 FOR UPDATE',
          [this.#household, reportId],
        )
      ).rows[0];
      if (!report) throw new BlobStoreError('not_found');
      const { rows } = await client.query<StoredCoordinates & { source_generation: number }>(
        'SELECT * FROM local_pilot_report_blob_sources WHERE household_id=$1 AND report_id=$2 FOR UPDATE',
        [this.#household, reportId],
      );
      if (!rows[0]) return false;
      const container = await this.#store.read(reference(rows[0]));
      (
        await decodeReportSource(
          this.#protector,
          {
            householdId: this.#household,
            reportId,
            documentType: report.document_type,
            sourceByteSize: report.source_byte_size,
            sourceFingerprint: report.source_fingerprint,
          },
          container,
        )
      ).fill(0);
      const restored = await client.query<{ ok: boolean }>(
        'SELECT pa_local_pilot_restore_report_object($1,$2,$3,$4,$5,$6,$7) AS ok',
        [
          this.#household,
          reportId,
          report.version,
          rows[0].source_generation,
          rows[0].object_key,
          rows[0].object_version,
          Buffer.from(container),
        ],
      );
      if (restored.rows[0]?.ok !== true) throw new BlobStoreError('conflict');
      return true;
    });
  }
}
