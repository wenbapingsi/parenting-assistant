BEGIN;

-- Hold the bootstrap foundation stable until every schema change commits. An
-- emptiness check without these locks permits a concurrent legacy write between
-- the check and the destructive locator/relationship conversion below.
LOCK TABLE
  households,
  users,
  household_memberships,
  channel_identities,
  children
IN ACCESS EXCLUSIVE MODE;

-- This is a bootstrap-only migration. Version 0001 did not persist relationship
-- provenance and allowed legacy membership states that 0003 cannot repair without
-- inventing family facts. It also stored one channel locator in plaintext. Refuse
-- every non-empty foundation rather than silently assigning a relationship,
-- normalizing roles/revocation, or relabelling plaintext bytes as ciphertext.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM households LIMIT 1)
    OR EXISTS (SELECT 1 FROM users LIMIT 1)
    OR EXISTS (SELECT 1 FROM household_memberships LIMIT 1)
    OR EXISTS (SELECT 1 FROM channel_identities LIMIT 1)
    OR EXISTS (SELECT 1 FROM children LIMIT 1) THEN
    RAISE EXCEPTION
      '0003 is bootstrap-only and requires empty household governance foundation tables; stage and explicitly re-protect legacy data before migration';
  END IF;
END;
$migration$;

ALTER TABLE household_memberships
  DROP CONSTRAINT household_memberships_status_check,
  ADD COLUMN relationship text NOT NULL,
  ADD CONSTRAINT household_memberships_status_check
    CHECK (status IN ('pending', 'active', 'revoked')),
  ADD CONSTRAINT household_memberships_relationship_check
    CHECK (relationship IN (
      'father',
      'mother',
      'grandparent',
      'relative',
      'nanny',
      'other_caregiver'
    )),
  ADD CONSTRAINT household_memberships_roles_nonempty_check
    CHECK (cardinality(roles) BETWEEN 1 AND 4),
  ADD CONSTRAINT household_memberships_revocation_state_check
    CHECK (
      (status = 'revoked' AND revoked_at IS NOT NULL)
      OR (status <> 'revoked' AND revoked_at IS NULL)
    );

ALTER TABLE children
  DROP CONSTRAINT children_status_check,
  ADD CONSTRAINT children_status_check
    CHECK (status IN ('active', 'inactive', 'archived')),
  ADD CONSTRAINT children_household_id_unique UNIQUE (household_id, id);

-- PostgreSQL derives and truncates this constraint name, so locate the unique
-- constraint by its ordered column set rather than depending on that name.
DO $migration$
DECLARE
  identity_unique_name text;
BEGIN
  SELECT constraint_name
  INTO identity_unique_name
  FROM information_schema.constraint_column_usage
  WHERE table_schema = current_schema()
    AND table_name = 'channel_identities'
    AND constraint_name IN (
      SELECT tc.constraint_name
      FROM information_schema.table_constraints AS tc
      WHERE tc.table_schema = current_schema()
        AND tc.table_name = 'channel_identities'
        AND tc.constraint_type = 'UNIQUE'
    )
  GROUP BY constraint_name
  HAVING array_agg(column_name::text ORDER BY column_name::text) =
    ARRAY['account_id', 'channel', 'external_user_fingerprint']::text[];

  IF identity_unique_name IS NULL THEN
    RAISE EXCEPTION '0003 could not locate the legacy channel identity unique constraint';
  END IF;

  EXECUTE format('ALTER TABLE channel_identities DROP CONSTRAINT %I', identity_unique_name);
END;
$migration$;

