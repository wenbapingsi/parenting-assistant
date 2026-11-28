import { readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { Pool } from 'pg';
import { LocalFsBlobStore } from '@parenting-assistant/db/blob-store';
import { applyLocalPilotPurgeWatermark } from '@parenting-assistant/db/local-pilot-purge';
import { reclaimRetiredReportObject } from '@parenting-assistant/db/report-object-writes';
import { readReportIncarnations } from './report-deletion-checkpoint.mjs';

function check(condition, reason) {
  if (!condition) throw new Error(reason);
}

function rolePool(dbOptions, binding, user) {
  return new Pool({
    host: dbOptions.host,
    port: dbOptions.port,
    database: binding.database,
    user,
    password: 'private-socket',
    options: '-c search_path=' + binding.schema,
    ssl: false,
    max: 1,
    connectionTimeoutMillis: 8000,
  });
}

async function requireOfflineTarget(db, dbOptions, binding, objects) {
  const {
    rows: [identity],
  } = await db.query(
    `SELECT current_database()=$1 AND current_schema()=$2 AND inet_server_addr() IS NULL
     AND current_setting('listen_addresses')='' AND current_setting('unix_socket_directories')=$3
     AND current_setting('data_directory')=$4 AND NOT pg_is_in_recovery() AS isolated`,
    [binding.database, binding.schema, dbOptions.host, join(dirname(objects), 'pgdata')],
  );
  check(isAbsolute(dbOptions.host) && identity.isolated === true, 'replay-target');
}

async function purgeHousehold(db, dbOptions, binding, watermark) {
  const maintenance = rolePool(dbOptions, binding, binding.roles.maintenance);
  try {
    await applyLocalPilotPurgeWatermark(
      maintenance,
      {
        schemaName: binding.schema,
        runtimeRole: binding.roles.runtime,
        maintenanceRole: binding.roles.maintenance,
        issuerRole: binding.roles.issuer,
      },
      watermark,
    );
  } finally {
    await maintenance.end();
  }
  const { rowCount } = await db.query(
    `SELECT 1 FROM local_pilot_purge_receipts p JOIN local_pilot_households h ON h.id=p.household_id
     WHERE h.id=$1 AND h.status='deleted' AND h.stop_use_epoch=1
     AND p.purge_request_id=$2 AND p.deletion_request_id=$3 AND p.requested_by_member_id=$4
     AND p.stopped_at=$5 AND p.purged_at=$6 AND p.status='active_payload_purged'
     AND p.stop_use_epoch=1 AND p.purge_epoch=1 AND p.watermark_sequence=2`,
    [
      binding.householdId,
      watermark.purgeRequestId,
      watermark.deletionRequestId,
      watermark.requestedByMemberId,
      watermark.stoppedAt,
      watermark.purgedAt,
    ],
  );
  check(rowCount === 1, 'purge-readback');
}

async function retireReports(db, binding, removedIds) {
  await db.query('BEGIN');
  try {
    const { rowCount } = await db.query(
      `SELECT 1 FROM local_pilot_households WHERE id=$1 AND status='active' AND stop_use_epoch=0
       AND NOT EXISTS(SELECT FROM local_pilot_deletion_requests)
       AND NOT EXISTS(SELECT FROM local_pilot_purge_receipts) FOR UPDATE`,
      [binding.householdId],
    );
    check(rowCount === 1, 'household-state-conflict');
    // Even a staged upload with no business row could recreate a deleted report after recovery.
    await db.query(
      `UPDATE local_pilot_report_object_writes SET state='abandoned'
      WHERE household_id=$1 AND state IN ('planned','verified')`,
      [binding.householdId],
    );
    // One statement preserves lineage FKs when an entire chain was removed.
    const removed = await db.query(
      'DELETE FROM local_pilot_asq3_reports WHERE household_id=$1 AND id=ANY($2::uuid[])',
      [binding.householdId, removedIds],
    );
    check(removed.rowCount === removedIds.length, 'report-delete-count');
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

async function drainRetired(db, dbOptions, binding, objects, verifiedObjects) {
  const keys = verifiedObjects.map((ref) => ref.key);
  // verifiedObjects was read back from the new private directory before replay.
  // No outside writer can finish a PUT in this restored namespace.
  await db.query(
    `UPDATE local_pilot_report_object_writes SET state='reconciled'
     WHERE backend_id=$1 AND namespace_id=$2 AND state='abandoned' AND object_version IS NULL
       AND NOT(object_key=ANY($3::uuid[]))`,
    [binding.backendId, binding.namespaceId, keys],
  );
  const store = await LocalFsBlobStore.open(objects, binding);
  const owner = rolePool(dbOptions, binding, binding.roles.migrator);
  try {
    while (await reclaimRetiredReportObject(owner, store)) {
      // Each iteration independently commits the reconciliation or exact-version deletion.
    }
  } finally {
    await owner.end();
  }
  const {
    rows: [{ finished }],
  } = await db.query(
    `SELECT NOT EXISTS(SELECT FROM local_pilot_report_object_writes WHERE state NOT IN ('committed','reconciled'))
     AND NOT EXISTS(SELECT FROM local_pilot_report_object_cleanup WHERE completed_at IS NULL) AS finished`,
  );
  check(finished === true, 'object-cleanup-incomplete');
  const { rows } = await db.query(
    'SELECT backend_id,namespace_id,object_key FROM local_pilot_report_blob_sources',
  );
  const entries = new Set(await readdir(objects));
  for (const loc of rows) {
    check(
      loc.backend_id === binding.backendId &&
        loc.namespace_id === binding.namespaceId &&
        entries.delete(loc.namespace_id + '.' + loc.object_key),
      'restored-object-missing',
    );
  }
  check(!entries.size, 'retired-object-present');
}

export async function replayReportDeletions({
  db,
  dbOptions,
  binding,
  checkpoint,
  backupSha256,
  objects,
  verifiedObjects,
}) {
  await requireOfflineTarget(db, dbOptions, binding, objects);
  const original = await readReportIncarnations(db, backupSha256);
  const retainedIds = new Set(checkpoint.reportIncarnations);
  const removed = original.filter((row) => !retainedIds.has(row.incarnation));
  const survivors = original.filter((row) => retainedIds.has(row.incarnation));
  const {
    rows: [{ pending }],
  } = await db.query(
    "SELECT count(*)::integer AS pending FROM local_pilot_report_object_writes WHERE state IN ('planned','verified')",
  );
  if (checkpoint.purgeWatermark) {
    check(survivors.length === 0 && retainedIds.size === 0, 'purge-evidence-conflict');
    await purgeHousehold(db, dbOptions, binding, checkpoint.purgeWatermark);
  } else {
    await retireReports(
      db,
      binding,
      removed.map((row) => row.id),
    );
  }
  const current = new Set(
    (await readReportIncarnations(db, backupSha256)).map((row) => row.incarnation),
  );
  check(
    current.size === survivors.length && survivors.every((row) => current.has(row.incarnation)),
    'report-delete-readback',
  );
  await drainRetired(db, dbOptions, binding, objects, verifiedObjects);
  return {
    householdState: checkpoint.purgeWatermark ? 'purged' : 'active',
    deletedReports: removed.length,
    abandonedUploads: pending,
  };
}
