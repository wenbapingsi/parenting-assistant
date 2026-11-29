// PostgreSQL 17 catalog delta for migration 0029. The remaining namespace is
// compared against the 0028 catalog. Include ACLs, FORCE RLS and trigger bodies
// here because these tables are the boundary between report writes and cleanup.
export const REPORT_OBJECT_CATALOG_SHA256 =
  'b561fdf3da2a43716c1b35c8d537d9cda6ed8e224c1eaa43dbca3e4441535bda';

// The same PostgreSQL representation pins both deltas, including routines and ACLs.
function catalogFacts(prefix: 'report_object' | 'knowledge' | 'job' | 'rate_limit'): string {
  // A supported down/up round trip leaves dropped PostgreSQL attribute slots.
  // The queue catalog pins the order of visible columns across those upgrades.
  const columnPosition =
    prefix === 'job' ? 'row_number() OVER (PARTITION BY t.oid ORDER BY a.attnum)' : 'a.attnum';
  return `  ${prefix}_acl AS (
    SELECT 'table' AS kind, t.relname::text AS name, t.relacl AS acl, t.relowner AS owner,
           'r'::"char" AS acl_kind FROM ${prefix}_tables t
    UNION ALL
    SELECT 'routine', p.proname::text, p.proacl, p.proowner, 'f'::"char" FROM ${prefix}_routines p
  ),
  ${prefix}_facts (kind, facts) AS (
    SELECT 'table', pg_catalog.jsonb_build_array(t.relname, t.relkind, t.relpersistence,
      t.relowner=s.nspowner, t.relrowsecurity, t.relforcerowsecurity, t.reloptions, t.relreplident)
    FROM ${prefix}_tables t CROSS JOIN target_schema s
    UNION ALL
    SELECT 'column', pg_catalog.jsonb_build_array(t.relname,
      ${columnPosition}, a.attname,
      pg_catalog.format_type(a.atttypid,a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated,
      col.collname, a.attacl IS NULL, pg_catalog.pg_get_expr(v.adbin,v.adrelid))
    FROM ${prefix}_tables t JOIN pg_catalog.pg_attribute a ON a.attrelid=t.oid
    LEFT JOIN pg_catalog.pg_collation col ON col.oid=a.attcollation
    LEFT JOIN pg_catalog.pg_attrdef v ON v.adrelid=t.oid AND v.adnum=a.attnum
    WHERE a.attnum>0 AND NOT a.attisdropped
    UNION ALL
    SELECT 'constraint', pg_catalog.jsonb_build_array(t.relname, c.conname, c.contype,
      c.condeferrable, c.condeferred, c.convalidated, pg_catalog.pg_get_constraintdef(c.oid,true))
    FROM ${prefix}_tables t JOIN pg_catalog.pg_constraint c ON c.conrelid=t.oid
    UNION ALL
    SELECT 'index', pg_catalog.jsonb_build_array(t.relname, r.relname, r.relowner=s.nspowner,
      r.relpersistence, i.indisprimary,i.indisunique,i.indisvalid,i.indisready,i.indislive,
      i.indisexclusion,i.indimmediate,i.indisclustered,i.indisreplident,i.indnullsnotdistinct,
      pg_catalog.replace(pg_catalog.pg_get_indexdef(r.oid),' ON '||pg_catalog.quote_ident(s.nspname)||'.',' ON <schema>.'))
    FROM ${prefix}_tables t JOIN pg_catalog.pg_index i ON i.indrelid=t.oid
    JOIN pg_catalog.pg_class r ON r.oid=i.indexrelid CROSS JOIN target_schema s
    UNION ALL
    SELECT 'routine', pg_catalog.jsonb_build_array(p.proname, p.proowner=s.nspowner,
      p.prokind, p.proleakproof, pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(
      pg_catalog.replace(pg_catalog.pg_get_functiondef(p.oid),pg_catalog.quote_ident(s.nspname)||'.','<schema>.'),
      pg_catalog.quote_literal(s.nspname),'<schema>'),pg_catalog.quote_literal(owner.rolname),'<owner>'),
      pg_catalog.quote_literal(role.rolname),'<runtime>'))
    FROM ${prefix}_routines p CROSS JOIN target_schema s CROSS JOIN owner_role owner CROSS JOIN runtime_role role
    UNION ALL
    SELECT 'acl', pg_catalog.jsonb_build_array(a.kind, a.name, acl.grantor=a.owner,
      CASE WHEN acl.grantee=a.owner THEN 'owner' WHEN acl.grantee=role.oid THEN 'runtime'
           WHEN acl.grantee=0 THEN 'public'
           ${prefix === 'job' ? "WHEN acl.grantee=(SELECT oid FROM maintenance_role) THEN 'maintenance'" : ''}
           ELSE 'other' END,
      acl.privilege_type, acl.is_grantable)
    FROM ${prefix}_acl a CROSS JOIN runtime_role role
    CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(a.acl,pg_catalog.acldefault(a.acl_kind,a.owner))) acl
    ${prefix === 'job' ? 'WHERE acl.grantee NOT IN (SELECT oid FROM worker_role)' : ''}
    UNION ALL
    SELECT 'policy', pg_catalog.jsonb_build_array(p.relname,p.polname,p.polpermissive,p.polcmd,
      p.polroles=ARRAY[s.nspowner]::oid[],
      pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.pg_get_expr(p.polqual,p.polrelid),pg_catalog.quote_literal(owner.rolname),'<owner>'),pg_catalog.quote_literal(role.rolname),'<runtime>'),s.nspname||'.','<schema>.'),
      pg_catalog.replace(pg_catalog.pg_get_expr(p.polwithcheck,p.polrelid),pg_catalog.quote_literal(owner.rolname),'<owner>'))
    FROM ${prefix}_policies p CROSS JOIN target_schema s CROSS JOIN owner_role owner CROSS JOIN runtime_role role
    UNION ALL
    SELECT 'trigger', pg_catalog.jsonb_build_array(g.relname,g.tgname,g.tgenabled,
      ${prefix === 'job' ? "pg_catalog.replace(pg_catalog.pg_get_triggerdef(g.oid,true),pg_catalog.quote_ident((SELECT nspname FROM target_schema))||'.','<schema>.')" : 'pg_catalog.pg_get_triggerdef(g.oid,true)'})
    FROM ${prefix}_triggers g
  ),
  ${prefix}_catalog AS (
    SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
      pg_catalog.string_agg(pg_catalog.jsonb_build_array(kind, facts)::text, E'\\n'
                            ORDER BY kind COLLATE "C", facts::text COLLATE "C"),
      'UTF8')), 'hex') AS sha256
    FROM ${prefix}_facts
  )`;
}