ALTER TABLE channel_identities
  DROP COLUMN account_id,
  DROP COLUMN external_user_fingerprint,
  ADD COLUMN account_id_ciphertext bytea NOT NULL,
  ADD COLUMN address_fingerprint text NOT NULL,
  ADD COLUMN version integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT channel_identities_household_id_unique UNIQUE (household_id, id),
  ADD CONSTRAINT channel_identities_governance_member_unique
    UNIQUE (household_id, user_id, id),
  ADD CONSTRAINT channel_identities_address_unique UNIQUE (channel, address_fingerprint),
  ADD CONSTRAINT channel_identities_channel_check
    CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  ADD CONSTRAINT channel_identities_address_fingerprint_check
    CHECK (
      length(address_fingerprint) BETWEEN 16 AND 256
      AND address_fingerprint !~ '[[:cntrl:]]'
    ),
  ADD CONSTRAINT channel_identities_account_ciphertext_check
    CHECK (octet_length(account_id_ciphertext) BETWEEN 1 AND 4096),
  ADD CONSTRAINT channel_identities_external_user_ciphertext_check
    CHECK (octet_length(external_user_id_ciphertext) BETWEEN 1 AND 4096),
  ADD CONSTRAINT channel_identities_version_check CHECK (version > 0),
  ADD CONSTRAINT channel_identities_revocation_state_check
    CHECK (
      (status = 'revoked' AND revoked_at IS NOT NULL)
      OR (status = 'active' AND revoked_at IS NULL)
    );

