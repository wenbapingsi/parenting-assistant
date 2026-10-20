BEGIN;

DO $child_resources_contract$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  issuer_role_name text := pg_catalog.current_setting('app.local_pilot_issuer_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
BEGIN
  IF pilot_schema_name IS NULL
    OR pilot_schema_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR runtime_role_name IS NULL
    OR runtime_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR issuer_role_name IS NULL
    OR issuer_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR maintenance_role_name IS NULL
    OR maintenance_role_name !~ '^[a-z][a-z0-9_]{0,62}$'
    OR pg_catalog.current_schema() IS DISTINCT FROM pilot_schema_name
    OR pg_catalog.current_schemas(false)::text[]
      IS DISTINCT FROM ARRAY[pilot_schema_name]::text[]
    OR current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR (SELECT namespace.nspowner
        FROM pg_catalog.pg_namespace AS namespace
        WHERE namespace.nspname = pilot_schema_name)
       <> current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(migration.name ORDER BY migration.name)
        FROM schema_migrations AS migration)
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
         '0011_local_pilot_asq3_report_deletion.up.sql'
       ]::text[]
    OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_class AS relation
      WHERE relation.relnamespace = pilot_schema_name::pg_catalog.regnamespace
        AND relation.relname IN (
          'local_pilot_child_toys',
          'local_pilot_child_toy_ability_links',
          'local_pilot_child_toy_challenges',
          'local_pilot_child_toy_play_events',
          'local_pilot_child_books',
          'local_pilot_child_book_goals',
          'local_pilot_child_book_reading_events'
        )
    ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'local pilot child resource migration requires the exact prior contract';
  END IF;
END;
$child_resources_contract$;

LOCK TABLE
  local_pilot_households,
  local_pilot_members,
  local_pilot_child_profile_revisions,
  local_pilot_deletion_requests,
  local_pilot_purge_receipts
IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE local_pilot_child_toys (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_toys_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_toys_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_toys_status_check
    CHECK (status IN ('active', 'archived')),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_toys_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_toys_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  archived_at timestamptz,
  CONSTRAINT local_pilot_child_toys_pkey PRIMARY KEY (household_id, id),
  CONSTRAINT local_pilot_child_toys_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_toys_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_toys_lifecycle_check
    CHECK (
      (status = 'active' AND archived_at IS NULL)
      OR (status = 'archived' AND archived_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_child_toys_time_check
    CHECK (
      created_at <= updated_at
      AND (archived_at IS NULL OR (created_at <= archived_at AND archived_at <= updated_at))
    )
);

CREATE TABLE local_pilot_child_toy_ability_links (
  household_id uuid NOT NULL,
  toy_id uuid NOT NULL,
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_toy_ability_links_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_toy_ability_links_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_toy_ability_links_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_toy_ability_links_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_child_toy_ability_links_pkey PRIMARY KEY (household_id, toy_id, id),
  CONSTRAINT local_pilot_child_toy_ability_links_toy_fk
    FOREIGN KEY (household_id, toy_id)
    REFERENCES local_pilot_child_toys (household_id, id) ON DELETE CASCADE,
  CONSTRAINT local_pilot_child_toy_ability_links_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_toy_ability_links_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_toy_ability_links_time_check CHECK (created_at <= updated_at)
);

CREATE TABLE local_pilot_child_toy_challenges (
  household_id uuid NOT NULL,
  toy_id uuid NOT NULL,
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_toy_challenges_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_toy_challenges_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_toy_challenges_status_check
    CHECK (status IN ('active', 'retired')),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_toy_challenges_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_toy_challenges_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  retired_at timestamptz,
  CONSTRAINT local_pilot_child_toy_challenges_pkey PRIMARY KEY (household_id, toy_id, id),
  CONSTRAINT local_pilot_child_toy_challenges_toy_fk
    FOREIGN KEY (household_id, toy_id)
    REFERENCES local_pilot_child_toys (household_id, id) ON DELETE CASCADE,
  CONSTRAINT local_pilot_child_toy_challenges_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_toy_challenges_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_toy_challenges_lifecycle_check
    CHECK (
      (status = 'active' AND retired_at IS NULL)
      OR (status = 'retired' AND retired_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_child_toy_challenges_time_check
    CHECK (
      created_at <= updated_at
      AND (retired_at IS NULL OR (created_at <= retired_at AND retired_at <= updated_at))
    )
);

CREATE TABLE local_pilot_child_toy_play_events (
  household_id uuid NOT NULL,
  toy_id uuid NOT NULL,
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_toy_play_events_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  challenge_id uuid,
  occurred_on date NOT NULL,
  version integer NOT NULL
    CONSTRAINT local_pilot_child_toy_play_events_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_toy_play_events_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_toy_play_events_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_child_toy_play_events_pkey PRIMARY KEY (household_id, toy_id, id),
  CONSTRAINT local_pilot_child_toy_play_events_toy_fk
    FOREIGN KEY (household_id, toy_id)
    REFERENCES local_pilot_child_toys (household_id, id) ON DELETE CASCADE,
  CONSTRAINT local_pilot_child_toy_play_events_challenge_fk
    FOREIGN KEY (household_id, toy_id, challenge_id)
    REFERENCES local_pilot_child_toy_challenges (household_id, toy_id, id),
  CONSTRAINT local_pilot_child_toy_play_events_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_toy_play_events_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_toy_play_events_time_check CHECK (created_at <= updated_at)
);

CREATE TABLE local_pilot_child_books (
  household_id uuid NOT NULL REFERENCES local_pilot_households(id),
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_books_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_books_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_books_status_check
    CHECK (status IN ('active', 'archived')),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_books_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_books_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  archived_at timestamptz,
  CONSTRAINT local_pilot_child_books_pkey PRIMARY KEY (household_id, id),
  CONSTRAINT local_pilot_child_books_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_books_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_books_lifecycle_check
    CHECK (
      (status = 'active' AND archived_at IS NULL)
      OR (status = 'archived' AND archived_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_child_books_time_check
    CHECK (
      created_at <= updated_at
      AND (archived_at IS NULL OR (created_at <= archived_at AND archived_at <= updated_at))
    )
);

CREATE TABLE local_pilot_child_book_goals (
  household_id uuid NOT NULL,
  book_id uuid NOT NULL,
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_book_goals_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  version integer NOT NULL
    CONSTRAINT local_pilot_child_book_goals_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  status text NOT NULL
    CONSTRAINT local_pilot_child_book_goals_status_check
    CHECK (status IN ('active', 'retired')),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_book_goals_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_book_goals_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  retired_at timestamptz,
  CONSTRAINT local_pilot_child_book_goals_pkey PRIMARY KEY (household_id, book_id, id),
  CONSTRAINT local_pilot_child_book_goals_book_fk
    FOREIGN KEY (household_id, book_id)
    REFERENCES local_pilot_child_books (household_id, id) ON DELETE CASCADE,
  CONSTRAINT local_pilot_child_book_goals_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_book_goals_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_book_goals_lifecycle_check
    CHECK (
      (status = 'active' AND retired_at IS NULL)
      OR (status = 'retired' AND retired_at IS NOT NULL)
    ),
  CONSTRAINT local_pilot_child_book_goals_time_check
    CHECK (
      created_at <= updated_at
      AND (retired_at IS NULL OR (created_at <= retired_at AND retired_at <= updated_at))
    )
);

CREATE TABLE local_pilot_child_book_reading_events (
  household_id uuid NOT NULL,
  book_id uuid NOT NULL,
  id uuid NOT NULL
    CONSTRAINT local_pilot_child_book_reading_events_id_uuidv7
    CHECK (
      substring(id::text FROM 15 FOR 1) = '7'
      AND substring(id::text FROM 20 FOR 1) IN ('8', '9', 'a', 'b')
    ),
  goal_id uuid,
  occurred_on date NOT NULL,
  version integer NOT NULL
    CONSTRAINT local_pilot_child_book_reading_events_version_check
    CHECK (version BETWEEN 1 AND 2147483647),
  payload_ciphertext bytea NOT NULL
    CONSTRAINT local_pilot_child_book_reading_events_payload_check
    CHECK (
      octet_length(payload_ciphertext) BETWEEN 43 AND 65536
      AND substring(payload_ciphertext FROM 1 FOR 4) = decode('50414632', 'hex')
    ),
  idempotency_key text NOT NULL
    CONSTRAINT local_pilot_child_book_reading_events_idempotency_check
    CHECK (
      octet_length(idempotency_key) BETWEEN 16 AND 128
      AND idempotency_key ~ '^[A-Za-z0-9_-]+$'
    ),
  created_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  CONSTRAINT local_pilot_child_book_reading_events_pkey PRIMARY KEY (household_id, book_id, id),
  CONSTRAINT local_pilot_child_book_reading_events_book_fk
    FOREIGN KEY (household_id, book_id)
    REFERENCES local_pilot_child_books (household_id, id) ON DELETE CASCADE,
  CONSTRAINT local_pilot_child_book_reading_events_goal_fk
    FOREIGN KEY (household_id, book_id, goal_id)
    REFERENCES local_pilot_child_book_goals (household_id, book_id, id),
  CONSTRAINT local_pilot_child_book_reading_events_creator_fk
    FOREIGN KEY (household_id, created_by_member_id)
    REFERENCES local_pilot_members (household_id, id),
  CONSTRAINT local_pilot_child_book_reading_events_idempotency_unique
    UNIQUE (household_id, created_by_member_id, idempotency_key),
  CONSTRAINT local_pilot_child_book_reading_events_time_check CHECK (created_at <= updated_at)
);

CREATE INDEX local_pilot_child_toys_household_created_idx
  ON local_pilot_child_toys (household_id, created_at DESC, id DESC);
CREATE INDEX local_pilot_child_toy_ability_links_parent_created_idx
  ON local_pilot_child_toy_ability_links (household_id, toy_id, created_at DESC, id DESC);
CREATE INDEX local_pilot_child_toy_challenges_parent_created_idx
  ON local_pilot_child_toy_challenges (household_id, toy_id, created_at DESC, id DESC);
CREATE INDEX local_pilot_child_toy_play_events_parent_created_idx
  ON local_pilot_child_toy_play_events (
    household_id, toy_id, occurred_on DESC, created_at DESC, id DESC
  );
CREATE INDEX local_pilot_child_books_household_created_idx
  ON local_pilot_child_books (household_id, created_at DESC, id DESC);
CREATE INDEX local_pilot_child_book_goals_parent_created_idx
  ON local_pilot_child_book_goals (household_id, book_id, created_at DESC, id DESC);
CREATE INDEX local_pilot_child_book_reading_events_parent_created_idx
  ON local_pilot_child_book_reading_events (
    household_id, book_id, occurred_on DESC, created_at DESC, id DESC
  );

REVOKE ALL ON TABLE
  local_pilot_child_toys,
  local_pilot_child_toy_ability_links,
  local_pilot_child_toy_challenges,
  local_pilot_child_toy_play_events,
  local_pilot_child_books,
  local_pilot_child_book_goals,
  local_pilot_child_book_reading_events
FROM PUBLIC;

DO $child_resource_policies$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  runtime_role_name text := pg_catalog.current_setting('app.local_pilot_runtime_role', true);
  maintenance_role_name text := pg_catalog.current_setting(
    'app.local_pilot_maintenance_role', true
  );
  migration_role_name text := current_user;
  relation_name text;
  relation_names constant text[] := ARRAY[
    'local_pilot_child_toys',
    'local_pilot_child_toy_ability_links',
    'local_pilot_child_toy_challenges',
    'local_pilot_child_toy_play_events',
    'local_pilot_child_books',
    'local_pilot_child_book_goals',
    'local_pilot_child_book_reading_events'
  ];
BEGIN
  FOREACH relation_name IN ARRAY relation_names LOOP
    EXECUTE pg_catalog.format(
      'REVOKE ALL ON TABLE %1$I.%2$I FROM %3$I, %4$I, %5$I',
      pilot_schema_name, relation_name, runtime_role_name, maintenance_role_name,
      migration_role_name
    );
    EXECUTE pg_catalog.format(
      $policy$
        CREATE POLICY %2$I_runtime_select ON %1$I.%2$I
        FOR SELECT TO %3$I
        USING (
          current_user = %4$L
          AND household_id = %1$I.pa_local_pilot_current_household_id()
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_households AS household
            WHERE household.id = %2$I.household_id
              AND household.status = 'active' AND household.stop_use_epoch = 0
          )
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_members AS member
            WHERE member.household_id = %2$I.household_id
              AND member.id = %1$I.pa_local_pilot_current_member_id()
              AND member.status = 'active' AND member.revoked_at IS NULL
          )
        )
      $policy$,
      pilot_schema_name, relation_name, runtime_role_name, runtime_role_name
    );
    EXECUTE pg_catalog.format(
      $policy$
        CREATE POLICY %2$I_runtime_insert ON %1$I.%2$I
        FOR INSERT TO %3$I
        WITH CHECK (
          current_user = %4$L
          AND household_id = %1$I.pa_local_pilot_current_household_id()
          AND created_by_member_id = %1$I.pa_local_pilot_current_member_id()
          AND version = 1
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_households AS household
            WHERE household.id = %2$I.household_id
              AND household.status = 'active' AND household.stop_use_epoch = 0
          )
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_members AS member
            WHERE member.household_id = %2$I.household_id
              AND member.id = %2$I.created_by_member_id
              AND member.status = 'active' AND member.revoked_at IS NULL
          )
        )
      $policy$,
      pilot_schema_name, relation_name, runtime_role_name, runtime_role_name
    );
    EXECUTE pg_catalog.format(
      $policy$
        CREATE POLICY %2$I_runtime_update ON %1$I.%2$I
        FOR UPDATE TO %3$I
        USING (
          current_user = %4$L
          AND household_id = %1$I.pa_local_pilot_current_household_id()
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_households AS household
            WHERE household.id = %2$I.household_id
              AND household.status = 'active' AND household.stop_use_epoch = 0
          )
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_members AS member
            WHERE member.household_id = %2$I.household_id
              AND member.id = %1$I.pa_local_pilot_current_member_id()
              AND member.status = 'active' AND member.revoked_at IS NULL
          )
        )
        WITH CHECK (
          current_user = %4$L
          AND household_id = %1$I.pa_local_pilot_current_household_id()
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_households AS household
            WHERE household.id = %2$I.household_id
              AND household.status = 'active' AND household.stop_use_epoch = 0
          )
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_members AS member
            WHERE member.household_id = %2$I.household_id
              AND member.id = %1$I.pa_local_pilot_current_member_id()
              AND member.status = 'active' AND member.revoked_at IS NULL
          )
        )
      $policy$,
      pilot_schema_name, relation_name, runtime_role_name, runtime_role_name
    );
    EXECUTE pg_catalog.format(
      $policy$
        CREATE POLICY %2$I_runtime_delete ON %1$I.%2$I
        FOR DELETE TO %3$I
        USING (
          current_user = %4$L
          AND household_id = %1$I.pa_local_pilot_current_household_id()
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_households AS household
            WHERE household.id = %2$I.household_id
              AND household.status = 'active' AND household.stop_use_epoch = 0
          )
          AND EXISTS (
            SELECT 1 FROM %1$I.local_pilot_members AS member
            WHERE member.household_id = %2$I.household_id
              AND member.id = %1$I.pa_local_pilot_current_member_id()
              AND member.status = 'active' AND member.revoked_at IS NULL
          )
        )
      $policy$,
      pilot_schema_name, relation_name, runtime_role_name, runtime_role_name
    );
    EXECUTE pg_catalog.format(
      'CREATE POLICY %2$I_purge_select ON %1$I.%2$I FOR SELECT TO %3$I USING (current_user = %3$L AND session_user = %4$L)',
      pilot_schema_name, relation_name, migration_role_name, maintenance_role_name
    );
    EXECUTE pg_catalog.format(
      'CREATE POLICY %2$I_purge_delete ON %1$I.%2$I FOR DELETE TO %3$I USING (current_user = %3$L AND session_user = %4$L)',
      pilot_schema_name, relation_name, migration_role_name, maintenance_role_name
    );
    EXECUTE pg_catalog.format(
      'GRANT SELECT, DELETE ON TABLE %1$I.%2$I TO %3$I',
      pilot_schema_name, relation_name, runtime_role_name
    );
  END LOOP;

  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,id,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(version,status,payload_ciphertext,updated_at,archived_at) ON TABLE %1$I.local_pilot_child_toys TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,toy_id,id,version,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(version,payload_ciphertext,updated_at) ON TABLE %1$I.local_pilot_child_toy_ability_links TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,toy_id,id,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(version,status,payload_ciphertext,updated_at,retired_at) ON TABLE %1$I.local_pilot_child_toy_challenges TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,toy_id,id,challenge_id,occurred_on,version,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(challenge_id,occurred_on,version,payload_ciphertext,updated_at) ON TABLE %1$I.local_pilot_child_toy_play_events TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,id,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(version,status,payload_ciphertext,updated_at,archived_at) ON TABLE %1$I.local_pilot_child_books TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,book_id,id,version,status,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(version,status,payload_ciphertext,updated_at,retired_at) ON TABLE %1$I.local_pilot_child_book_goals TO %2$I',
    pilot_schema_name, runtime_role_name
  );
  EXECUTE pg_catalog.format(
    'GRANT INSERT(household_id,book_id,id,goal_id,occurred_on,version,payload_ciphertext,idempotency_key,created_by_member_id), UPDATE(goal_id,occurred_on,version,payload_ciphertext,updated_at) ON TABLE %1$I.local_pilot_child_book_reading_events TO %2$I',
    pilot_schema_name, runtime_role_name
  );
