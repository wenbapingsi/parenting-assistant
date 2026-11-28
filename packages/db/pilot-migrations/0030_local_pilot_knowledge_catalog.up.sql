BEGIN;

-- Exact ordered ledger names through 0029; the migration runner verifies each file checksum.
DO $preflight$
BEGIN
  IF current_user <> session_user OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname=current_schema()) IS DISTINCT FROM current_user::regrole
    OR (SELECT encode(sha256(convert_to(string_agg(name,E'\n' ORDER BY name COLLATE "C"),'UTF8')),'hex')
        FROM schema_migrations) IS DISTINCT FROM 'dbb660cd08c92b5ecc51a93e9478e89dd52e283dd7ed852bb0000cab2e4f17f8'
  THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='knowledge migration requires its exact predecessor'; END IF;
END;
$preflight$;

-- Deployment-level public-reference material. No household IDs, household-purge triggers or Web grants.
CREATE TABLE local_pilot_knowledge_catalogs (
  catalog_id uuid PRIMARY KEY CHECK (catalog_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  catalog_revision bigint NOT NULL CHECK (catalog_revision BETWEEN 0 AND 9007199254740991),
  governance_enabled boolean NOT NULL,
  manifest_sha256 text COLLATE "C" NOT NULL CHECK (manifest_sha256 ~ '^[0-9a-f]{64}$')
);
CREATE TABLE local_pilot_knowledge_originals (
  catalog_id uuid NOT NULL REFERENCES local_pilot_knowledge_catalogs,
  content_sha256 text COLLATE "C" NOT NULL CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  original_id uuid NOT NULL CHECK (original_id <> catalog_id AND original_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  byte_length integer NOT NULL CHECK (byte_length BETWEEN 1 AND 8388608),
  PRIMARY KEY (catalog_id,content_sha256), UNIQUE (catalog_id,original_id)
);
CREATE TABLE local_pilot_knowledge_parts (
  catalog_id uuid NOT NULL, content_sha256 text COLLATE "C" NOT NULL,
  part_index integer NOT NULL CHECK (part_index BETWEEN 0 AND 15),
  backend_id text COLLATE "C" NOT NULL CHECK (backend_id ~ '^[a-z][a-z0-9_-]{0,62}$'),
  namespace_id uuid NOT NULL CHECK (namespace_id=catalog_id),
  object_key uuid NOT NULL CHECK (object_key::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  object_version text COLLATE "C" NOT NULL CHECK (octet_length(object_version) BETWEEN 1 AND 1024
    AND object_version <> 'null' AND btrim(object_version) <> '' AND object_version !~ '[[:cntrl:]]'),
  ciphertext_byte_length integer NOT NULL CHECK (ciphertext_byte_length BETWEEN 73 AND 700000),
  ciphertext_sha256 text COLLATE "C" NOT NULL CHECK (ciphertext_sha256 ~ '^[0-9a-f]{64}$'),
  PRIMARY KEY (catalog_id,content_sha256,part_index), UNIQUE (backend_id,namespace_id,object_key),
  FOREIGN KEY (catalog_id,content_sha256) REFERENCES local_pilot_knowledge_originals
);
CREATE TABLE local_pilot_knowledge_versions (
  catalog_id uuid NOT NULL REFERENCES local_pilot_knowledge_catalogs,
  ordinal integer NOT NULL CHECK (ordinal BETWEEN 0 AND 255),
  metadata jsonb NOT NULL CHECK (jsonb_typeof(metadata)='object'
    AND metadata ?& ARRAY['versionId','recordRevision','sourceKey','versionLabel','status','sourceAvailable','syncState','objectName','contentSha256','sizeBytes']
    AND jsonb_typeof(metadata->'sourceAvailable')='boolean' AND jsonb_typeof(metadata->'contentSha256')='string'
    AND (metadata->>'contentSha256') COLLATE "C" ~ '^[0-9a-f]{64}$'
    AND jsonb_typeof(metadata->'sizeBytes')='number' AND (metadata->>'sizeBytes')::integer BETWEEN 1 AND 8388608
    AND CASE WHEN (metadata->>'sourceAvailable')::boolean THEN jsonb_typeof(metadata->'objectName')='string'
      ELSE metadata->>'status'='withdrawn' AND metadata->'syncState'='"cleanup_complete"'::jsonb AND metadata->'objectName'='null'::jsonb END),
  version_id uuid GENERATED ALWAYS AS ((metadata->>'versionId')::uuid) STORED NOT NULL
    CHECK (version_id::text ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]'),
  source_key text COLLATE "C" GENERATED ALWAYS AS (metadata->>'sourceKey') STORED NOT NULL
    CHECK (source_key ~ '^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$'),
  version_label text COLLATE "C" GENERATED ALWAYS AS (metadata->>'versionLabel') STORED NOT NULL
    CHECK (char_length(version_label) BETWEEN 1 AND 128),
  status text GENERATED ALWAYS AS (metadata->>'status') STORED NOT NULL
    CHECK (status IN ('draft','published','superseded','withdrawn')),
  record_revision bigint GENERATED ALWAYS AS ((metadata->>'recordRevision')::bigint) STORED NOT NULL
    CHECK (record_revision BETWEEN 1 AND 9007199254740991),
  original_sha256 text COLLATE "C" GENERATED ALWAYS AS (CASE WHEN (metadata->>'sourceAvailable')::boolean
    THEN metadata->>'contentSha256' END) STORED,
  PRIMARY KEY (catalog_id,version_id), UNIQUE (catalog_id,ordinal), UNIQUE (catalog_id,source_key,version_label),
  FOREIGN KEY (catalog_id,original_sha256) REFERENCES local_pilot_knowledge_originals
);
CREATE UNIQUE INDEX local_pilot_knowledge_one_published ON local_pilot_knowledge_versions (catalog_id,source_key)
  WHERE status='published';
CREATE TABLE local_pilot_knowledge_cleanup (
  catalog_id uuid NOT NULL REFERENCES local_pilot_knowledge_catalogs, original_id uuid NOT NULL,
  part_index integer NOT NULL, backend_id text COLLATE "C" NOT NULL, namespace_id uuid NOT NULL CHECK (namespace_id=catalog_id),
  object_key uuid NOT NULL, object_version text COLLATE "C" NOT NULL,
  ciphertext_byte_length integer NOT NULL, ciphertext_sha256 text COLLATE "C" NOT NULL,
  retired_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz CHECK (completed_at >= retired_at),
  PRIMARY KEY (backend_id,namespace_id,object_key)
);

CREATE FUNCTION pa_local_pilot_knowledge_storage_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $fn$
BEGIN
  IF TG_TABLE_NAME='local_pilot_knowledge_catalogs' THEN
    IF NEW.catalog_id=OLD.catalog_id AND NEW.manifest_sha256=OLD.manifest_sha256
       AND NEW.catalog_revision>=OLD.catalog_revision AND (NOT OLD.governance_enabled OR NEW.governance_enabled) THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='local_pilot_knowledge_parts' AND TG_OP='INSERT' THEN
    -- A write lock (not just a lock-only tuple) serializes retirement vs. key registration at all isolation levels.
    UPDATE local_pilot_knowledge_catalogs SET catalog_revision=catalog_revision WHERE catalog_id=NEW.catalog_id;
    IF EXISTS (SELECT FROM local_pilot_knowledge_originals o WHERE
         (o.catalog_id,o.content_sha256)=(NEW.catalog_id,NEW.content_sha256) AND NEW.part_index<(o.byte_length+524287)/524288)
       AND NOT EXISTS (SELECT FROM local_pilot_knowledge_cleanup c WHERE
         (c.backend_id,c.namespace_id,c.object_key)=(NEW.backend_id,NEW.namespace_id,NEW.object_key)) THEN RETURN NEW; END IF;
  ELSIF TG_TABLE_NAME='local_pilot_knowledge_cleanup' THEN
    IF TG_OP='INSERT' AND pg_trigger_depth()>1 THEN RETURN NEW; END IF;
    IF TG_OP='UPDATE' AND OLD.completed_at IS NULL AND NEW.completed_at IS NOT NULL
       AND to_jsonb(OLD)-'completed_at'=to_jsonb(NEW)-'completed_at' THEN RETURN NEW; END IF;
  ELSIF TG_OP='DELETE' AND pg_trigger_depth()>1 THEN RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='immutable knowledge object registration';
END;
$fn$;

CREATE FUNCTION pa_local_pilot_knowledge_version_changed() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $fn$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF OLD.catalog_id<>NEW.catalog_id OR OLD.ordinal<>NEW.ordinal OR OLD.version_id<>NEW.version_id OR
       OLD.source_key<>NEW.source_key OR OLD.version_label<>NEW.version_label OR OLD.record_revision>=NEW.record_revision OR
       OLD.metadata->>'contentSha256'<>NEW.metadata->>'contentSha256' OR
       (OLD.original_sha256 IS NULL AND NEW.original_sha256 IS NOT NULL) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='invalid knowledge version transition';
    END IF;
  END IF;
  UPDATE local_pilot_knowledge_catalogs SET catalog_revision=catalog_revision+1 WHERE catalog_id=OLD.catalog_id;
  IF OLD.original_sha256 IS NULL OR (TG_OP='UPDATE' AND NEW.original_sha256=OLD.original_sha256) THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM local_pilot_knowledge_versions v WHERE
      (v.catalog_id,v.original_sha256)=(OLD.catalog_id,OLD.original_sha256)) THEN RETURN NULL; END IF;

  INSERT INTO local_pilot_knowledge_cleanup (catalog_id,original_id,part_index,backend_id,namespace_id,object_key,
      object_version,ciphertext_byte_length,ciphertext_sha256)
    SELECT p.catalog_id,o.original_id,p.part_index,p.backend_id,p.namespace_id,p.object_key,
           p.object_version,p.ciphertext_byte_length,p.ciphertext_sha256
    FROM local_pilot_knowledge_parts p JOIN local_pilot_knowledge_originals o USING(catalog_id,content_sha256)
    WHERE (p.catalog_id,p.content_sha256)=(OLD.catalog_id,OLD.original_sha256);
  DELETE FROM local_pilot_knowledge_parts p WHERE (p.catalog_id,p.content_sha256)=(OLD.catalog_id,OLD.original_sha256);
  DELETE FROM local_pilot_knowledge_originals o WHERE (o.catalog_id,o.content_sha256)=(OLD.catalog_id,OLD.original_sha256);
  RETURN NULL;
END;
$fn$;

-- Originals may be inserted before parts and version rows in one import transaction.
CREATE FUNCTION pa_local_pilot_knowledge_original_complete() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER AS $fn$
DECLARE expected integer := (NEW.byte_length+524287)/524288;
BEGIN
  IF EXISTS (SELECT FROM local_pilot_knowledge_originals o WHERE (o.catalog_id,o.content_sha256)=(NEW.catalog_id,NEW.content_sha256))
     AND (NOT EXISTS (SELECT FROM local_pilot_knowledge_versions v WHERE (v.catalog_id,v.original_sha256)=(NEW.catalog_id,NEW.content_sha256))
       OR NOT (SELECT count(*)=expected AND max(p.part_index)=expected-1 FROM local_pilot_knowledge_parts p
               WHERE (p.catalog_id,p.content_sha256)=(NEW.catalog_id,NEW.content_sha256))) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='incomplete knowledge original';
  END IF;
  RETURN NULL;
END;
$fn$;

DO $acl$
DECLARE n text;
BEGIN
  FOREACH n IN ARRAY ARRAY['local_pilot_knowledge_catalogs','local_pilot_knowledge_versions','local_pilot_knowledge_originals',
    'local_pilot_knowledge_parts','local_pilot_knowledge_cleanup'] LOOP
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC',n);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',n);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',n);
    EXECUTE format('CREATE POLICY knowledge_private ON %I FOR ALL TO %I USING (current_user=%L) WITH CHECK (current_user=%L)',
      n,current_user,current_user,current_user);
    IF EXISTS (SELECT FROM pg_class c CROSS JOIN LATERAL aclexplode(c.relacl) a WHERE c.oid=n::regclass AND a.grantee<>c.relowner) THEN
      RAISE EXCEPTION 'unexpected knowledge table grant';
    END IF;
  END LOOP;
  FOREACH n IN ARRAY ARRAY['pa_local_pilot_knowledge_storage_guard','pa_local_pilot_knowledge_version_changed',
    'pa_local_pilot_knowledge_original_complete'] LOOP
    EXECUTE format('ALTER FUNCTION %I() SET search_path TO pg_catalog,%I,pg_temp',n,current_schema());
    EXECUTE format('REVOKE ALL ON FUNCTION %I() FROM PUBLIC',n);
    IF EXISTS (SELECT FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a
               WHERE p.oid=(n||'()')::regprocedure AND a.grantee<>p.proowner) THEN RAISE EXCEPTION 'unexpected knowledge function grant'; END IF;
  END LOOP;
END;
$acl$;

CREATE TRIGGER knowledge_catalog_guard BEFORE UPDATE ON local_pilot_knowledge_catalogs FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_storage_guard();
CREATE TRIGGER knowledge_original_guard BEFORE UPDATE OR DELETE ON local_pilot_knowledge_originals FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_storage_guard();
CREATE TRIGGER knowledge_part_guard BEFORE INSERT OR UPDATE OR DELETE ON local_pilot_knowledge_parts FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_storage_guard();
CREATE TRIGGER knowledge_cleanup_guard BEFORE INSERT OR UPDATE OR DELETE ON local_pilot_knowledge_cleanup FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_storage_guard();
CREATE TRIGGER knowledge_version_changed AFTER UPDATE OR DELETE ON local_pilot_knowledge_versions FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_version_changed();
CREATE CONSTRAINT TRIGGER knowledge_original_complete AFTER INSERT ON local_pilot_knowledge_originals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_knowledge_original_complete();

-- The deployment knowledge catalog is independent of household purge. Only the ledger gate changes.
DO $purge_ledger$
DECLARE
  routine regprocedure := 'pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'::regprocedure;
  definition text;
  before_clause text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  after_clause text := $fragment$AND count(*) FILTER (
                         WHERE migration.name =
                               '0029_local_pilot_report_object_writes.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0030_local_pilot_knowledge_catalog.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$fragment$;
  had_execute boolean := has_function_privilege(current_user,routine,'EXECUTE');
BEGIN
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I',routine,current_user);
  definition := pg_get_functiondef(routine);
  IF strpos(definition,'SELECT count(*) = 29') = 0 OR strpos(definition,before_clause) = 0 THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='unexpected predecessor purge contract';
  END IF;
  EXECUTE replace(replace(definition,'SELECT count(*) = 29','SELECT count(*) = 30'),before_clause,after_clause);
  IF NOT had_execute THEN EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM %I',routine,current_user); END IF;
END;
$purge_ledger$;

COMMIT;
