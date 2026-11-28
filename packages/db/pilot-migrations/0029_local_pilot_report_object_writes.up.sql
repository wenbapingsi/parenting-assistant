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
         '0027_local_pilot_web_account_recovery.up.sql',
         '0028_local_pilot_report_source_locations.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report source migration requires exact prior schema';
  END IF;
END;
$preflight$;

LOCK TABLE local_pilot_asq3_reports, local_pilot_report_blob_sources IN ACCESS EXCLUSIVE MODE;
ALTER TABLE local_pilot_asq3_reports ALTER COLUMN source_ciphertext DROP NOT NULL;

-- The trusted storage worker reserves an immutable operation before external I/O.
-- A unique write ID fixes the complete request and staged, already encrypted container.
CREATE TABLE local_pilot_report_object_writes (
  write_id uuid PRIMARY KEY,
  household_id uuid,
  member_id uuid,
  report_id uuid,
  document_type text CHECK (document_type IN ('asq3_report','child_health_exam')),
  expected_version integer CHECK (expected_version >= 0),
  expected_generation integer CHECK (expected_generation >= 0 AND (expected_version > 0 OR expected_generation = 0)),
  input_sha256 text COLLATE "C" CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  source_media_type text CHECK (source_media_type IN ('application/pdf','image/jpeg','image/png')),
  source_fingerprint text CHECK (octet_length(source_fingerprint) BETWEEN 16 AND 256 AND source_fingerprint !~ '[[:cntrl:]]'),
  source_byte_size integer CHECK (source_byte_size BETWEEN 1 AND 8388608),
  source_ciphertext bytea CHECK (octet_length(source_ciphertext) BETWEEN 43 AND 12582912
    AND substring(source_ciphertext FROM 1 FOR 5) = decode('5041535131','hex')
    AND get_byte(source_ciphertext,5) BETWEEN 1 AND 16),
  ciphertext_byte_length integer NOT NULL CHECK (ciphertext_byte_length BETWEEN 43 AND 12582912),
  ciphertext_sha256 text COLLATE "C" NOT NULL CHECK (ciphertext_sha256 ~ '^[0-9a-f]{64}$'),
  backend_id text COLLATE "C" NOT NULL CHECK (backend_id ~ '^[a-z][a-z0-9_-]{0,62}$'),
  namespace_id uuid NOT NULL CHECK (namespace_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  object_key uuid NOT NULL CHECK (object_key::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  object_version text CHECK (octet_length(object_version) BETWEEN 1 AND 1024 AND object_version <> 'null'
    AND btrim(object_version, U&' \00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF') <> ''
    AND object_version !~ U&'[\0001-\001F\007F-\009F]'),
  state text NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','verified','committed','abandoned','reconciled')),
  UNIQUE (backend_id,namespace_id,object_key),
  CHECK (state IN ('abandoned','reconciled') OR
    num_nonnulls(household_id,member_id,report_id,document_type,expected_version,expected_generation,
      input_sha256,source_media_type,source_fingerprint,source_byte_size) = 10),
  CHECK ((state IN ('planned','verified')) = (source_ciphertext IS NOT NULL)),
  CHECK (state NOT IN ('verified','committed') OR object_version IS NOT NULL),
  CHECK (state <> 'planned' OR object_version IS NULL)
);
CREATE INDEX local_pilot_report_object_writes_report ON local_pilot_report_object_writes(household_id, report_id);

-- Survives report deletion and household purge. Permanent opaque key tombstones
-- keep a worker from deleting an object later rebound to a report.
CREATE TABLE local_pilot_report_object_cleanup (
  backend_id text COLLATE "C" NOT NULL,
  namespace_id uuid NOT NULL,
  object_key uuid NOT NULL,
  object_version text NOT NULL,
  ciphertext_byte_length integer NOT NULL,
  ciphertext_sha256 text COLLATE "C" NOT NULL,
  completed_at timestamptz,
  PRIMARY KEY (backend_id,namespace_id,object_key)
);
-- A pilot database contains one household. A physical update (unlike an
-- advisory lock) makes a purge holding an older serializable snapshot abort.
-- No external object I/O happens while acquiring this short-lived fence.
CREATE TABLE local_pilot_report_object_fence (singleton boolean PRIMARY KEY CHECK (singleton));
INSERT INTO local_pilot_report_object_fence VALUES (true);
ALTER TABLE local_pilot_report_object_fence ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_object_fence FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_object_writes ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_object_writes FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_object_cleanup ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_report_object_cleanup FORCE ROW LEVEL SECURITY;
REVOKE ALL ON local_pilot_report_object_writes, local_pilot_report_object_cleanup, local_pilot_report_object_fence FROM PUBLIC;

DROP TRIGGER local_pilot_registered_report_source_guard ON local_pilot_asq3_reports;
DO $setup$
DECLARE
  name text;
  table_name text;
  before_text text;
  after_text text;
  definition text;
BEGIN
  -- Only trigger code executing as the schema owner may cross these private tables.
  FOREACH table_name IN ARRAY ARRAY['local_pilot_report_object_writes','local_pilot_report_object_cleanup','local_pilot_report_object_fence','local_pilot_report_blob_sources'] LOOP
    EXECUTE format('CREATE POLICY report_object_private ON %I FOR ALL TO %I USING (current_user = %L) WITH CHECK (current_user = %L)',table_name,current_user,current_user,current_user);
  END LOOP;
  -- Plan admission checks the household independently of the business transaction.
  EXECUTE format($p$CREATE POLICY report_object_plan_read ON local_pilot_households FOR SELECT TO %1$I
    USING (session_user = %1$L AND current_user = %1$L AND id::text = current_setting('app.report_object_plan_household',true))$p$,current_user);
  -- Reverse transfer can read/update only the named report in an owner session.
  FOREACH name IN ARRAY ARRAY['SELECT','UPDATE'] LOOP
    EXECUTE format($p$CREATE POLICY %I ON local_pilot_asq3_reports FOR %s TO %I
      USING (session_user = %L AND current_user = %L AND id::text = current_setting('app.report_object_restore_id',true))$p$,
      'report_object_restore_' || lower(name),name,current_user,current_user,current_user);
  END LOOP;

  before_text := 'AND location.ciphertext_byte_length = pg_catalog.octet_length(report.source_ciphertext)';
  after_text := 'AND (report.source_ciphertext IS NULL OR (location.ciphertext_byte_length = pg_catalog.octet_length(report.source_ciphertext)';
  definition := pg_get_functiondef('pa_local_pilot_resolve_report_source(uuid,text,integer)'::regprocedure);
  IF strpos(definition,before_text) = 0 OR strpos(definition,$s$pg_catalog.sha256(report.source_ciphertext), 'hex')$s$) = 0 THEN
    RAISE EXCEPTION 'unexpected prior report resolver';
  END IF;
  EXECUTE replace(replace(definition,before_text,after_text),$s$pg_catalog.sha256(report.source_ciphertext), 'hex')$s$,$s$pg_catalog.sha256(report.source_ciphertext), 'hex')))$s$);

  -- A storage-only restoration is permitted only with *every* business column
  -- unchanged; the object mutation trigger then checks the exact bytes/locator.
  definition := pg_get_functiondef('pa_local_pilot_asq3_report_transition_guard()'::regprocedure);
  before_text := 'BEGIN' || chr(10) || '  IF NEW.household_id';
  after_text := format($s$BEGIN
  IF current_user = %1$L AND session_user = %1$L AND OLD.id::text = current_setting('app.report_object_restore_id',true)
     AND (to_jsonb(OLD) - 'source_ciphertext') = (to_jsonb(NEW) - 'source_ciphertext') THEN
    RETURN NEW;
  END IF;
  IF NEW.household_id$s$,current_user);
  IF strpos(definition,before_text) = 0 THEN RAISE EXCEPTION 'unexpected prior report transition'; END IF;
  EXECUTE replace(definition,before_text,after_text);