export const REVIEW_REPORT_OBJECT_CATALOG_SHA256 =
  'b391c021a1d1af7dabe4e0579858671c2d7c267d4eef7a61b5763c4730910468';
export const REPORT_OBJECT_CATALOG_CTES = `
  report_object_tables AS (
    SELECT t.* FROM pg_catalog.pg_class t JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.relname IN ('local_pilot_report_object_writes','local_pilot_report_object_cleanup',
                        'local_pilot_report_object_fence')
  ),
  report_object_relations AS (
    SELECT oid FROM report_object_tables
    UNION ALL SELECT i.indexrelid FROM pg_catalog.pg_index i
    JOIN report_object_tables t ON t.oid=i.indrelid
  ),
  report_object_new_routines AS (
    SELECT p.oid FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
    WHERE pg_catalog.starts_with(p.proname::text,'pa_local_pilot_report_object_')
       OR p.proname IN ('pa_local_pilot_restore_report_object','pa_local_pilot_fence_report_objects')
  ),
  report_object_routines AS (
    SELECT p.* FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
    WHERE p.oid IN (SELECT oid FROM report_object_new_routines)
       OR p.proname IN ('pa_local_pilot_asq3_report_transition_guard','pa_local_pilot_resolve_report_source')
  ),
  report_object_policies AS (
    SELECT p.*, t.relname FROM pg_catalog.pg_policy p
    JOIN pg_catalog.pg_class t ON t.oid=p.polrelid JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.oid IN (SELECT oid FROM report_object_tables)
       OR pg_catalog.starts_with(p.polname::text,'report_object_')
  ),
  report_object_triggers AS (
    SELECT g.*, t.relname FROM pg_catalog.pg_trigger g
    JOIN pg_catalog.pg_class t ON t.oid=g.tgrelid JOIN target_schema s ON s.oid=t.relnamespace
    WHERE NOT g.tgisinternal AND (t.oid IN (SELECT oid FROM report_object_tables)
       OR g.tgfoid IN (SELECT oid FROM report_object_new_routines))
  ),
  ${catalogFacts('report_object')}`;

export const KNOWLEDGE_CATALOG_SHA256 =
  'c63a05bf302e1ae4403c5fd6f9d1739f13d791569664d377f51e375033e1b0fc';
export const KNOWLEDGE_CATALOG_CTES = `
  knowledge_tables AS (
    SELECT t.* FROM pg_catalog.pg_class t JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.relname IN ('local_pilot_knowledge_catalogs','local_pilot_knowledge_originals',
      'local_pilot_knowledge_parts','local_pilot_knowledge_versions','local_pilot_knowledge_cleanup')
  ),
  knowledge_relations AS (
    SELECT oid FROM knowledge_tables UNION ALL
    SELECT i.indexrelid FROM pg_catalog.pg_index i JOIN knowledge_tables t ON t.oid=i.indrelid
  ),
  knowledge_types AS (
    SELECT reltype AS oid FROM knowledge_tables UNION ALL
    SELECT y.typarray FROM pg_catalog.pg_type y JOIN knowledge_tables t ON t.reltype=y.oid
  ),
  knowledge_routines AS (
    SELECT p.* FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
    WHERE pg_catalog.starts_with(p.proname::text,'pa_local_pilot_knowledge_')
  ),
  knowledge_policies AS (
    SELECT p.*,t.relname FROM pg_catalog.pg_policy p JOIN knowledge_tables t ON t.oid=p.polrelid
  ),
  knowledge_triggers AS (
    SELECT g.*,t.relname FROM pg_catalog.pg_trigger g JOIN knowledge_tables t ON t.oid=g.tgrelid
    WHERE NOT g.tgisinternal
  ),
  ${catalogFacts('knowledge')}`;

