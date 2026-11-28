// Only invoked on an isolated restored database, before its private listener is stopped.
import { Pool } from 'pg';
import { parsePaf2Keyring } from '@parenting-assistant/config';
import {
  NodeAes256GcmKeyringFieldProtector,
  PgIsolatedPrincipalTransactionPort,
  LocalPilotPrincipalTransactionPort,
  PgLocalPilotAsq3ReportRepository,
  PgLocalPilotHealthExamRepository,
} from '@parenting-assistant/db';
import { ReportSourceBlobReader, LocalFsBlobStore } from '@parenting-assistant/db/blob-store';

export async function verifyRestoredReportOriginals({
  db,
  dbOptions,
  binding,
  coordinates,
  objects,
  keyringBytes,
}) {
  const parsed = parsePaf2Keyring(keyringBytes);
  let fieldProtector;
  try {
    fieldProtector = new NodeAes256GcmKeyringFieldProtector(parsed);
  } finally {
    for (const key of parsed.keys) key.masterKey.fill(0);
  }
  const pool = new Pool({
    host: dbOptions.host,
    port: dbOptions.port,
    database: binding.database,
    user: binding.roles.runtime,
    password: 'private-socket',
    ssl: false,
    options: '-c search_path=' + binding.schema,
    max: 1,
  });
  try {
    const { rows: reports } = await db.query(
      'SELECT id,document_type FROM local_pilot_asq3_reports WHERE household_id=$1 ORDER BY id',
      [binding.householdId],
    );
    if (!reports.length) return { status: 'no-remaining-originals', count: 0 };
    const { rows: members } = await db.query(
      "SELECT id FROM local_pilot_members WHERE household_id=$1 AND status='active' AND role='primary_guardian'",
      [binding.householdId],
    );
    if (members.length !== 1) throw new Error('missing-recovery-guardian');
    const principal = { householdId: binding.householdId, memberId: members[0].id };
    const store = await LocalFsBlobStore.open(objects, {
      backendId: binding.backendId,
      namespaceId: binding.namespaceId,
    });
    const options = {
      fieldProtector,
      reportSourceBlobReader: new ReportSourceBlobReader([
        { householdId: binding.householdId, store },
      ]),
      transactionPort: new LocalPilotPrincipalTransactionPort(
        new PgIsolatedPrincipalTransactionPort(pool),
        coordinates,
      ),
    };
    const asq = new PgLocalPilotAsq3ReportRepository(options),
      health = new PgLocalPilotHealthExamRepository(options);
    for (const report of reports) {
      if (report.document_type !== 'asq3_report' && report.document_type !== 'child_health_exam')
        throw new Error('unknown-report-type');
      const original =
        report.document_type === 'asq3_report'
          ? await asq.getSource({ principal, reportId: report.id })
          : await health.getSource({ principal, examId: report.id });
      original.bytes.fill(0);
    }
    return { status: 'verified', count: reports.length };
  } finally {
    fieldProtector.dispose();
    await pool.end();
  }
}
