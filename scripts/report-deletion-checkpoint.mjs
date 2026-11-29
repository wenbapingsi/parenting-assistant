import { createHash } from 'node:crypto';
import { assertReportWriterCatalog } from '@parenting-assistant/db/report-object-writes';

const CHECKPOINT = 'pa-report-deletion-checkpoint/v1';
const SHA256 = /^[0-9a-f]{64}$/u;
const UUID7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const UINT32 = 0xffffffff;
const originFields = ['systemId', 'timeline', 'databaseOid', 'schemaOid', 'lsn'];

function requireEvidence(test) {
  if (!test) throw new Error('invalid-deletion-checkpoint');
}
function exact(obj, fields) {
  requireEvidence(
    obj &&
      typeof obj === 'object' &&
      !Array.isArray(obj) &&
      Object.keys(obj).length === fields.length &&
      fields.every((k) => Object.hasOwn(obj, k)),
  );
}
function decimal(value, max) {
  return typeof value === 'string' && /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) <= max;
}
function lsnNumber(lsn) {
  requireEvidence(
    typeof lsn === 'string' &&
      /^(?:0|[1-9A-F][0-9A-F]{0,7})\/(?:0|[1-9A-F][0-9A-F]{0,7})$/u.test(lsn),
  );
  const [high, low] = lsn.split('/');
  return (BigInt('0x' + high) << 32n) + BigInt('0x' + low);
}
function instant(value) {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

export function validateBackupOrigin(origin) {
  exact(origin, originFields);
  requireEvidence(
    decimal(origin.systemId, 0xffffffffffffffffn) &&
      decimal(origin.databaseOid, BigInt(UINT32)) &&
      decimal(origin.schemaOid, BigInt(UINT32)) &&
      Number.isInteger(origin.timeline) &&
      origin.timeline > 0 &&
      origin.timeline <= UINT32 &&
      lsnNumber(origin.lsn) > 0n,
  );
  return origin;
}

// The WAL filename supplies the current insert timeline even just after a promotion.
// Both capture sites read from the primary, in the same transaction as their inventories.
export async function readBackupOrigin(db) {
  const { rows } =
    await db.query(`WITH point AS MATERIALIZED (SELECT pg_catalog.pg_current_wal_insert_lsn() AS lsn)
    SELECT s.system_identifier::text AS "systemId", substring(pg_catalog.pg_walfile_name(point.lsn) FROM 1 FOR 8) AS timeline,
           d.oid::text AS "databaseOid", n.oid::text AS "schemaOid", point.lsn::text AS lsn
      FROM pg_catalog.pg_control_system() s, point, pg_catalog.pg_database d, pg_catalog.pg_namespace n
     WHERE NOT pg_catalog.pg_is_in_recovery() AND pg_catalog.current_setting('server_version_num')::int/10000=17
       AND d.datname=current_database() AND n.nspname=current_schema()`);
  requireEvidence(rows.length === 1 && /^[0-9A-F]{8}$/u.test(rows[0].timeline));
  return validateBackupOrigin({ ...rows[0], timeline: Number.parseInt(rows[0].timeline, 16) });
}

export function follows(earlier, later) {
  validateBackupOrigin(earlier);
  validateBackupOrigin(later);
  requireEvidence(
    originFields.every((k) => k === 'lsn' || earlier[k] === later[k]) &&
      lsnNumber(later.lsn) >= lsnNumber(earlier.lsn),
  );
}

// PostgreSQL stores six fractional digits. Passing created_at through a JS Date
// would collapse distinct records when an ID is deleted and subsequently reused.
export function reportIncarnation(backupSha256, row) {
  requireEvidence(
    SHA256.test(backupSha256) &&
      UUID7.test(row.householdId) &&
      UUID7.test(row.id) &&
      ['child_health_exam', 'asq3_report'].includes(row.documentType) &&
      typeof row.createdAt === 'string' &&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/u.test(row.createdAt),
  );
  return createHash('sha256')
    .update(
      JSON.stringify([
        'report-incarnation/v1',
        backupSha256,
        row.householdId,
        row.id,
        row.documentType,
        row.createdAt,
      ]),
    )
    .digest('hex');
}
export async function readReportIncarnations(db, backupSha256) {
  const { rows } =
    await db.query(`SELECT household_id AS "householdId", id, document_type AS "documentType",
    to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt"
    FROM local_pilot_asq3_reports ORDER BY id`);
  return rows.map((row) => ({
    id: row.id,
    documentType: row.documentType,
    incarnation: reportIncarnation(backupSha256, row),
  }));
}

function validateWatermark(watermark, householdId) {
  exact(watermark, [
    'purgeRequestId',
    'householdId',
    'deletionRequestId',
    'requestedByMemberId',
    'stopUseEpoch',
    'purgeEpoch',
    'watermarkSequence',
    'stoppedAt',
    'purgedAt',
  ]);
  const ids = [
    watermark.purgeRequestId,
    watermark.householdId,
    watermark.deletionRequestId,
    watermark.requestedByMemberId,
  ];
  requireEvidence(
    ids.every((id) => typeof id === 'string' && UUID7.test(id)) &&
      new Set(ids).size === 4 &&
      watermark.householdId === householdId &&
      watermark.stopUseEpoch === 1 &&
      watermark.purgeEpoch === 1 &&
      watermark.watermarkSequence === 2 &&
      instant(watermark.stoppedAt) &&
      instant(watermark.purgedAt) &&
      watermark.purgedAt >= watermark.stoppedAt,
  );
}
export function validateDeletionCheckpoint(evidence, manifest, backupSha256) {
  exact(evidence, ['format', 'backupSha256', 'cutoff', 'reportIncarnations', 'purgeWatermark']);
  requireEvidence(
    evidence.format === CHECKPOINT &&
      SHA256.test(backupSha256) &&
      evidence.backupSha256 === backupSha256,
  );
  exact(evidence.cutoff, [...originFields, 'capturedAt']);
  const { capturedAt, ...origin } = evidence.cutoff;
  follows(manifest.origin, origin);
  requireEvidence(instant(capturedAt) && Array.isArray(evidence.reportIncarnations));
  for (const [i, hash] of evidence.reportIncarnations.entries()) {
    requireEvidence(
      typeof hash === 'string' &&
        SHA256.test(hash) &&
        (i === 0 || evidence.reportIncarnations[i - 1] < hash),
    );
  }
  if (evidence.purgeWatermark !== null) {
    validateWatermark(evidence.purgeWatermark, manifest.binding.householdId);
    requireEvidence(
      evidence.reportIncarnations.length === 0 && evidence.purgeWatermark.purgedAt <= capturedAt,
    );
  }
  return evidence;
}

// The caller takes these relation locks before acquiring its REPEATABLE READ snapshot.
// Refuse an RLS-filtered session: an invisible row cannot establish a deletion.
async function verifyCaptureBoundary(db, b) {
  const { rows } = await db.query(
    `SELECT current_database()=$1 AND current_schema()=$2 AND current_user=session_user
      AND (SELECT rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname=current_user)
      AND current_setting('row_security')='off'
      AND current_setting('transaction_isolation') IN ('repeatable read','serializable')
      AND NOT EXISTS (
        SELECT FROM unnest(ARRAY['local_pilot_households','local_pilot_asq3_reports','local_pilot_deletion_requests','local_pilot_purge_receipts']) t(name)
        WHERE NOT EXISTS (
          SELECT FROM pg_catalog.pg_locks l WHERE l.locktype='relation' AND l.pid=pg_backend_pid() AND l.granted
          AND l.relation=t.name::regclass AND l.mode IN ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock')))
      AS ok`,
    [b.database, b.schema],
  );
  requireEvidence(rows[0]?.ok === true);
  const { rows: catalog } = await db.query(
    "SELECT CASE WHEN to_regprocedure('pa_web_rate_limit_consume(text,integer)') IS NOT NULL THEN 'web-rate-limit' WHEN to_regprocedure('pa_push_begin(uuid,integer,uuid,uuid,integer,uuid)') IS NOT NULL THEN 'push-dispatch' WHEN to_regclass('local_pilot_push_subscriptions') IS NOT NULL THEN 'push-subscriptions' WHEN to_regprocedure('pa_review_read(uuid,text)') IS NOT NULL THEN 'report-review' WHEN to_regclass('local_pilot_report_uploads') IS NOT NULL THEN 'report-uploads' WHEN to_regclass('local_pilot_jobs') IS NOT NULL THEN 'background-jobs' WHEN to_regclass('local_pilot_knowledge_catalogs') IS NOT NULL THEN 'knowledge-catalog' ELSE 'report-object-writes' END AS contract",
  );
  await assertReportWriterCatalog(
    db,
    {
      schemaName: b.schema,
      runtimeRole: b.roles.runtime,
      issuerRole: b.roles.issuer,
      maintenanceRole: b.roles.maintenance,
    },
    catalog[0].contract,
  );
}

export async function captureDeletionCheckpoint(db, manifest, backupSha256) {
  const b = manifest.binding;
  await verifyCaptureBoundary(db, b);
  const origin = await readBackupOrigin(db);
  follows(manifest.origin, origin);
  const { rows: households } = await db.query(`SELECT id,status,stop_use_epoch::int AS epoch,
    (SELECT count(*)::int FROM local_pilot_deletion_requests) AS stops,
    (SELECT count(*)::int FROM local_pilot_purge_receipts) AS purges FROM local_pilot_households`);
  const h = households[0];
  requireEvidence(households.length === 1 && h.id === b.householdId);
  const reportIncarnations = (await readReportIncarnations(db, backupSha256))
    .map((row) => row.incarnation)
    .sort();
  let purgeWatermark = null;
  if (h.status === 'deleted') {
    requireEvidence(
      h.epoch === 1 && h.stops === 1 && h.purges === 1 && reportIncarnations.length === 0,
    );
    const { rows } = await db.query(
      `SELECT p.purge_request_id AS "purgeRequestId",p.household_id AS "householdId",
      p.deletion_request_id AS "deletionRequestId",p.requested_by_member_id AS "requestedByMemberId",
      p.stop_use_epoch::int AS "stopUseEpoch",p.purge_epoch::int AS "purgeEpoch",p.watermark_sequence::int AS "watermarkSequence",
      to_char(p.stopped_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "stoppedAt",
      to_char(p.purged_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "purgedAt"
      FROM local_pilot_purge_receipts p JOIN local_pilot_deletion_requests d
        ON p.deletion_request_id=d.request_id AND p.household_id=d.household_id AND p.requested_by_member_id=d.requested_by_member_id
       AND p.stop_use_epoch=d.stop_use_epoch AND p.stopped_at=date_trunc('milliseconds',d.stopped_at)
      WHERE p.household_id=$1 AND d.status='stop_use_committed' AND p.status='active_payload_purged'
        AND p.purged_at=date_trunc('milliseconds',p.purged_at)`,
      [h.id],
    );
    requireEvidence(rows.length === 1);
    purgeWatermark = rows[0];
  } else {
    requireEvidence(h.status === 'active' && h.epoch === 0 && h.stops === 0 && h.purges === 0);
  }
  const { rows } = await db.query(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "capturedAt"`,
  );
  return validateDeletionCheckpoint(
    {
      format: CHECKPOINT,
      backupSha256,
      cutoff: { ...origin, capturedAt: rows[0].capturedAt },
      reportIncarnations,
      purgeWatermark,
    },
    manifest,
    backupSha256,
  );
}