END;
$setup$;

-- The private tables and all triggers use the schema captured at installation;
-- pg_temp is last so callers cannot shadow the privileged relation names.
DO $functions$
DECLARE
  s text := current_schema();
  f text;
BEGIN
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_fence_report_objects() RETURNS void
    LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    BEGIN
      UPDATE local_pilot_report_object_fence SET singleton=true WHERE singleton;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='missing report reconciliation fence'; END IF;
    END
    $fn$
  $ddl$,s);
  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_report_object_cleanup_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    BEGIN
      IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND (
        (to_jsonb(OLD) - 'completed_at') <> (to_jsonb(NEW) - 'completed_at')
        OR OLD.completed_at IS NOT NULL OR NEW.completed_at IS NULL)) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='immutable report object cleanup receipt';
      END IF;
      IF TG_OP = 'INSERT' AND pg_trigger_depth() < 2 THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='cleanup requires a retired object';
      END IF;
      IF EXISTS (SELECT 1 FROM local_pilot_report_blob_sources l
          WHERE (l.backend_id,l.namespace_id,l.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key)) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report object is still referenced';
      END IF;
      RETURN NEW;
    END
    $fn$
  $ddl$,s);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_report_object_intent_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    DECLARE
      previous_scope text;
      previous_report text;
      current_version integer;
    BEGIN
      IF TG_OP = 'INSERT' THEN
        IF NEW.state <> 'planned' OR session_user <> current_user OR NEW.source_ciphertext IS NULL THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='initial report object intent must be planned';
        END IF;
        PERFORM pa_local_pilot_fence_report_objects();
        previous_scope := current_setting('app.report_object_plan_household',true);
        PERFORM set_config('app.report_object_plan_household',NEW.household_id::text,true);
        PERFORM 1 FROM local_pilot_households h WHERE h.id=NEW.household_id AND h.status='active' AND h.stop_use_epoch=0;
        IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='household cannot stage report objects'; END IF;
        PERFORM set_config('app.report_object_plan_household',coalesce(previous_scope,''),true);
        previous_report := current_setting('app.report_object_restore_id',true);
        PERFORM set_config('app.report_object_restore_id',NEW.report_id::text,true);
        SELECT r.version INTO current_version FROM local_pilot_asq3_reports r WHERE r.household_id=NEW.household_id AND r.id=NEW.report_id;
        PERFORM set_config('app.report_object_restore_id',coalesce(previous_report,''),true);
        IF coalesce(current_version,0) IS DISTINCT FROM NEW.expected_version THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='stale report version at intent creation';
        END IF;
        IF EXISTS (SELECT 1 FROM local_pilot_report_blob_sources l WHERE (l.backend_id,l.namespace_id,l.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key))
           OR EXISTS (SELECT 1 FROM local_pilot_report_object_cleanup c WHERE (c.backend_id,c.namespace_id,c.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key)) THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report object key already used';
        END IF;
        NEW.ciphertext_byte_length := octet_length(NEW.source_ciphertext);
        NEW.ciphertext_sha256 := encode(sha256(NEW.source_ciphertext),'hex');
        RETURN NEW;
      END IF;
      IF TG_OP = 'DELETE' THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report write identities are immutable'; END IF;
      IF ROW(OLD.write_id,OLD.household_id,OLD.member_id,OLD.report_id,OLD.document_type,
             OLD.expected_version,OLD.expected_generation,OLD.input_sha256,OLD.source_media_type,OLD.source_fingerprint,
             OLD.source_byte_size,OLD.ciphertext_byte_length,OLD.ciphertext_sha256,OLD.backend_id,OLD.namespace_id,OLD.object_key)
         IS DISTINCT FROM ROW(NEW.write_id,NEW.household_id,NEW.member_id,NEW.report_id,NEW.document_type,
             NEW.expected_version,NEW.expected_generation,NEW.input_sha256,NEW.source_media_type,NEW.source_fingerprint,
             NEW.source_byte_size,NEW.ciphertext_byte_length,NEW.ciphertext_sha256,NEW.backend_id,NEW.namespace_id,NEW.object_key)
        OR NEW.source_ciphertext IS DISTINCT FROM OLD.source_ciphertext
        OR (OLD.object_version IS NOT NULL AND NEW.object_version IS DISTINCT FROM OLD.object_version)
        OR NOT ((OLD.state='planned' AND NEW.state IN ('verified','abandoned'))
          OR (OLD.state='verified' AND NEW.state='abandoned')
          OR (OLD.state='verified' AND NEW.state='committed' AND pg_trigger_depth()>1)
          OR (OLD.state='committed' AND NEW.state='reconciled' AND pg_trigger_depth()>1)
          OR (OLD.state='abandoned' AND NEW.state='reconciled')) THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='invalid report object intent transition';
      END IF;
      IF NEW.state IN ('committed','abandoned','reconciled') THEN NEW.source_ciphertext := NULL; END IF;
      IF NEW.state IN ('abandoned','reconciled') THEN
        NEW.household_id := NULL; NEW.member_id := NULL; NEW.report_id := NULL;
        NEW.document_type := NULL; NEW.expected_version := NULL; NEW.expected_generation := NULL;
        NEW.input_sha256 := NULL; NEW.source_media_type := NULL;
        NEW.source_fingerprint := NULL; NEW.source_byte_size := NULL;
        IF NEW.object_version IS NOT NULL THEN
          INSERT INTO local_pilot_report_object_cleanup
            (backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256)
          VALUES (NEW.backend_id,NEW.namespace_id,NEW.object_key,NEW.object_version,NEW.ciphertext_byte_length,NEW.ciphertext_sha256)
          ON CONFLICT (backend_id,namespace_id,object_key) DO NOTHING;
          NEW.state := 'reconciled';
        END IF;
      END IF;
      RETURN NEW;
    END
    $fn$
  $ddl$,s);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_report_object_location_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    BEGIN
      IF TG_OP='UPDATE' THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='replace the report object as a new immutable key';
      ELSIF TG_OP='INSERT' THEN
        PERFORM pa_local_pilot_fence_report_objects();
        IF EXISTS (SELECT 1 FROM local_pilot_report_object_cleanup c WHERE (c.backend_id,c.namespace_id,c.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key))
          OR EXISTS (SELECT 1 FROM local_pilot_report_object_writes w WHERE (w.backend_id,w.namespace_id,w.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key)
            AND (pg_trigger_depth() < 2 OR w.state <> 'verified' OR w.write_id::text IS DISTINCT FROM current_setting('app.report_object_write_id',true))) THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='reserved or retired report object key';
        END IF;
        RETURN NEW;
      END IF;
      PERFORM pa_local_pilot_fence_report_objects();
      -- A direct removal of an object-only locator would leave no authoritative source.
      IF pg_trigger_depth() < 2 AND EXISTS (SELECT 1 FROM local_pilot_report_object_writes w
        WHERE (w.backend_id,w.namespace_id,w.object_key)=(OLD.backend_id,OLD.namespace_id,OLD.object_key) AND w.state='committed') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='restore or retire the report before removing its locator';
      END IF;
      INSERT INTO local_pilot_report_object_cleanup (backend_id,namespace_id,object_key,object_version,ciphertext_byte_length,ciphertext_sha256)
      VALUES (OLD.backend_id,OLD.namespace_id,OLD.object_key,OLD.object_version,OLD.ciphertext_byte_length,OLD.ciphertext_sha256);
      UPDATE local_pilot_report_object_writes SET state='reconciled' WHERE state='committed'
        AND (backend_id,namespace_id,object_key)=(OLD.backend_id,OLD.namespace_id,OLD.object_key);
      RETURN OLD;
    END
    $fn$
  $ddl$,s);

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_report_object_mutation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    DECLARE
      w local_pilot_report_object_writes%%ROWTYPE;
      loc local_pilot_report_blob_sources%%ROWTYPE;
      operation_id text := nullif(current_setting('app.report_object_write_id',true),'');
      previous_version integer := 0;
      replacing boolean := false;
      restoring boolean;
    BEGIN
      IF TG_NAME='report_object_supersede_intents' THEN
        -- Executed after any winning report write (including a legacy writer).
        -- Other members' in-flight operations at the old version can no longer commit.
        PERFORM pa_local_pilot_fence_report_objects();
        UPDATE local_pilot_report_object_writes SET state='abandoned'
          WHERE household_id=NEW.household_id AND report_id=NEW.id AND expected_version<NEW.version AND state IN ('planned','verified');
        RETURN NEW;
      END IF;
      IF TG_OP='DELETE' THEN
        PERFORM pa_local_pilot_fence_report_objects();
        DELETE FROM local_pilot_report_blob_sources WHERE household_id=OLD.household_id AND report_id=OLD.id;
        UPDATE local_pilot_report_object_writes SET state='abandoned'
          WHERE household_id=OLD.household_id AND report_id=OLD.id AND state IN ('planned','verified');
        RETURN OLD;
      END IF;
      IF TG_OP='UPDATE' THEN
        previous_version := OLD.version;
        replacing := ROW(OLD.source_media_type,OLD.source_byte_size,OLD.source_fingerprint,OLD.source_ciphertext)
             IS DISTINCT FROM ROW(NEW.source_media_type,NEW.source_byte_size,NEW.source_fingerprint,NEW.source_ciphertext);
      END IF;
      restoring := session_user=current_user AND NEW.id::text IS NOT DISTINCT FROM current_setting('app.report_object_restore_id',true);
      IF restoring THEN
        SELECT * INTO STRICT loc FROM local_pilot_report_blob_sources WHERE household_id=NEW.household_id AND report_id=NEW.id FOR UPDATE;
        IF TG_OP <> 'UPDATE' OR NEW.source_ciphertext IS NULL
          OR loc.document_type <> NEW.document_type OR loc.source_fingerprint <> NEW.source_fingerprint OR loc.source_byte_size <> NEW.source_byte_size
          OR loc.ciphertext_byte_length <> octet_length(NEW.source_ciphertext) OR loc.ciphertext_sha256 <> encode(sha256(NEW.source_ciphertext),'hex') THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='invalid report source restoration';
        END IF;
        IF TG_WHEN='AFTER' THEN DELETE FROM local_pilot_report_blob_sources WHERE household_id=NEW.household_id AND report_id=NEW.id; END IF;
        RETURN NEW;
      END IF;

      IF operation_id IS NULL THEN
        IF TG_WHEN='BEFORE' AND (TG_OP='INSERT' OR replacing) THEN
          IF NEW.source_ciphertext IS NULL OR EXISTS (SELECT 1 FROM local_pilot_report_blob_sources WHERE household_id=NEW.household_id AND report_id=NEW.id) THEN
            RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='registered report source requires a coordinated replacement';
          END IF;
        END IF;
        RETURN NEW;
      END IF;

      IF session_user IS DISTINCT FROM %2$L OR current_setting('role') <> 'none' OR NEW.status <> 'draft'
        OR NEW.household_id::text IS DISTINCT FROM current_setting('app.household_id',true)
        OR (TG_OP='UPDATE' AND OLD.status <> 'draft') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='invalid report write context';
      END IF;
      PERFORM 1 FROM local_pilot_households h WHERE h.id=NEW.household_id AND h.status='active' AND h.stop_use_epoch=0 FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='inactive report write context'; END IF;
      PERFORM 1 FROM local_pilot_members m WHERE m.household_id=NEW.household_id AND m.id::text=current_setting('app.member_id',true)
        AND m.status='active' AND m.revoked_at IS NULL FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='inactive report writer'; END IF;

      SELECT * INTO w FROM local_pilot_report_object_writes WHERE write_id=operation_id::uuid FOR UPDATE;
      SELECT * INTO loc FROM local_pilot_report_blob_sources WHERE household_id=NEW.household_id AND report_id=NEW.id FOR UPDATE;
      IF w.state IS DISTINCT FROM 'verified' OR w.household_id IS DISTINCT FROM NEW.household_id OR w.report_id IS DISTINCT FROM NEW.id
        OR w.member_id::text IS DISTINCT FROM current_setting('app.member_id',true) OR w.document_type IS DISTINCT FROM NEW.document_type
        OR w.expected_version IS DISTINCT FROM previous_version OR w.expected_generation IS DISTINCT FROM coalesce(loc.source_generation,0)
        OR w.input_sha256 IS DISTINCT FROM current_setting('app.report_object_input_sha256',true)
        OR (w.source_media_type,w.source_fingerprint,w.source_byte_size) IS DISTINCT FROM (NEW.source_media_type,NEW.source_fingerprint,NEW.source_byte_size)
        OR NEW.version::bigint <> previous_version::bigint+1 THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report write binding has changed';
      END IF;
      IF TG_WHEN='BEFORE' THEN
        IF NEW.source_ciphertext IS DISTINCT FROM w.source_ciphertext THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='report write bytes differ from verified container';
        END IF;
        NEW.source_ciphertext := NULL;
      ELSE
        IF loc.report_id IS NOT NULL THEN DELETE FROM local_pilot_report_blob_sources WHERE household_id=NEW.household_id AND report_id=NEW.id; END IF;
        INSERT INTO local_pilot_report_blob_sources
          (household_id,report_id,document_type,source_fingerprint,source_byte_size,source_generation,backend_id,namespace_id,object_key,object_version,object_format,ciphertext_byte_length,ciphertext_sha256)
        VALUES (w.household_id,w.report_id,w.document_type,w.source_fingerprint,w.source_byte_size,w.expected_generation+1,w.backend_id,w.namespace_id,w.object_key,w.object_version,'PASQ1',w.ciphertext_byte_length,w.ciphertext_sha256);
        UPDATE local_pilot_report_object_writes SET state='committed' WHERE write_id=w.write_id;
      END IF;
      RETURN NEW;
    END
    $fn$
  $ddl$,s,current_setting('app.local_pilot_runtime_role'));

  EXECUTE format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_restore_report_object(p_household uuid,p_report uuid,p_version integer,p_generation integer,p_key uuid,p_object_version text,p_bytes bytea)
    RETURNS boolean LANGUAGE plpgsql STRICT SECURITY INVOKER SET search_path = pg_catalog, %1$I, pg_temp AS $fn$
    DECLARE
      previous_scope text := current_setting('app.report_object_restore_id',true);
      r local_pilot_asq3_reports%%ROWTYPE;
      l local_pilot_report_blob_sources%%ROWTYPE;
    BEGIN
      IF current_user <> %2$L OR session_user <> current_user OR current_setting('role') <> 'none' THEN
        RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='report restoration requires the storage owner';
      END IF;
      PERFORM set_config('app.report_object_restore_id',p_report::text,true);
      SELECT * INTO STRICT r FROM local_pilot_asq3_reports WHERE household_id=p_household AND id=p_report AND version=p_version FOR UPDATE;
      SELECT * INTO l FROM local_pilot_report_blob_sources WHERE household_id=p_household AND report_id=p_report FOR UPDATE;
      IF NOT FOUND THEN
        -- A caller can independently inspect its current database source. An
        -- unlinked global tombstone does not prove which report was restored.
        PERFORM set_config('app.report_object_restore_id',coalesce(previous_scope,''),true);
        RETURN false;
      ELSE
        IF l.source_generation<>p_generation OR l.object_key<>p_key OR l.object_version<>p_object_version THEN
          RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='stale reverse transfer binding';
        END IF;
        UPDATE local_pilot_asq3_reports SET source_ciphertext=p_bytes WHERE household_id=p_household AND id=p_report;
      END IF;
      PERFORM set_config('app.report_object_restore_id',coalesce(previous_scope,''),true);
      RETURN true;
    END
    $fn$
  $ddl$,s,current_user);
  FOREACH f IN ARRAY ARRAY['pa_local_pilot_fence_report_objects()','pa_local_pilot_report_object_cleanup_guard()','pa_local_pilot_report_object_intent_guard()',
    'pa_local_pilot_report_object_location_guard()','pa_local_pilot_report_object_mutation()',
    'pa_local_pilot_restore_report_object(uuid,uuid,integer,integer,uuid,text,bytea)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f::regprocedure);
    IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
      WHERE p.oid=f::regprocedure AND a.grantee<>p.proowner) THEN RAISE EXCEPTION 'unexpected report workflow function grant'; END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a
    WHERE c.oid IN ('local_pilot_report_object_writes'::regclass,'local_pilot_report_object_cleanup'::regclass,'local_pilot_report_object_fence'::regclass)
      AND a.grantee<>c.relowner) THEN RAISE EXCEPTION 'unexpected report workflow table grant'; END IF;
