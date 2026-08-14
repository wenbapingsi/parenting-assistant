BEGIN;

DROP INDEX IF EXISTS audit_events_household_created_idx;
DROP INDEX IF EXISTS safety_events_household_created_idx;
DROP INDEX IF EXISTS review_queue_idx;
DROP INDEX IF EXISTS outbound_ready_idx;
DROP INDEX IF EXISTS outbox_ready_idx;
DROP INDEX IF EXISTS messages_household_conversation_idx;
DROP INDEX IF EXISTS conversations_household_member_idx;
DROP INDEX IF EXISTS memberships_household_status_idx;
DROP INDEX IF EXISTS one_active_child_per_household;

DROP TABLE IF EXISTS audit_events;
DROP TABLE IF EXISTS safety_events;
DROP TABLE IF EXISTS review_items;
DROP TABLE IF EXISTS delivery_attempts;
DROP TABLE IF EXISTS outbound_messages;
DROP TABLE IF EXISTS outbox_events;
DROP TABLE IF EXISTS inbound_events;
DROP TABLE IF EXISTS messages;
DROP TABLE IF EXISTS conversations;
DROP TABLE IF EXISTS children;
DROP TABLE IF EXISTS channel_identities;
DROP TABLE IF EXISTS household_memberships;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS households;

DROP FUNCTION IF EXISTS pa_is_uuid_v7(uuid);

COMMIT;
