import { isDeepStrictEqual } from 'node:util';
import { follows } from './report-deletion-checkpoint.mjs';

const sha256Hex = /^[0-9a-f]{64}$/u;

// Both records have already been validated against the paired backup. WAL can advance for
// unrelated writes. Use the complete business evidence, with the WAL order as a provenance check.
export function compareRecoveryCutoff(prior, latest) {
  const { capturedAt: priorTime, ...priorOrigin } = prior.cutoff;
  const { capturedAt: latestTime, ...latestOrigin } = latest.cutoff;
  follows(priorOrigin, latestOrigin);
  if (
    !sha256Hex.test(prior.backupSha256) ||
    prior.backupSha256 !== latest.backupSha256 ||
    priorTime > latestTime ||
    !isDeepStrictEqual(prior.reportIncarnations, latest.reportIncarnations) ||
    !isDeepStrictEqual(prior.purgeWatermark, latest.purgeWatermark)
  )
    throw new Error('recovery-cutoff-changed');
}

// Run in the complete, locked authority snapshot or in the corresponding private restored database.
// The ordinary report reader separately verifies the restored original against source_fingerprint.
// Inline and object storage are interchangeable. Hash only the logical fields of schema 0029.
export async function readRecoveryReportState(db) {
  const { rows } = await db.query(`
    WITH reports AS (
      SELECT household_id, id, sha256(convert_to(jsonb_build_array(
        household_id, id, document_type, schema_id, version, status,
        encode(sha256(report_ciphertext), 'hex'), source_media_type, source_byte_size, source_fingerprint,
        created_by_member_id, confirmed_by_member_id, retirement_reason, retired_by_member_id,
        extract(epoch FROM created_at), extract(epoch FROM updated_at),
        extract(epoch FROM confirmed_at), extract(epoch FROM retired_at),
        lineage_root_id, corrects_id, revision_number, is_current
      )::text, 'UTF8')) AS row_digest
      FROM local_pilot_asq3_reports
    )
    SELECT count(*)::integer AS count,
           encode(sha256(coalesce(string_agg(row_digest, ''::bytea ORDER BY household_id, id), ''::bytea)), 'hex') AS sha256
      FROM reports
  `);
  return rows[0];
}

export function requireMatchingReportState(authority, restored) {
  if (
    !Number.isSafeInteger(authority?.count) ||
    authority.count < 0 ||
    !sha256Hex.test(authority.sha256) ||
    authority.count !== restored?.count ||
    authority.sha256 !== restored.sha256
  )
    throw new Error('recovery-report-drift');
}