CREATE TABLE household_initializations (
  scope text PRIMARY KEY
    CHECK (length(scope) BETWEEN 1 AND 128 AND scope = btrim(scope)),
  household_id uuid NOT NULL REFERENCES households(id),
  child_id uuid NOT NULL,
  husband_member_id uuid NOT NULL,
  wife_member_id uuid NOT NULL,
  command_key_hash text NOT NULL CHECK (command_key_hash ~ '^[0-9a-f]{64}$'),
  payload_fingerprint_ciphertext bytea NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT household_initializations_child_fk
    FOREIGN KEY (household_id, child_id)
    REFERENCES children (household_id, id),
  CONSTRAINT household_initializations_husband_fk
    FOREIGN KEY (household_id, husband_member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT household_initializations_wife_fk
    FOREIGN KEY (household_id, wife_member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT household_initializations_payload_ciphertext_check
    CHECK (octet_length(payload_fingerprint_ciphertext) BETWEEN 1 AND 4096),
  CHECK (husband_member_id <> wife_member_id)
);

CREATE TABLE household_invitations (
  id uuid PRIMARY KEY CONSTRAINT household_invitations_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expected_roles text[] NOT NULL,
  relationship text NOT NULL CHECK (relationship IN (
    'father',
    'mother',
    'grandparent',
    'relative',
    'nanny',
    'other_caregiver'
  )),
  status text NOT NULL CHECK (status IN ('active', 'revoked', 'exhausted')),
  expires_at timestamptz NOT NULL,
  max_uses integer NOT NULL CHECK (max_uses BETWEEN 1 AND 5),
  use_count integer NOT NULL CHECK (use_count BETWEEN 0 AND max_uses),
  created_by uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  created_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT household_invitations_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT household_invitations_creator_fk
    FOREIGN KEY (household_id, created_by)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT household_invitations_roles_check
    CHECK (
      cardinality(expected_roles) BETWEEN 1 AND 4
      AND expected_roles <@ ARRAY[
        'system_admin', 'family_steward', 'co_guardian', 'caregiver'
      ]::text[]
    ),
  CONSTRAINT household_invitations_lifetime_check CHECK (expires_at > created_at),
  CONSTRAINT household_invitations_state_check
    CHECK (
      (status = 'active' AND use_count < max_uses AND revoked_at IS NULL)
      OR (status = 'exhausted' AND use_count = max_uses AND revoked_at IS NULL)
      OR (status = 'revoked' AND revoked_at IS NOT NULL)
    )
);

CREATE TABLE invitation_redemptions (
  id uuid PRIMARY KEY CONSTRAINT invitation_redemptions_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  invitation_id uuid NOT NULL,
  household_id uuid NOT NULL REFERENCES households(id),
  member_id uuid NOT NULL,
  identity_fingerprint text NOT NULL
    CHECK (
      length(identity_fingerprint) BETWEEN 16 AND 256
      AND identity_fingerprint !~ '[[:cntrl:]]'
    ),
  redeemed_at timestamptz NOT NULL,
  CONSTRAINT invitation_redemptions_invitation_fk
    FOREIGN KEY (household_id, invitation_id)
    REFERENCES household_invitations (household_id, id),
  CONSTRAINT invitation_redemptions_member_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT invitation_redemptions_identity_unique
    UNIQUE (household_id, invitation_id, identity_fingerprint)
);

CREATE TABLE login_handoffs (
  id uuid PRIMARY KEY CONSTRAINT login_handoffs_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  member_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  membership_version integer NOT NULL CHECK (membership_version > 0),
  status text NOT NULL CHECK (status IN ('active', 'consumed', 'revoked')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT login_handoffs_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT login_handoffs_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT login_handoffs_binding_member_fk
    FOREIGN KEY (household_id, member_id, binding_id)
    REFERENCES channel_identities (household_id, user_id, id),
  CONSTRAINT login_handoffs_lifetime_check CHECK (expires_at > created_at),
  CONSTRAINT login_handoffs_state_check
    CHECK (
      (status = 'active' AND consumed_at IS NULL AND revoked_at IS NULL)
      OR (status = 'consumed' AND consumed_at IS NOT NULL AND revoked_at IS NULL)
      OR (status = 'revoked' AND consumed_at IS NULL AND revoked_at IS NOT NULL)
    )
);

CREATE TABLE management_sessions (
  id uuid PRIMARY KEY CONSTRAINT management_sessions_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  member_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  csrf_token_hash text NOT NULL CHECK (csrf_token_hash ~ '^[0-9a-f]{64}$'),
  membership_version integer NOT NULL CHECK (membership_version > 0),
  status text NOT NULL CHECK (status IN ('active', 'revoked')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT management_sessions_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT management_sessions_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT management_sessions_binding_member_fk
    FOREIGN KEY (household_id, member_id, binding_id)
    REFERENCES channel_identities (household_id, user_id, id),
  CONSTRAINT management_sessions_lifetime_check CHECK (expires_at > created_at),
  CONSTRAINT management_sessions_state_check
    CHECK (
      (status = 'active' AND revoked_at IS NULL)
      OR (status = 'revoked' AND revoked_at IS NOT NULL)
    )
);

-- Membership revocation is the security boundary. The trigger makes dependent
-- credentials unusable in the same PostgreSQL transaction even if a caller does
-- not perform the domain service's defensive follow-up updates.
CREATE FUNCTION pa_revoke_member_access()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status <> 'revoked' AND NEW.status = 'revoked' THEN
    UPDATE channel_identities
    SET status = 'revoked',
        version = version + 1,
        revoked_at = COALESCE(NEW.revoked_at, clock_timestamp())
    WHERE household_id = NEW.household_id
      AND user_id = NEW.user_id
      AND status = 'active';

    UPDATE login_handoffs
    SET status = 'revoked',
        consumed_at = NULL,
        revoked_at = COALESCE(NEW.revoked_at, clock_timestamp())
    WHERE household_id = NEW.household_id
      AND member_id = NEW.user_id
      AND status = 'active';

    UPDATE management_sessions
    SET status = 'revoked',
        revoked_at = COALESCE(NEW.revoked_at, clock_timestamp())
    WHERE household_id = NEW.household_id
      AND member_id = NEW.user_id
      AND status = 'active';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE TRIGGER revoke_member_access
AFTER UPDATE OF status ON household_memberships
FOR EACH ROW
EXECUTE FUNCTION pa_revoke_member_access();

CREATE INDEX household_invitations_household_status_idx
  ON household_invitations (household_id, status, expires_at, id);

CREATE INDEX invitation_redemptions_household_member_idx
  ON invitation_redemptions (household_id, member_id, redeemed_at DESC, id);

CREATE INDEX login_handoffs_household_member_idx
  ON login_handoffs (household_id, member_id, status, created_at DESC, id);

CREATE INDEX management_sessions_household_member_idx
  ON management_sessions (household_id, member_id, status, created_at DESC, id);

COMMIT;
