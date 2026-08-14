BEGIN;

-- Version 0001 stored an opaque outbound payload without authoritative source,
-- binding, route, or encryption coordinates.  There is no safe way to infer
-- those values during an online rewrite.  Hold every affected table stable and
-- refuse non-empty message state rather than relabelling legacy ciphertext or
-- inventing an adapter route.
LOCK TABLE
  inbound_events,
  outbound_messages,
  delivery_attempts,
  onboarding_outbound_messages
IN ACCESS EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM inbound_events LIMIT 1)
    OR EXISTS (SELECT 1 FROM outbound_messages LIMIT 1)
    OR EXISTS (SELECT 1 FROM delivery_attempts LIMIT 1)
    OR EXISTS (SELECT 1 FROM onboarding_outbound_messages LIMIT 1) THEN
    RAISE EXCEPTION
      '0007 requires empty inbound/outbound delivery tables; explicitly stage and re-protect legacy message routes before migration';
  END IF;
END;
$migration$;

ALTER TABLE inbound_events
  ADD COLUMN adapter_id text NOT NULL,
  ADD COLUMN adapter_version text NOT NULL,
  ADD CONSTRAINT inbound_events_adapter_id_check
    CHECK (adapter_id ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  ADD CONSTRAINT inbound_events_adapter_version_check
    CHECK (
      length(adapter_version) BETWEEN 1 AND 32
      AND adapter_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
    ),
  ADD CONSTRAINT inbound_events_route_source_unique
    UNIQUE (household_id, id, message_id, channel, adapter_id, adapter_version);

COMMENT ON COLUMN inbound_events.adapter_id IS
  'Verified adapter route captured from the normalized inbound event.';
COMMENT ON COLUMN inbound_events.adapter_version IS
  'Version of the normalized adapter event contract used for deterministic reply routing.';

DROP TABLE delivery_attempts;
DROP TABLE outbound_messages;

CREATE TABLE outbound_messages (
  id uuid PRIMARY KEY
    CONSTRAINT outbound_messages_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  member_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  source_inbound_event_id uuid NOT NULL,
  source_inbound_message_id uuid NOT NULL,
  response_message_id uuid NOT NULL,
  initial_delivery_outbox_event_id uuid NOT NULL,
  expected_delivery_outbox_event_id uuid NOT NULL,
  channel text NOT NULL,
  adapter_id text NOT NULL,
  adapter_version text NOT NULL,
  membership_version integer NOT NULL CHECK (membership_version > 0),
  binding_version integer NOT NULL CHECK (binding_version > 0),
  purpose text NOT NULL,
  kind text NOT NULL CHECK (kind = 'text'),
  business_fingerprint text NOT NULL,
  content_fingerprint text NOT NULL,
  target_account_id_ciphertext bytea NOT NULL,
  target_external_user_id_ciphertext bytea NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN (
      'pending',
      'leased',
      'sending',
      'retry_wait',
      'delivered',
      'failed_permanent',
      'blocked',
      'send_uncertain'
    )),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  available_at timestamptz NOT NULL,
  lease_outbox_event_id uuid,
  lease_consumer_name text,
  lease_owner text,
  lease_token text,
  lease_expires_at timestamptz,
  sending_started_at timestamptz,
  channel_message_id text,
  delivery_confirmed boolean,
  last_error_code text,
  last_error_summary text,
  last_failed_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  delivered_at timestamptz,
  blocked_at timestamptz,
  uncertain_at timestamptz,
  CONSTRAINT outbound_messages_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT outbound_messages_business_unique
    UNIQUE (household_id, business_fingerprint),
  CONSTRAINT outbound_messages_response_unique
    UNIQUE (household_id, response_message_id),
  CONSTRAINT outbound_messages_initial_outbox_unique
    UNIQUE (household_id, initial_delivery_outbox_event_id),
  CONSTRAINT outbound_messages_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT outbound_messages_binding_member_fk
    FOREIGN KEY (household_id, binding_id, member_id)
    REFERENCES channel_identities (household_id, id, user_id),
  CONSTRAINT outbound_messages_source_event_route_fk
    FOREIGN KEY (
      household_id,
      source_inbound_event_id,
      source_inbound_message_id,
      channel,
      adapter_id,
      adapter_version
    )
    REFERENCES inbound_events (
      household_id,
      id,
      message_id,
      channel,
      adapter_id,
      adapter_version
    ),
  CONSTRAINT outbound_messages_source_message_fk
    FOREIGN KEY (household_id, source_inbound_message_id, member_id, binding_id)
    REFERENCES messages (household_id, id, member_id, channel_identity_id),
  CONSTRAINT outbound_messages_response_message_fk
    FOREIGN KEY (household_id, response_message_id, member_id, binding_id)
    REFERENCES messages (household_id, id, member_id, channel_identity_id),
  CONSTRAINT outbound_messages_initial_outbox_fk
    FOREIGN KEY (household_id, initial_delivery_outbox_event_id)
    REFERENCES outbox_events (household_id, id),
  CONSTRAINT outbound_messages_expected_outbox_fk
    FOREIGN KEY (household_id, expected_delivery_outbox_event_id)
    REFERENCES outbox_events (household_id, id),
  CONSTRAINT outbound_messages_lease_outbox_fk
    FOREIGN KEY (household_id, lease_outbox_event_id)
    REFERENCES outbox_events (household_id, id),
  CONSTRAINT outbound_messages_channel_check
    CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  CONSTRAINT outbound_messages_adapter_id_check
    CHECK (adapter_id ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  CONSTRAINT outbound_messages_adapter_version_check
    CHECK (
      length(adapter_version) BETWEEN 1 AND 32
      AND adapter_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
    ),
  CONSTRAINT outbound_messages_purpose_check
    CHECK (purpose ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  CONSTRAINT outbound_messages_business_fingerprint_check
    CHECK (
      length(business_fingerprint) BETWEEN 16 AND 256
      AND business_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT outbound_messages_content_fingerprint_check
    CHECK (
      length(content_fingerprint) BETWEEN 16 AND 256
      AND content_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT outbound_messages_account_ciphertext_check
    CHECK (octet_length(target_account_id_ciphertext) BETWEEN 1 AND 4096),
  CONSTRAINT outbound_messages_target_ciphertext_check
    CHECK (octet_length(target_external_user_id_ciphertext) BETWEEN 1 AND 4096),
  CONSTRAINT outbound_messages_attempt_budget_check
    CHECK (
      max_attempts BETWEEN 1 AND 25
      AND attempt_count BETWEEN 0 AND max_attempts
    ),
  CONSTRAINT outbound_messages_status_attempt_check
    CHECK (
      (status = 'pending' AND attempt_count = 0)
      OR (status = 'retry_wait' AND attempt_count BETWEEN 1 AND max_attempts - 1)
      OR (
        status IN (
          'leased',
          'sending',
          'delivered',
          'failed_permanent',
          'blocked',
          'send_uncertain'
        )
        AND attempt_count BETWEEN 1 AND max_attempts
      )
    ),
  CONSTRAINT outbound_messages_lease_state_check
    CHECK (
      (
        status IN ('leased', 'sending')
        AND lease_outbox_event_id IS NOT NULL
        AND lease_consumer_name IS NOT NULL
        AND lease_owner IS NOT NULL
        AND lease_token IS NOT NULL
        AND lease_expires_at IS NOT NULL
      )
      OR
      (
        status NOT IN ('leased', 'sending')
        AND lease_outbox_event_id IS NULL
        AND lease_consumer_name IS NULL
        AND lease_owner IS NULL
        AND lease_token IS NULL
        AND lease_expires_at IS NULL
      )
    ),
  CONSTRAINT outbound_messages_lease_owner_check
    CHECK (
      lease_owner IS NULL
      OR (
        length(lease_owner) BETWEEN 1 AND 128
        AND lease_owner !~ '[[:cntrl:]]'
      )
    ),
  CONSTRAINT outbound_messages_lease_consumer_check
    CHECK (
      lease_consumer_name IS NULL
      OR lease_consumer_name ~ '^[a-z][a-z0-9_.-]{0,127}$'
    ),
  CONSTRAINT outbound_messages_lease_token_check
    CHECK (lease_token IS NULL OR lease_token ~ '^[0-9a-f]{64}$'),
  CONSTRAINT outbound_messages_sending_state_check
    CHECK (
      (status IN ('sending', 'delivered', 'send_uncertain') AND sending_started_at IS NOT NULL)
      OR (status NOT IN ('sending', 'delivered', 'send_uncertain'))
    ),
  CONSTRAINT outbound_messages_terminal_timestamp_check
    CHECK (
      ((status = 'delivered') = (delivered_at IS NOT NULL))
      AND ((status = 'blocked') = (blocked_at IS NOT NULL))
      AND ((status = 'send_uncertain') = (uncertain_at IS NOT NULL))
    ),
  CONSTRAINT outbound_messages_channel_message_check
    CHECK (
      (channel_message_id IS NULL OR (
        length(channel_message_id) BETWEEN 1 AND 512
        AND channel_message_id !~ '[[:cntrl:]]'
      ))
      AND (channel_message_id IS NULL OR status = 'delivered')
    ),
  CONSTRAINT outbound_messages_delivery_confirmation_check
    CHECK (
      (status = 'delivered' AND delivery_confirmed IS NOT NULL)
      OR (status <> 'delivered' AND delivery_confirmed IS NULL)
    ),
  CONSTRAINT outbound_messages_error_code_check
    CHECK (
      last_error_code IS NULL
      OR (
        length(last_error_code) BETWEEN 1 AND 64
        AND last_error_code ~ '^[A-Z][A-Z0-9_]*$'
      )
    ),
  CONSTRAINT outbound_messages_error_summary_check
    CHECK (
      last_error_summary IS NULL
      OR (
        length(last_error_summary) BETWEEN 1 AND 240
        AND last_error_summary !~ '[[:cntrl:]]'
      )
    ),
  CONSTRAINT outbound_messages_failure_metadata_check
    CHECK (
      (
        status IN ('retry_wait', 'failed_permanent', 'blocked', 'send_uncertain')
        AND last_error_code IS NOT NULL
        AND last_error_summary IS NOT NULL
        AND last_failed_at IS NOT NULL
      )
      OR
      (
        status NOT IN ('retry_wait', 'failed_permanent', 'blocked', 'send_uncertain')
        AND last_error_code IS NULL
        AND last_error_summary IS NULL
        AND last_failed_at IS NULL
      )
    ),
  CONSTRAINT outbound_messages_time_order_check
    CHECK (
      created_at <= updated_at
      AND (sending_started_at IS NULL OR created_at <= sending_started_at)
      AND (delivered_at IS NULL OR sending_started_at <= delivered_at)
      AND (blocked_at IS NULL OR created_at <= blocked_at)
      AND (uncertain_at IS NULL OR sending_started_at <= uncertain_at)
      AND (last_failed_at IS NULL OR created_at <= last_failed_at)
    )
);

COMMENT ON TABLE outbound_messages IS
  'Durable delivery ledger. Reply text lives only in the referenced encrypted messages row.';
COMMENT ON COLUMN outbound_messages.business_fingerprint IS
  'Keyed fingerprint of household, source inbound event, binding, purpose, and message kind.';
COMMENT ON COLUMN outbound_messages.content_fingerprint IS
  'Keyed fingerprint of the deterministic reply content; never an ordinary plaintext digest.';

CREATE TABLE delivery_attempts (
  id uuid PRIMARY KEY
    CONSTRAINT delivery_attempts_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL,
  outbound_message_id uuid NOT NULL,
  trigger_outbox_event_id uuid NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number BETWEEN 1 AND 25),
  lease_owner text NOT NULL
    CHECK (length(lease_owner) BETWEEN 1 AND 128 AND lease_owner !~ '[[:cntrl:]]'),
  lease_token text NOT NULL CHECK (lease_token ~ '^[0-9a-f]{64}$'),
  result text NOT NULL
    CHECK (result IN (
      'delivered',
      'retryable_failure',
      'permanent_failure',
      'uncertain',
      'blocked'
    )),
  provider_code text,
  error_code text,
  error_summary text,
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  started_at timestamptz,
  completed_at timestamptz NOT NULL,
  CONSTRAINT delivery_attempts_outbound_fk
    FOREIGN KEY (household_id, outbound_message_id)
    REFERENCES outbound_messages (household_id, id),
  CONSTRAINT delivery_attempts_trigger_outbox_fk
    FOREIGN KEY (household_id, trigger_outbox_event_id)
    REFERENCES outbox_events (household_id, id),
  CONSTRAINT delivery_attempts_number_unique
    UNIQUE (household_id, outbound_message_id, attempt_number),
  CONSTRAINT delivery_attempts_token_unique
    UNIQUE (household_id, outbound_message_id, lease_token),
  CONSTRAINT delivery_attempts_attempt_token_unique
    UNIQUE (household_id, outbound_message_id, attempt_number, lease_token),
  CONSTRAINT delivery_attempts_provider_code_check
    CHECK (
      provider_code IS NULL
      OR (
        length(provider_code) BETWEEN 1 AND 128
        AND provider_code !~ '[[:cntrl:]]'
      )
    ),
  CONSTRAINT delivery_attempts_error_code_check
    CHECK (
      error_code IS NULL
      OR (
        length(error_code) BETWEEN 1 AND 64
        AND error_code ~ '^[A-Z][A-Z0-9_]*$'
      )
    ),
  CONSTRAINT delivery_attempts_error_summary_check
    CHECK (
      error_summary IS NULL
      OR (
        length(error_summary) BETWEEN 1 AND 240
        AND error_summary !~ '[[:cntrl:]]'
      )
    ),
  CONSTRAINT delivery_attempts_result_metadata_check
    CHECK (
      (result = 'delivered' AND error_code IS NULL AND error_summary IS NULL)
      OR (
        result <> 'delivered'
        AND error_code IS NOT NULL
        AND error_summary IS NOT NULL
      )
    ),
  CONSTRAINT delivery_attempts_time_check
    CHECK (started_at IS NULL OR started_at <= completed_at)
);

CREATE INDEX outbound_delivery_ready_idx
  ON outbound_messages (household_id, adapter_id, available_at, created_at, id)
  WHERE status IN ('pending', 'retry_wait');

CREATE INDEX outbound_delivery_expired_lease_idx
  ON outbound_messages (household_id, lease_expires_at, id)
  WHERE status IN ('leased', 'sending');

CREATE INDEX outbound_delivery_operator_idx
  ON outbound_messages (household_id, status, updated_at DESC, id)
  WHERE status IN ('failed_permanent', 'blocked', 'send_uncertain');

ALTER TABLE onboarding_outbound_messages
  DROP CONSTRAINT onboarding_outbound_messages_status_check,
  DROP CONSTRAINT onboarding_outbound_attempt_count_check,
  DROP CONSTRAINT onboarding_outbound_lease_state_check,
  DROP CONSTRAINT onboarding_outbound_delivery_state_check;

ALTER TABLE onboarding_outbound_messages
  RENAME COLUMN leased_until TO lease_expires_at;

ALTER TABLE onboarding_outbound_messages
  ADD COLUMN adapter_id text NOT NULL,
  ADD COLUMN adapter_version text NOT NULL,
  ADD COLUMN max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN lease_owner text,
  ADD COLUMN lease_token text,
  ADD COLUMN sending_started_at timestamptz,
  ADD COLUMN channel_message_id text,
  ADD COLUMN delivery_confirmed boolean,
  ADD COLUMN last_error_code text,
  ADD COLUMN last_error_summary text,
  ADD COLUMN last_failed_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL,
  ADD COLUMN blocked_at timestamptz,
  ADD COLUMN uncertain_at timestamptz,
  ADD CONSTRAINT onboarding_outbound_status_check
    CHECK (status IN (
      'pending',
      'leased',
      'sending',
      'retry_wait',
      'delivered',
      'failed_permanent',
      'blocked',
      'send_uncertain'
    )),
  ADD CONSTRAINT onboarding_outbound_adapter_id_check
    CHECK (adapter_id ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  ADD CONSTRAINT onboarding_outbound_adapter_version_check
    CHECK (
      length(adapter_version) BETWEEN 1 AND 32
      AND adapter_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
    ),
  ADD CONSTRAINT onboarding_outbound_attempt_budget_v2_check
    CHECK (
      max_attempts BETWEEN 1 AND 25
      AND attempt_count BETWEEN 0 AND max_attempts
      AND (
        (status = 'pending' AND attempt_count = 0)
        OR (status = 'retry_wait' AND attempt_count BETWEEN 1 AND max_attempts - 1)
        OR (
          status IN (
            'leased', 'sending', 'delivered', 'failed_permanent', 'blocked', 'send_uncertain'
          )
          AND attempt_count BETWEEN 1 AND max_attempts
        )
      )
    ),
  ADD CONSTRAINT onboarding_outbound_lease_state_v2_check
    CHECK (
      (
        status IN ('leased', 'sending')
        AND lease_owner IS NOT NULL
        AND lease_token IS NOT NULL
        AND lease_expires_at IS NOT NULL
      )
      OR
      (
        status NOT IN ('leased', 'sending')
        AND lease_owner IS NULL
        AND lease_token IS NULL
        AND lease_expires_at IS NULL
      )
    ),
  ADD CONSTRAINT onboarding_outbound_lease_owner_check
    CHECK (
      lease_owner IS NULL
      OR (length(lease_owner) BETWEEN 1 AND 128 AND lease_owner !~ '[[:cntrl:]]')
    ),
  ADD CONSTRAINT onboarding_outbound_lease_token_check
    CHECK (lease_token IS NULL OR lease_token ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT onboarding_outbound_sending_state_check
    CHECK (
      (status IN ('sending', 'delivered', 'send_uncertain') AND sending_started_at IS NOT NULL)
      OR (status NOT IN ('sending', 'delivered', 'send_uncertain'))
    ),
  ADD CONSTRAINT onboarding_outbound_terminal_state_v2_check
    CHECK (
      ((status = 'delivered') = (delivered_at IS NOT NULL))
      AND ((status = 'blocked') = (blocked_at IS NOT NULL))
      AND ((status = 'send_uncertain') = (uncertain_at IS NOT NULL))
    ),
  ADD CONSTRAINT onboarding_outbound_channel_message_check
    CHECK (
      (channel_message_id IS NULL OR (
        length(channel_message_id) BETWEEN 1 AND 512
        AND channel_message_id !~ '[[:cntrl:]]'
      ))
      AND (channel_message_id IS NULL OR status = 'delivered')
    ),
  ADD CONSTRAINT onboarding_outbound_delivery_confirmation_check
    CHECK (
      (status = 'delivered' AND delivery_confirmed IS NOT NULL)
      OR (status <> 'delivered' AND delivery_confirmed IS NULL)
    ),
  ADD CONSTRAINT onboarding_outbound_error_code_check
    CHECK (
      last_error_code IS NULL
      OR (
        length(last_error_code) BETWEEN 1 AND 64
        AND last_error_code ~ '^[A-Z][A-Z0-9_]*$'
      )
    ),
  ADD CONSTRAINT onboarding_outbound_error_summary_check
    CHECK (
      last_error_summary IS NULL
      OR (
        length(last_error_summary) BETWEEN 1 AND 240
        AND last_error_summary !~ '[[:cntrl:]]'
      )
    ),
  ADD CONSTRAINT onboarding_outbound_failure_metadata_check
    CHECK (
      (
        status IN ('retry_wait', 'failed_permanent', 'blocked', 'send_uncertain')
        AND last_error_code IS NOT NULL
        AND last_error_summary IS NOT NULL
        AND last_failed_at IS NOT NULL
      )
      OR
      (
        status NOT IN ('retry_wait', 'failed_permanent', 'blocked', 'send_uncertain')
        AND last_error_code IS NULL
        AND last_error_summary IS NULL
        AND last_failed_at IS NULL
      )
    ),
  ADD CONSTRAINT onboarding_outbound_time_order_check
    CHECK (
      created_at <= updated_at
      AND (sending_started_at IS NULL OR created_at <= sending_started_at)
      AND (delivered_at IS NULL OR sending_started_at <= delivered_at)
      AND (blocked_at IS NULL OR created_at <= blocked_at)
      AND (uncertain_at IS NULL OR sending_started_at <= uncertain_at)
      AND (last_failed_at IS NULL OR created_at <= last_failed_at)
    );

DROP INDEX onboarding_outbound_ready_idx;

CREATE INDEX onboarding_outbound_ready_v2_idx
  ON onboarding_outbound_messages
    (adapter_id, adapter_version, available_at, created_at, id)
  WHERE status IN ('pending', 'retry_wait');

CREATE INDEX onboarding_outbound_expired_lease_idx
  ON onboarding_outbound_messages (adapter_id, lease_expires_at, id)
  WHERE status IN ('leased', 'sending');

CREATE INDEX onboarding_outbound_operator_idx
  ON onboarding_outbound_messages (status, updated_at DESC, id)
  WHERE status IN ('failed_permanent', 'blocked', 'send_uncertain');

REVOKE ALL ON TABLE outbound_messages FROM PUBLIC;
REVOKE ALL ON TABLE delivery_attempts FROM PUBLIC;

COMMIT;