END;
$functions$;

CREATE TRIGGER report_object_cleanup_guard BEFORE INSERT OR UPDATE OR DELETE ON local_pilot_report_object_cleanup FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_cleanup_guard();
CREATE TRIGGER report_object_intent_guard BEFORE INSERT OR UPDATE OR DELETE ON local_pilot_report_object_writes FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_intent_guard();
CREATE TRIGGER report_object_location_guard BEFORE INSERT OR UPDATE ON local_pilot_report_blob_sources FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_location_guard();
CREATE TRIGGER report_object_location_release AFTER DELETE ON local_pilot_report_blob_sources FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_location_guard();
CREATE TRIGGER report_object_mutation_before BEFORE INSERT OR UPDATE OF source_ciphertext,source_fingerprint,source_byte_size,source_media_type OR DELETE ON local_pilot_asq3_reports
  FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_mutation();
CREATE TRIGGER report_object_mutation_after AFTER INSERT OR UPDATE OF source_ciphertext,source_fingerprint,source_byte_size,source_media_type ON local_pilot_asq3_reports
  FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_mutation();

CREATE TRIGGER report_object_supersede_intents AFTER INSERT OR UPDATE OF version ON local_pilot_asq3_reports
  FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_report_object_mutation();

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
    ($frag$SELECT count(*) = 28$frag$, $frag$SELECT count(*) = 29$frag$),
    ($frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$, $frag$AND count(*) FILTER (
                         WHERE migration.name =
                               '0028_local_pilot_report_source_locations.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$frag$)
    ,($frag$DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$frag$, $frag$PERFORM %1$I.pa_local_pilot_fence_report_objects();
        UPDATE %1$I.local_pilot_report_object_writes SET state='abandoned'
        WHERE household_id=p_household_id AND state IN ('planned','verified');
        DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$frag$)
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
