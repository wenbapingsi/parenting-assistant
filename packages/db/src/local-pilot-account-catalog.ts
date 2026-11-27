// Exact PostgreSQL 17 catalog entries for the account-to-member binding.

export const ACCOUNT_COLUMNS = [
  ['local_pilot_accounts', '1', 'account_id', 'uuid', 'true', 'gen_random_uuid()', '', ''],
  ['local_pilot_accounts', '2', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_accounts', '3', 'member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_accounts', '4', 'status', 'text', 'true', null, '', ''],
  ['local_pilot_accounts', '5', 'auth_version', 'integer', 'true', '1', '', ''],
] as const;

export const ACCOUNT_CONSTRAINTS = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_auth_version_check',
    'c',
    'false',
    'false',
    'true',
    'CHECK (auth_version > 0)',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_household_member_key',
    'u',
    'false',
    'false',
    'true',
    'UNIQUE (household_id, member_id)',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_member_fk',
    'f',
    'false',
    'false',
    'true',
    'FOREIGN KEY (household_id, member_id) REFERENCES local_pilot_members(household_id, id) ON DELETE CASCADE',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_pkey',
    'p',
    'false',
    'false',
    'true',
    'PRIMARY KEY (account_id)',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_status_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (status = ANY (ARRAY['pending'::text, 'active'::text, 'disabled'::text]))",
  ],
] as const;

export const ACCOUNT_INDEXES = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_household_member_key',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_accounts_household_member_key ON <schema>.local_pilot_accounts USING btree (household_id, member_id)',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_pkey',
    'p',
    'true',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_accounts_pkey ON <schema>.local_pilot_accounts USING btree (account_id)',
  ],
] as const;

export const ACCOUNT_POLICIES = [
  [
    'account_purge_delete',
    'local_pilot_accounts',
    'd',
    true,
    '(SESSION_USER = <maintenance>::name)',
    null,
  ],
  [
    'account_purge_read',
    'local_pilot_accounts',
    'r',
    true,
    '(SESSION_USER = <maintenance>::name)',
    null,
  ],
  [
    'account_trigger_disable',
    'local_pilot_accounts',
    'w',
    true,
    "((pg_trigger_depth() > 0) AND (status <> 'disabled'::text))",
    "((pg_trigger_depth() > 0) AND (status = 'disabled'::text))",
  ],
  [
    'account_trigger_insert',
    'local_pilot_accounts',
    'a',
    true,
    null,
    "((pg_trigger_depth() > 0) AND (status = ANY (ARRAY['pending'::text, 'disabled'::text])) AND (auth_version = 1))",
  ],
  ['account_trigger_read', 'local_pilot_accounts', 'r', true, '(pg_trigger_depth() > 0)', null],
  [
    'account_provision_household_lock',
    'local_pilot_households',
    'w',
    true,
    "((pg_trigger_depth() > 0) AND pg_has_role(SESSION_USER, CURRENT_USER, 'USAGE'::text) AND ((id)::text = current_setting('app.local_pilot_account_parent'::text, true)) AND (status = 'active'::text) AND (stop_use_epoch = 0))",
    'false',
  ],
  [
    'account_provision_household_read',
    'local_pilot_households',
    'r',
    true,
    "((pg_trigger_depth() > 0) AND pg_has_role(SESSION_USER, CURRENT_USER, 'USAGE'::text) AND ((id)::text = current_setting('app.local_pilot_account_parent'::text, true)) AND (status = 'active'::text) AND (stop_use_epoch = 0))",
    null,
  ],
] as const;

export const ACCOUNT_TRIGGERS = [
  "CREATE TRIGGER local_pilot_household_accounts_disable AFTER UPDATE OF status ON <schema>.local_pilot_households FOR EACH ROW WHEN (((old.status IS DISTINCT FROM new.status) AND (new.status <> 'active'::text))) EXECUTE FUNCTION pa_local_pilot_sync_member_account()",
  'CREATE TRIGGER local_pilot_member_account_sync AFTER INSERT OR UPDATE OF status ON <schema>.local_pilot_members FOR EACH ROW EXECUTE FUNCTION pa_local_pilot_sync_member_account()',
] as const;

export const CLAIM_CONSTRAINTS = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_claim_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (claim_generation >= 0 AND (claim_digest IS NULL AND claim_expires_at IS NULL OR status = 'pending'::text AND claim_generation > 0 AND claim_digest IS NOT NULL AND octet_length(claim_digest) = 32 AND claim_expires_at IS NOT NULL AND isfinite(claim_expires_at)))",
  ],
] as const;

export const CLAIM_INDEXES = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_claim_digest_idx',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_accounts_claim_digest_idx ON <schema>.local_pilot_accounts USING btree (claim_digest) WHERE (claim_digest IS NOT NULL)',
  ],
] as const;

