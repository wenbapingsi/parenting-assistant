BEGIN;

DROP TABLE IF EXISTS channel_callback_receipts;
DROP TABLE IF EXISTS onboarding_outbound_messages;

DROP INDEX IF EXISTS messages_household_channel_identity_idx;

ALTER TABLE messages
  DROP CONSTRAINT IF EXISTS message_channel_identity_member_fk,
  DROP CONSTRAINT IF EXISTS message_conversation_member_fk,
  DROP CONSTRAINT IF EXISTS messages_household_id_member_identity_unique,
  DROP COLUMN IF EXISTS channel_identity_id;

ALTER TABLE inbound_events
  DROP CONSTRAINT IF EXISTS inbound_events_household_id_unique;

ALTER TABLE channel_identities
  DROP CONSTRAINT IF EXISTS channel_identities_household_id_member_unique;

ALTER TABLE conversations
  DROP CONSTRAINT IF EXISTS conversations_household_id_member_unique;

COMMIT;
