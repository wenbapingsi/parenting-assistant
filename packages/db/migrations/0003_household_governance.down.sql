BEGIN;

-- Use the same foundation-first order as the upgrade, then lock the governance
-- tables in dependency order. ACCESS EXCLUSIVE prevents a writer from crossing
-- the empty check and losing protected state to the following DROP operations.
LOCK TABLE
  households,
  users,
  household_memberships,
  channel_identities,
  children,
  household_initializations,
  household_invitations,
  invitation_redemptions,
  login_handoffs,
  management_sessions
IN ACCESS EXCLUSIVE MODE;

-- Rolling this migration back would discard protected governance state and
-- relationship provenance. Permit only an empty/bootstrap rollback.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM households LIMIT 1)
    OR EXISTS (SELECT 1 FROM users LIMIT 1)
    OR EXISTS (SELECT 1 FROM household_memberships LIMIT 1)
    OR EXISTS (SELECT 1 FROM channel_identities LIMIT 1)
    OR EXISTS (SELECT 1 FROM children LIMIT 1)
    OR EXISTS (SELECT 1 FROM household_initializations LIMIT 1)
    OR EXISTS (SELECT 1 FROM household_invitations LIMIT 1)
    OR EXISTS (SELECT 1 FROM invitation_redemptions LIMIT 1)
    OR EXISTS (SELECT 1 FROM login_handoffs LIMIT 1)
    OR EXISTS (SELECT 1 FROM management_sessions LIMIT 1) THEN
    RAISE EXCEPTION
      '0003 rollback is bootstrap-only; protected governance data must be explicitly staged before downgrade';
  END IF;
END;
$migration$;

DROP INDEX IF EXISTS management_sessions_household_member_idx;
DROP INDEX IF EXISTS login_handoffs_household_member_idx;
DROP INDEX IF EXISTS invitation_redemptions_household_member_idx;
DROP INDEX IF EXISTS household_invitations_household_status_idx;

DROP TRIGGER IF EXISTS revoke_member_access ON household_memberships;
DROP FUNCTION IF EXISTS pa_revoke_member_access();

DROP TABLE IF EXISTS management_sessions;
DROP TABLE IF EXISTS login_handoffs;
DROP TABLE IF EXISTS invitation_redemptions;
DROP TABLE IF EXISTS household_invitations;
DROP TABLE IF EXISTS household_initializations;

ALTER TABLE channel_identities
  DROP CONSTRAINT channel_identities_revocation_state_check,
  DROP CONSTRAINT channel_identities_version_check,
  DROP CONSTRAINT channel_identities_external_user_ciphertext_check,
  DROP CONSTRAINT channel_identities_account_ciphertext_check,
  DROP CONSTRAINT channel_identities_address_fingerprint_check,
  DROP CONSTRAINT channel_identities_channel_check,
  DROP CONSTRAINT channel_identities_address_unique,
  DROP CONSTRAINT channel_identities_governance_member_unique,
  DROP CONSTRAINT channel_identities_household_id_unique,
  DROP COLUMN version,
  DROP COLUMN address_fingerprint,
  DROP COLUMN account_id_ciphertext,
  ADD COLUMN account_id text NOT NULL,
  ADD COLUMN external_user_fingerprint text NOT NULL,
  ADD CONSTRAINT channel_identities_channel_account_external_user_unique
    UNIQUE (channel, account_id, external_user_fingerprint);

ALTER TABLE children
  DROP CONSTRAINT children_household_id_unique,
  DROP CONSTRAINT children_status_check,
  ADD CONSTRAINT children_status_check CHECK (status IN ('active', 'archived'));

ALTER TABLE household_memberships
  DROP CONSTRAINT household_memberships_revocation_state_check,
  DROP CONSTRAINT household_memberships_roles_nonempty_check,
  DROP CONSTRAINT household_memberships_relationship_check,
  DROP CONSTRAINT household_memberships_status_check,
  DROP COLUMN relationship,
  ADD CONSTRAINT household_memberships_status_check CHECK (status IN ('active', 'revoked'));

COMMIT;