END;
$child_resource_policies$;

ALTER TABLE local_pilot_child_toys ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toys FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_ability_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_ability_links FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_challenges FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_play_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_toy_play_events FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_books ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_books FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_goals FORCE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_reading_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE local_pilot_child_book_reading_events FORCE ROW LEVEL SECURITY;

DO $extend_child_resource_purge$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  function_oid regprocedure;
  function_definition text;
  previous_definition text;
  old_fragment text;
  new_fragment text;
BEGIN
  function_oid := (
    pg_catalog.quote_ident(pilot_schema_name) ||
    '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
  )::regprocedure;
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) TO %I',
    pilot_schema_name, current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition, 'SELECT count(*) = 11', 'SELECT count(*) = 12'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0011_local_pilot_asq3_report_deletion.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0012_local_pilot_child_toys_and_books.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toys AS toy
          WHERE toy.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
          WHERE ability_link.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_challenges AS challenge
          WHERE challenge.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_play_events AS play_event
          WHERE play_event.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_books AS book
          WHERE book.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_goals AS book_goal
          WHERE book_goal.household_id <> p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id <> p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge coordinate source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$DELETE FROM %1$I.local_pilot_asq3_reports AS asq3_report
        WHERE asq3_report.household_id = p_household_id;$$,
    pilot_schema_name
  );
  new_fragment := old_fragment || pg_catalog.format(
    $$
        DELETE FROM %1$I.local_pilot_child_toy_play_events AS play_event
        WHERE play_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
        WHERE ability_link.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toy_challenges AS challenge
        WHERE challenge.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_toys AS toy
        WHERE toy.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_book_reading_events AS reading_event
        WHERE reading_event.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_book_goals AS book_goal
        WHERE book_goal.household_id = p_household_id;
        DELETE FROM %1$I.local_pilot_child_books AS book
        WHERE book.household_id = p_household_id;$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge delete source drift';
  END IF;

  old_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  new_fragment := pg_catalog.format(
    $$OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_asq3_reports AS asq3_report
          WHERE asq3_report.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toys AS toy
          WHERE toy.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_ability_links AS ability_link
          WHERE ability_link.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_challenges AS challenge
          WHERE challenge.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_toy_play_events AS play_event
          WHERE play_event.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_books AS book
          WHERE book.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_goals AS book_goal
          WHERE book_goal.household_id = p_household_id
        ) OR EXISTS (
          SELECT 1 FROM %1$I.local_pilot_child_book_reading_events AS reading_event
          WHERE reading_event.household_id = p_household_id
        ) THEN$$,
    pilot_schema_name
  );
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge completion source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$extend_child_resource_purge$;

COMMIT;
