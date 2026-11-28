BEGIN;

-- Exact ordered ledger names through 0030; the migration runner verifies each file checksum.
DO $preflight$
BEGIN
  IF current_user <> session_user OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM '34acd75c2d5057bdba75717e0029e76e2ae213355d11421a1131db8b91c12507'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='knowledge migration requires its exact predecessor'; END IF;
END;
$preflight$;

LOCK TABLE local_pilot_knowledge_catalogs,local_pilot_knowledge_originals,local_pilot_knowledge_parts,
  local_pilot_knowledge_versions,local_pilot_knowledge_cleanup IN ACCESS EXCLUSIVE MODE;

DO $guard$
BEGIN
  IF EXISTS (SELECT FROM local_pilot_knowledge_catalogs) OR EXISTS (SELECT FROM local_pilot_knowledge_cleanup) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='preserve knowledge catalogs and reclamation records before downgrade';
  END IF;
END;
$guard$;

DROP TABLE local_pilot_knowledge_versions,local_pilot_knowledge_parts,local_pilot_knowledge_cleanup,
  local_pilot_knowledge_originals,local_pilot_knowledge_catalogs;
DROP FUNCTION pa_local_pilot_knowledge_version_changed(),pa_local_pilot_knowledge_storage_guard(),
  pa_local_pilot_knowledge_original_complete();

-- The deployment knowledge catalog is independent of household purge. Only the ledger gate changes.
DO $purge_ledger$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  before_clause text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0030_local_pilot_knowledge_catalog.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  after_clause text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 30') = 0 OR strpos(definition,before_clause) = 0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract';
  END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 30','SELECT count(*) = 29'),before_clause,after_clause);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge_ledger$;

COMMIT;