export const CLAIM_POLICIES = [
  [
    'account_claim_read',
    'local_pilot_accounts',
    'r',
    true,
    "((SESSION_USER = <issuer>::name) AND (status = 'pending'::text) AND ((household_id)::text = current_setting('app.household_id'::text, true)) AND ((member_id)::text = current_setting('app.member_id'::text, true)))",
    null,
  ],
  [
    'account_claim_update',
    'local_pilot_accounts',
    'w',
    true,
    "((SESSION_USER = <issuer>::name) AND (status = 'pending'::text) AND ((household_id)::text = current_setting('app.household_id'::text, true)) AND ((member_id)::text = current_setting('app.member_id'::text, true)))",
    "((SESSION_USER = <issuer>::name) AND (status = 'pending'::text) AND ((household_id)::text = current_setting('app.household_id'::text, true)) AND ((member_id)::text = current_setting('app.member_id'::text, true)))",
  ],
] as const;

export const CLAIM_COLUMNS = [
  ['local_pilot_accounts', '6', 'claim_digest', 'bytea', 'false', null, '', ''],
  [
    'local_pilot_accounts',
    '7',
    'claim_expires_at',
    'timestamp with time zone',
    'false',
    null,
    '',
    '',
  ],
  ['local_pilot_accounts', '8', 'claim_generation', 'bigint', 'true', '0', '', ''],
] as const;

export const CLAIM_TRIGGERS = [
  "CREATE TRIGGER local_pilot_clear_account_claim BEFORE UPDATE OF status ON <schema>.local_pilot_accounts FOR EACH ROW WHEN (((new.status <> 'pending'::text) AND (old.claim_digest IS NOT NULL))) EXECUTE FUNCTION pa_local_pilot_clear_account_claim()",
] as const;

export const WEB_COLUMNS = [
  ['local_pilot_accounts', '9', 'credential_id', 'text', 'false', null, '', ''],
  ['local_pilot_accounts', '10', 'credential_key', 'text', 'false', null, '', ''],
  ['local_pilot_accounts', '11', 'credential_counter', 'bigint', 'false', null, '', ''],
  ['local_pilot_accounts', '12', 'recovery_digest', 'bytea', 'false', null, '', ''],
  ['local_pilot_accounts', '13', 'device_sessions', 'jsonb', 'true', "'{}'::jsonb", '', ''],
] as const;

export const WEB_CONSTRAINTS = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_web_passkey_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (jsonb_typeof(device_sessions) = 'object'::text AND (credential_id IS NULL AND credential_key IS NULL AND credential_counter IS NULL AND recovery_digest IS NULL AND device_sessions = '{}'::jsonb OR status <> 'pending'::text AND credential_id IS NOT NULL AND length(credential_id) <= 1366 AND credential_id ~ '^[A-Za-z0-9_-]+$'::text AND credential_key IS NOT NULL AND credential_key ~ '^[A-Za-z0-9_-]+$'::text AND length(credential_key) <= 8192 AND credential_counter IS NOT NULL AND credential_counter >= 0 AND credential_counter <= '4294967295'::bigint AND recovery_digest IS NOT NULL AND octet_length(recovery_digest) = 32))",
  ],
] as const;

export const WEB_INDEXES = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_credential_idx',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_accounts_credential_idx ON <schema>.local_pilot_accounts USING btree (credential_id) WHERE (credential_id IS NOT NULL)',
  ],
  [
    'local_pilot_accounts',
    'local_pilot_accounts_device_sessions_idx',
    'p',
    'false',
    'false',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE INDEX local_pilot_accounts_device_sessions_idx ON <schema>.local_pilot_accounts USING gin (device_sessions)',
  ],
] as const;

export const WEB_POLICIES = [
  [
    'account_web_read',
    'local_pilot_accounts',
    'r',
    true,
    "(((SESSION_USER = <runtime>::name) AND ((account_id)::text = current_setting('app.web_account'::text, true))) OR ((SESSION_USER = <runtime>::name) AND ((encode(claim_digest, 'hex'::text) = current_setting('app.web_claim'::text, true)) OR (credential_id = current_setting('app.web_credential'::text, true)) OR (device_sessions ? current_setting('app.web_session'::text, true)))))",
    null,
  ],
  [
    'account_web_update',
    'local_pilot_accounts',
    'w',
    true,
    "((SESSION_USER = <runtime>::name) AND ((account_id)::text = current_setting('app.web_account'::text, true)))",
    "((SESSION_USER = <runtime>::name) AND ((account_id)::text = current_setting('app.web_account'::text, true)))",
  ],
] as const;

export const RECOVERY_COLUMNS = [
  [
    'local_pilot_accounts',
    '14',
    'passkey_recovered_at',
    'timestamp with time zone',
    'false',
    null,
    '',
    '',
  ],
] as const;

export const RECOVERY_INDEXES = [
  [
    'local_pilot_accounts',
    'local_pilot_accounts_recovery_digest_idx',
    'p',
    'false',
    'true',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE UNIQUE INDEX local_pilot_accounts_recovery_digest_idx ON <schema>.local_pilot_accounts USING btree (recovery_digest) WHERE (recovery_digest IS NOT NULL)',
  ],
] as const;

export const RECOVERY_POLICIES = [
  [
    'account_recovery_read',
    'local_pilot_accounts',
    'r',
    true,
    "((SESSION_USER = <runtime>::name) AND (encode(recovery_digest, 'hex'::text) = current_setting('app.web_recovery'::text, true)))",
    null,
  ],
] as const;
