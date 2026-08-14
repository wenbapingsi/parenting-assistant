BEGIN;

LOCK TABLE
  inbound_events,
  outbound_messages,
  delivery_attempts,
  onboarding_outbound_messages
IN ACCESS EXCLUSIVE MODE;

-- Downgrading would discard adapter provenance, fencing tokens, target
-- protection coordinates, and uncertain-send evidence.  Only an empty delivery
-- boundary can be represented by the legacy schema without data loss.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM inbound_events LIMIT 1)
    OR EXISTS (SELECT 1 FROM outbound_messages LIMIT 1)
    OR EXISTS (SELECT 1 FROM delivery_attempts LIMIT 1)
    OR EXISTS (SELECT 1 FROM onboarding_outbound_messages LIMIT 1) THEN
    RAISE EXCEPTION
      '0007 rollback requires empty inbound/outbound delivery tables; durable delivery evidence cannot be downgraded safely';
  END IF;
END;
$migration$;

DROP INDEX IF EXISTS onboarding_outbound_operator_idx;
DROP INDEX IF EXISTS onboarding_outbound_expired_lease_idx;
DROP INDEX IF EXISTS onboarding_outbound_ready_v2_idx;

ALTER TABLE onboarding_outbound_messages
  DROP CONSTRAINT onboarding_outbound_time_order_check,
  DROP CONSTRAINT onboarding_outbound_failure_metadata_check,
  DROP CONSTRAINT onboarding_outbound_error_summary_check,
  DROP CONSTRAINT onboarding_outbound_error_code_check,
  DROP CONSTRAINT onboarding_outbound_delivery_confirmation_check,
  DROP CONSTRAINT onboarding_outbound_channel_message_check,
  DROP CONSTRAINT onboarding_outbound_terminal_state_v2_check,
  DROP CONSTRAINT onboarding_outbound_sending_state_check,
  DROP CONSTRAINT onboarding_outbound_lease_token_check,
  DROP CONSTRAINT onboarding_outbound_lease_owner_check,
  DROP CONSTRAINT onboarding_outbound_lease_state_v2_check,
  DROP CONSTRAINT onboarding_outbound_attempt_budget_v2_check,
  DROP CONSTRAINT onboarding_outbound_adapter_version_check,
  DROP CONSTRAINT onboarding_outbound_adapter_id_check,
  DROP CONSTRAINT onboarding_outbound_status_check,
  DROP COLUMN uncertain_at,
  DROP COLUMN blocked_at,
  DROP COLUMN updated_at,
  DROP COLUMN last_failed_at,
  DROP COLUMN last_error_summary,
  DROP COLUMN last_error_code,
  DROP COLUMN delivery_confirmed,
  DROP COLUMN channel_message_id,
  DROP COLUMN sending_started_at,
  DROP COLUMN lease_token,
  DROP COLUMN lease_owner,
  DROP COLUMN max_attempts,
  DROP COLUMN adapter_version,
  DROP COLUMN adapter_id;

ALTER TABLE onboarding_outbound_messages
  RENAME COLUMN lease_expires_at TO leased_until;

ALTER TABLE onboarding_outbound_messages
  ADD CONSTRAINT onboarding_outbound_messages_status_check
    CHECK (status IN ('pending', 'delivering', 'delivered', 'blocked', 'failed_permanent')),
  ADD CONSTRAINT onboarding_outbound_attempt_count_check
    CHECK (attempt_count BETWEEN 0 AND 5),
  ADD CONSTRAINT onboarding_outbound_lease_state_check
    CHECK (
      (status = 'delivering' AND leased_until IS NOT NULL)
      OR (status <> 'delivering' AND leased_until IS NULL)
    ),
  ADD CONSTRAINT onboarding_outbound_delivery_state_check
    CHECK (
      (status = 'delivered' AND delivered_at IS NOT NULL)
      OR (status <> 'delivered' AND delivered_at IS NULL)
    );

CREATE INDEX onboarding_outbound_ready_idx
  ON onboarding_outbound_messages (channel, available_at, created_at, id)
  WHERE status = 'pending';

DROP INDEX IF EXISTS outbound_delivery_operator_idx;
DROP INDEX IF EXISTS outbound_delivery_expired_lease_idx;
DROP INDEX IF EXISTS outbound_delivery_ready_idx;

DROP TABLE delivery_attempts;
DROP TABLE outbound_messages;

CREATE TABLE outbound_messages (
  id uuid PRIMARY KEY CONSTRAINT outbound_messages_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  member_id uuid NOT NULL REFERENCES users(id),
  channel text NOT NULL,
  idempotency_key text NOT NULL,
  payload_ciphertext bytea NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'leased', 'delivered', 'retry_wait', 'failed_permanent', 'blocked')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  available_at timestamptz NOT NULL DEFAULT now(),
  leased_until timestamptz,
  channel_message_id text,
  failure_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  CONSTRAINT outbound_messages_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT outbound_member_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  UNIQUE (channel, idempotency_key)
);

CREATE TABLE delivery_attempts (
  id uuid PRIMARY KEY CONSTRAINT delivery_attempts_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  outbound_message_id uuid NOT NULL REFERENCES outbound_messages(id),
  attempt_number integer NOT NULL CHECK (attempt_number > 0),
  result text NOT NULL CHECK (result IN ('delivered', 'retryable_failure', 'permanent_failure')),
  provider_code text,
  duration_ms integer CHECK (duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT delivery_outbound_household_fk
    FOREIGN KEY (household_id, outbound_message_id)
    REFERENCES outbound_messages (household_id, id),
  UNIQUE (outbound_message_id, attempt_number)
);

CREATE INDEX outbound_ready_idx
  ON outbound_messages (status, available_at)
  WHERE status IN ('pending', 'retry_wait');

ALTER TABLE inbound_events
  DROP CONSTRAINT inbound_events_route_source_unique,
  DROP CONSTRAINT inbound_events_adapter_version_check,
  DROP CONSTRAINT inbound_events_adapter_id_check,
  DROP COLUMN adapter_version,
  DROP COLUMN adapter_id;

COMMIT;
