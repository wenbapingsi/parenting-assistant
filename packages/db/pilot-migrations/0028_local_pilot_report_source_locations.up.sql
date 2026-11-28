BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM
       ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
       IS DISTINCT FROM current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(name ORDER BY name) FROM schema_migrations)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql',
         '0016_local_pilot_child_growth_journals.up.sql',
         '0017_local_pilot_structured_document_lineage.up.sql',
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql',
         '0020_local_pilot_report_authority.up.sql',
         '0021_local_pilot_growth_authority.up.sql',
         '0022_local_pilot_member_governance.up.sql',
         '0023_local_pilot_member_accounts.up.sql',
         '0024_local_pilot_account_claims.up.sql',
         '0025_local_pilot_web_passkeys.up.sql',
         '0026_local_pilot_admin_conversation_review.up.sql',
         '0027_local_pilot_web_account_recovery.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report source migration requires exact prior schema';
  END IF;
END;
$preflight$;

-- An absent registration means the existing encrypted column is authoritative
-- at generation zero. Only the schema owner can register a verified copy.
CREATE TABLE local_pilot_report_blob_sources (
  household_id uuid NOT NULL,
  report_id uuid NOT NULL,
  document_type text NOT NULL CHECK (document_type IN ('asq3_report','child_health_exam')),
  source_fingerprint text NOT NULL
    CHECK (octet_length(source_fingerprint) BETWEEN 16 AND 256 AND source_fingerprint !~ '[[:cntrl:]]'),
  source_byte_size integer NOT NULL CHECK (source_byte_size BETWEEN 1 AND 8388608),
  source_generation integer NOT NULL CHECK (source_generation > 0),
  backend_id text COLLATE "C" NOT NULL CHECK (backend_id ~ '^[a-z][a-z0-9_-]{0,62}$'),
  namespace_id uuid NOT NULL CHECK (namespace_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  object_key uuid NOT NULL CHECK (object_key::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  object_version text NOT NULL CHECK (
    octet_length(object_version) BETWEEN 1 AND 1024 AND object_version <> 'null'
    AND btrim(object_version, U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
    AND object_version !~ U&'[\0001-\001F\007F-\009F]'
  ),
  object_format text NOT NULL CHECK (object_format = 'PASQ1'),
  ciphertext_byte_length integer NOT NULL CHECK (ciphertext_byte_length BETWEEN 43 AND 12582912),
  ciphertext_sha256 text COLLATE "C" NOT NULL CHECK (ciphertext_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (household_id, report_id),
  CONSTRAINT local_pilot_report_blob_sources_object_unique UNIQUE (backend_id, namespace_id, object_key),
  FOREIGN KEY (household_id, report_id)
    REFERENCES local_pilot_asq3_reports(household_id,id) ON DELETE RESTRICT
);
ALTER TABLE local_pilot_report_blob_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_blob_sources FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE local_pilot_report_blob_sources FROM PUBLIC;

DO $install$
DECLARE
  s text := current_schema();
  runtime_name text := current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE format($policy$
    CREATE POLICY report_blob_owner ON local_pilot_report_blob_sources FOR ALL TO %1$I
      USING (current_user = %1$L AND session_user = %1$L AND current_setting('role') = 'none')
      WITH CHECK (current_user = %1$L AND session_user = %1$L AND current_setting('role') = 'none')
  $policy$, current_user);
  EXECUTE format($policy$
    CREATE POLICY report_blob_source_read ON local_pilot_report_blob_sources FOR SELECT TO %1$I
      USING (current_user = %1$L AND session_user = %2$L
        AND household_id::text = pg_catalog.current_setting('app.household_id', true))
  $policy$, current_user, runtime_name);

  -- Match 0020's household and member authorization, and require the version
  -- from the caller's report snapshot. A rejected binding cannot fall back to
  -- the retained column. While this stage retains both copies, verify the
  -- registered length and digest against the original encrypted container.
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_resolve_report_source(
      p_report_id uuid, p_document_type text, p_report_version integer
    ) RETURNS TABLE (
      source_kind text, source_generation integer, source_ciphertext bytea,
      backend_id text, namespace_id uuid, object_key uuid, object_version text,
      object_format text, ciphertext_byte_length integer, ciphertext_sha256 text
    ) LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
      SELECT CASE WHEN location.report_id IS NULL THEN 'postgres'::text ELSE 'blob'::text END,
             coalesce(location.source_generation, 0),
             CASE WHEN location.report_id IS NULL THEN report.source_ciphertext END,
             location.backend_id, location.namespace_id, location.object_key, location.object_version,
             location.object_format, location.ciphertext_byte_length, location.ciphertext_sha256
      FROM %1$I.local_pilot_asq3_reports AS report
      JOIN %1$I.local_pilot_households AS household ON household.id = report.household_id
      JOIN %1$I.local_pilot_members AS member ON member.household_id = household.id
      LEFT JOIN %1$I.local_pilot_report_blob_sources AS location
        ON location.household_id = report.household_id AND location.report_id = report.id
      WHERE session_user = %2$L AND pg_catalog.current_setting('role') = 'none'
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND report.version = p_report_version
        AND household.id::text = pg_catalog.current_setting('app.household_id', true)
        AND member.id::text = pg_catalog.current_setting('app.member_id', true)
        AND household.status = 'active' AND household.stop_use_epoch = 0
        AND member.status = 'active' AND member.revoked_at IS NULL
        AND member.role IN ('primary_guardian', 'co_guardian')
        AND (location.report_id IS NULL OR (
          location.document_type = report.document_type
          AND location.source_fingerprint = report.source_fingerprint
          AND location.source_byte_size = report.source_byte_size
          AND location.ciphertext_byte_length = pg_catalog.octet_length(report.source_ciphertext)
          AND location.ciphertext_sha256 = pg_catalog.encode(pg_catalog.sha256(report.source_ciphertext), 'hex')
        ))
    $fn$
  $ddl$, s, runtime_name);

  -- Legacy callers can only read the PostgreSQL branch of the same authority.
  EXECUTE format($ddl$
    CREATE OR REPLACE FUNCTION %1$I.pa_local_pilot_read_report_source(p_report_id uuid, p_document_type text)
    RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
      SELECT source.source_ciphertext
      FROM %1$I.local_pilot_asq3_reports AS report
      CROSS JOIN LATERAL %1$I.pa_local_pilot_resolve_report_source(report.id, report.document_type, report.version) AS source
      WHERE report.household_id::text = pg_catalog.current_setting('app.household_id', true)
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND source.source_kind = 'postgres'
    $fn$
  $ddl$, s);

  -- A legacy draft edit must not invalidate or silently replace an active
  -- registration. Metadata-only edits and ordinary status transitions proceed.
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_guard_registered_report_source()
    RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM %1$I.local_pilot_report_blob_sources AS location
        WHERE location.household_id = OLD.household_id AND location.report_id = OLD.id
      ) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='registered report source requires a coordinated replacement';
      END IF;
      RETURN NEW;
    END;
    $fn$
  $ddl$, s);
  REVOKE ALL ON FUNCTION pa_local_pilot_resolve_report_source(uuid,text,integer) FROM PUBLIC;
  REVOKE ALL ON FUNCTION pa_local_pilot_guard_registered_report_source() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION pa_local_pilot_resolve_report_source(uuid,text,integer),
    pa_local_pilot_guard_registered_report_source() TO CURRENT_USER;
  -- Refuse grants introduced by session default privileges, before granting
  -- only the narrow resolver to the application role.
  IF EXISTS (
    SELECT 1 FROM pg_class AS c CROSS JOIN LATERAL aclexplode(c.relacl) AS acl
    WHERE c.oid = 'local_pilot_report_blob_sources'::regclass AND acl.grantee <> c.relowner
  ) OR EXISTS (
    SELECT 1 FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(p.proacl) AS acl
    WHERE p.oid IN ('pa_local_pilot_resolve_report_source(uuid,text,integer)'::regprocedure,
                    'pa_local_pilot_guard_registered_report_source()'::regprocedure)
      AND acl.grantee <> p.proowner
  ) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected report source access grant';
  END IF;
  EXECUTE format('GRANT EXECUTE ON FUNCTION pa_local_pilot_resolve_report_source(uuid,text,integer) TO %I', runtime_name);
END;
$install$;

CREATE TRIGGER local_pilot_registered_report_source_guard
BEFORE UPDATE OF source_media_type, source_byte_size, source_fingerprint, source_ciphertext
ON local_pilot_asq3_reports FOR EACH ROW
WHEN (OLD.source_media_type IS DISTINCT FROM NEW.source_media_type
   OR OLD.source_byte_size IS DISTINCT FROM NEW.source_byte_size
   OR OLD.source_fingerprint IS DISTINCT FROM NEW.source_fingerprint
   OR OLD.source_ciphertext IS DISTINCT FROM NEW.source_ciphertext)
EXECUTE FUNCTION pa_local_pilot_guard_registered_report_source();

DO $purge_ledger$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  edit record;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', routine, current_user);
  definition := pg_get_functiondef(routine);
  FOR edit IN SELECT * FROM (VALUES
    ($frag$SELECT count(*) = 27$frag$, $frag$SELECT count(*) = 28$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0027_local_pilot_web_account_recovery.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0027_local_pilot_web_account_recovery.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
  ) AS edits(before_text, after_text) LOOP
    edit.before_text := format(edit.before_text, current_schema());
    edit.after_text := format(edit.after_text, current_schema());
    IF strpos(definition, edit.before_text) = 0 THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor report source purge contract';
    END IF;
    definition := replace(definition, edit.before_text, edit.after_text);
  END LOOP;
  EXECUTE definition;
  IF NOT had_execute THEN
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I', routine, current_user);
  END IF;
END;
$purge_ledger$;

COMMIT;
