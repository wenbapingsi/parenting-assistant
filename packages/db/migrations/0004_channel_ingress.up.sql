BEGIN;

-- A message must belong to the same member as its conversation. The original
-- foundation constrained only the household and therefore allowed a caller to
-- pair one member's conversation with another member's message. NOT VALID keeps
-- an upgrade deployable when historical rows need a separate integrity audit;
-- PostgreSQL still enforces the constraint for every new or changed row.
ALTER TABLE conversations
  ADD CONSTRAINT conversations_household_id_member_unique
    UNIQUE (household_id, id, member_id);

ALTER TABLE channel_identities
  ADD CONSTRAINT channel_identities_household_id_member_unique
    UNIQUE (household_id, id, user_id);

ALTER TABLE inbound_events
  ADD CONSTRAINT inbound_events_household_id_unique UNIQUE (household_id, id);

ALTER TABLE messages
  ADD COLUMN channel_identity_id uuid,
  ADD CONSTRAINT messages_household_id_member_identity_unique
    UNIQUE (household_id, id, member_id, channel_identity_id),
  ADD CONSTRAINT message_conversation_member_fk
    FOREIGN KEY (household_id, conversation_id, member_id)
    REFERENCES conversations (household_id, id, member_id)
    NOT VALID,
  ADD CONSTRAINT message_channel_identity_member_fk
    FOREIGN KEY (household_id, channel_identity_id, member_id)
    REFERENCES channel_identities (household_id, id, user_id)
    NOT VALID;

COMMENT ON COLUMN inbound_events.account_id IS
  'Persistent ingress writes a keyed account fingerprint; the column name remains for upgrade compatibility.';

COMMENT ON COLUMN inbound_events.external_event_id IS
  'Persistent ingress writes a keyed external-event fingerprint; plaintext channel event IDs are not retained.';

COMMENT ON COLUMN inbound_events.payload_hash IS
  'Keyed fingerprint of the canonical authenticated callback payload.';

CREATE INDEX messages_household_channel_identity_idx
  ON messages (household_id, channel_identity_id, created_at DESC)
  WHERE channel_identity_id IS NOT NULL;

-- An unbound callback never enters household-owned tables. It can request only
-- this immutable, versioned onboarding template. There is deliberately no body,
-- arbitrary JSON payload, household ID, or member ID on this table.
CREATE TABLE onboarding_outbound_messages (
  id uuid PRIMARY KEY
    CONSTRAINT onboarding_outbound_messages_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  channel text NOT NULL
    CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  address_fingerprint text NOT NULL,
  account_id_ciphertext bytea NOT NULL,
  target_external_user_id_ciphertext bytea NOT NULL,
  template_key text NOT NULL DEFAULT 'identity-binding-onboarding',
  template_version integer NOT NULL DEFAULT 1,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'delivering', 'delivered', 'blocked', 'failed_permanent')),
  version integer NOT NULL DEFAULT 1,
  attempt_count integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL,
  leased_until timestamptz,
  created_at timestamptz NOT NULL,
  delivered_at timestamptz,
  CONSTRAINT onboarding_outbound_address_fingerprint_check
    CHECK (
      length(address_fingerprint) BETWEEN 16 AND 256
      AND address_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT onboarding_outbound_account_ciphertext_check
    CHECK (octet_length(account_id_ciphertext) BETWEEN 1 AND 4096),
  CONSTRAINT onboarding_outbound_target_ciphertext_check
    CHECK (octet_length(target_external_user_id_ciphertext) BETWEEN 1 AND 4096),
  CONSTRAINT onboarding_outbound_static_template_check
    CHECK (template_key = 'identity-binding-onboarding' AND template_version = 1),
  CONSTRAINT onboarding_outbound_idempotency_key_unique UNIQUE (channel, idempotency_key),
  CONSTRAINT onboarding_outbound_idempotency_key_check
    CHECK (
      length(idempotency_key) BETWEEN 16 AND 200
      AND idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$'
    ),
  CONSTRAINT onboarding_outbound_version_check CHECK (version > 0),
  CONSTRAINT onboarding_outbound_attempt_count_check
    CHECK (attempt_count BETWEEN 0 AND 5),
  CONSTRAINT onboarding_outbound_lease_state_check
    CHECK (
      (status = 'delivering' AND leased_until IS NOT NULL)
      OR (status <> 'delivering' AND leased_until IS NULL)
    ),
  CONSTRAINT onboarding_outbound_delivery_state_check
    CHECK (
      (status = 'delivered' AND delivered_at IS NOT NULL)
      OR (status <> 'delivered' AND delivered_at IS NULL)
    )
);

