export const isReportSourceLookup = (sql: string) =>
  sql.includes('FROM pa_local_pilot_resolve_report_source(');

export function inlineReportSourceRows(
  reports: readonly { id: string; version: number; source_ciphertext: Buffer }[],
  documentType: string,
  values?: readonly unknown[],
) {
  const report = reports.find(({ id, version }) => id === values?.[0] && version === values?.[2]);
  if (!report || values?.[1] !== documentType) return [];
  return [
    {
      source_kind: 'postgres',
      source_generation: 0,
      source_ciphertext: report.source_ciphertext,
      backend_id: null,
      namespace_id: null,
      object_key: null,
      object_version: null,
      object_format: null,
      ciphertext_byte_length: null,
      ciphertext_sha256: null,
    },
  ];
}