export const JOB_CATALOG_SHA256 =
  'd82f221aff7e91cdbd0388867c08609fc24910c6b92ea7914b524d83f31a33b4';
export const REPORT_UPLOAD_CATALOG_SHA256 =
  'a47be53156c5b8d586658355f953046205ccb829f6ae748246a242632e555df1';
export const REPORT_REVIEW_CATALOG_SHA256 =
  'e3084c89f3b4a6490a3780c06611da9f7823891c1d3ec24a209bb72e1da05133';
export const PUSH_CATALOG_SHA256 =
  '9a101308b3df292b6f5517f4f0e97afa662954a12d3703985fa132f9dafee084';
export const PUSH_DISPATCH_CATALOG_SHA256 =
  'bd9eff997bf74830e940868c0ee634b5f63ede4b560730eac97304a4173add8a';
export const JOB_CATALOG_CTES = `
  job_tables AS (
    SELECT t.* FROM pg_catalog.pg_class t JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.relname IN ('local_pilot_jobs','local_pilot_job_attempts','local_pilot_report_uploads','local_pilot_report_upload_cleanup','local_pilot_push_subscriptions')
  ),
  job_relations AS (
    SELECT oid FROM job_tables UNION ALL
    SELECT i.indexrelid FROM pg_catalog.pg_index i JOIN job_tables t ON t.oid=i.indrelid
  ),
  job_types AS (
    SELECT reltype AS oid FROM job_tables UNION ALL
    SELECT y.typarray FROM pg_catalog.pg_type y JOIN job_tables t ON t.reltype=y.oid
  ),
  job_routines AS (
    SELECT p.* FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
    WHERE pg_catalog.starts_with(p.proname::text,'pa_job_') OR pg_catalog.starts_with(p.proname::text,'pa_upload_')
       OR pg_catalog.starts_with(p.proname::text,'pa_review_') OR pg_catalog.starts_with(p.proname::text,'pa_push_')
  ),
  job_policies AS (
    SELECT p.*,t.relname FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class t ON t.oid=p.polrelid
    JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.oid IN (SELECT oid FROM job_tables) OR pg_catalog.starts_with(p.polname::text,'pa_push_') OR p.polname IN ('job_source_select','job_source_lock','upload_writer_select','upload_writer_lock')
  ),
  job_triggers AS (
    SELECT g.*,t.relname FROM pg_catalog.pg_trigger g JOIN pg_catalog.pg_class t ON t.oid=g.tgrelid
    JOIN target_schema s ON s.oid=t.relnamespace
    WHERE NOT g.tgisinternal AND (t.oid IN (SELECT oid FROM job_tables) OR g.tgfoid IN (SELECT oid FROM job_routines))
  ),
  ${catalogFacts('job')}`;

export const WEB_RATE_LIMIT_CATALOG_SHA256 =
  '61efa3dcf01ff37e151dbfab24099de3356e6306db6587abfb8532dd0493206c';

export const WEB_RATE_LIMIT_CATALOG_CTES = `
  rate_limit_tables AS (
    SELECT t.* FROM pg_catalog.pg_class t JOIN target_schema s ON s.oid=t.relnamespace
    WHERE t.relname='local_pilot_web_rate_limits'
  ),
  rate_limit_relations AS (
    SELECT oid FROM rate_limit_tables UNION ALL
    SELECT i.indexrelid FROM pg_catalog.pg_index i JOIN rate_limit_tables t ON t.oid=i.indrelid
  ),
  rate_limit_types AS (
    SELECT reltype AS oid FROM rate_limit_tables UNION ALL
    SELECT y.typarray FROM pg_catalog.pg_type y JOIN rate_limit_tables t ON t.reltype=y.oid
  ),
  rate_limit_routines AS (
    SELECT p.* FROM pg_catalog.pg_proc p JOIN target_schema s ON s.oid=p.pronamespace
    WHERE p.proname='pa_web_rate_limit_consume'
  ),
  rate_limit_policies AS (
    SELECT p.*, t.relname FROM pg_catalog.pg_policy p JOIN rate_limit_tables t ON t.oid=p.polrelid
  ),
  rate_limit_triggers AS (
    SELECT g.*, t.relname FROM pg_catalog.pg_trigger g JOIN rate_limit_tables t ON t.oid=g.tgrelid
    WHERE NOT g.tgisinternal
  ),
  ${catalogFacts('rate_limit')}`;