COMMENT ON TABLE onboarding_outbound_messages IS
  'Service-only static onboarding intents. A sender must re-resolve address_fingerprint against an active binding and membership immediately before delivery and block the row when bound.';

-- Callback receipts contain only keyed fingerprints and relational IDs. They
-- are the global callback dedupe boundary and intentionally retain neither the
-- authenticated body nor a plaintext external account/user/event identifier.
CREATE TABLE channel_callback_receipts (
  id uuid PRIMARY KEY
    CONSTRAINT channel_callback_receipts_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  channel text NOT NULL
    CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  account_fingerprint text NOT NULL,
  external_event_fingerprint text NOT NULL,
  external_user_fingerprint text NOT NULL,
  address_fingerprint text NOT NULL,
  payload_fingerprint text NOT NULL,
  disposition text NOT NULL CHECK (disposition IN ('bound', 'unbound')),
  household_id uuid,
  member_id uuid,
  channel_identity_id uuid,
  message_id uuid,
  inbound_event_id uuid,
  outbox_event_id uuid,
  onboarding_outbound_message_id uuid,
  received_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT channel_callback_receipts_dedupe_unique
    UNIQUE (channel, account_fingerprint, external_event_fingerprint),
  CONSTRAINT channel_callback_receipts_account_fingerprint_check
    CHECK (
      length(account_fingerprint) BETWEEN 16 AND 256
      AND account_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT channel_callback_receipts_event_fingerprint_check
    CHECK (
      length(external_event_fingerprint) BETWEEN 16 AND 256
      AND external_event_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT channel_callback_receipts_user_fingerprint_check
    CHECK (
      length(external_user_fingerprint) BETWEEN 16 AND 256
      AND external_user_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT channel_callback_receipts_address_fingerprint_check
    CHECK (
      length(address_fingerprint) BETWEEN 16 AND 256
      AND address_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT channel_callback_receipts_payload_fingerprint_check
    CHECK (
      length(payload_fingerprint) BETWEEN 16 AND 256
      AND payload_fingerprint !~ '[[:cntrl:]]'
    ),
  CONSTRAINT channel_callback_receipts_disposition_check
    CHECK (
      (
        disposition = 'bound'
        AND household_id IS NOT NULL
        AND member_id IS NOT NULL
        AND channel_identity_id IS NOT NULL
        AND message_id IS NOT NULL
        AND inbound_event_id IS NOT NULL
        AND outbox_event_id IS NOT NULL
        AND onboarding_outbound_message_id IS NULL
      )
      OR
      (
        disposition = 'unbound'
        AND household_id IS NULL
        AND member_id IS NULL
        AND channel_identity_id IS NULL
        AND message_id IS NULL
        AND inbound_event_id IS NULL
        AND outbox_event_id IS NULL
        AND onboarding_outbound_message_id IS NOT NULL
      )
    ),
  CONSTRAINT channel_callback_receipts_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id)
    MATCH FULL,
  CONSTRAINT channel_callback_receipts_identity_fk
    FOREIGN KEY (household_id, channel_identity_id, member_id)
    REFERENCES channel_identities (household_id, id, user_id)
    MATCH FULL,
  CONSTRAINT channel_callback_receipts_message_fk
    FOREIGN KEY (household_id, message_id, member_id, channel_identity_id)
    REFERENCES messages (household_id, id, member_id, channel_identity_id)
    MATCH FULL,
  CONSTRAINT channel_callback_receipts_inbound_event_fk
    FOREIGN KEY (household_id, inbound_event_id)
    REFERENCES inbound_events (household_id, id)
    MATCH FULL,
  CONSTRAINT channel_callback_receipts_outbox_event_fk
    FOREIGN KEY (household_id, outbox_event_id)
    REFERENCES outbox_events (household_id, id)
    MATCH FULL,
  CONSTRAINT channel_callback_receipts_onboarding_fk
    FOREIGN KEY (onboarding_outbound_message_id)
    REFERENCES onboarding_outbound_messages (id)
);

COMMENT ON TABLE channel_callback_receipts IS
  'Service-only global callback dedupe receipts. External locators and authenticated payloads are represented only by keyed fingerprints.';

CREATE INDEX onboarding_outbound_ready_idx
  ON onboarding_outbound_messages (channel, available_at, created_at, id)
  WHERE status = 'pending';

CREATE INDEX channel_callback_receipts_created_idx
  ON channel_callback_receipts (created_at DESC, id);

REVOKE ALL ON TABLE onboarding_outbound_messages FROM PUBLIC;
REVOKE ALL ON TABLE channel_callback_receipts FROM PUBLIC;

COMMIT;
