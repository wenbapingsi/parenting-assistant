BEGIN;

-- Serialize policy teardown with every application relation. If a later
-- checkpoint has activated row security, removing its policy foundation would
-- be an unsafe security downgrade; require that later checkpoint to be rolled
-- back first.
LOCK TABLE
  households,
  users,
  household_memberships,
  channel_identities,
  children,
  conversations,
  messages,
  inbound_events,
  outbox_events,
  outbound_messages,
  delivery_attempts,
  review_items,
  safety_events,
  audit_events,
  outbox_consumptions,
  household_initializations,
  household_invitations,
  invitation_redemptions,
  login_handoffs,
  management_sessions,
  outbox_consumer_failures,
  outbox_operator_repairs,
  channel_callback_receipts,
  onboarding_outbound_messages,
  channel_webhook_security_events
IN ACCESS EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = pg_catalog.current_schema()
      AND relation.relkind IN ('r', 'p')
      AND relation.relname = ANY (ARRAY[
        'households',
        'users',
        'household_memberships',
        'channel_identities',
        'children',
        'conversations',
        'messages',
        'inbound_events',
        'outbox_events',
        'outbound_messages',
        'delivery_attempts',
        'review_items',
        'safety_events',
        'audit_events',
        'outbox_consumptions',
        'household_initializations',
        'household_invitations',
        'invitation_redemptions',
        'login_handoffs',
        'management_sessions',
        'outbox_consumer_failures',
        'outbox_operator_repairs',
        'channel_callback_receipts',
        'onboarding_outbound_messages',
        'channel_webhook_security_events'
      ]::text[])
      AND (relation.relrowsecurity OR relation.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'cannot remove the RLS expand checkpoint while row security is active';
  END IF;
END;
$migration$;

DROP POLICY IF EXISTS pa_channel_webhook_security_events_recorder_update
  ON channel_webhook_security_events;
DROP POLICY IF EXISTS pa_channel_webhook_security_events_recorder_insert
  ON channel_webhook_security_events;
DROP POLICY IF EXISTS pa_channel_webhook_security_events_recorder_select
  ON channel_webhook_security_events;
DROP POLICY IF EXISTS pa_onboarding_outbound_messages_worker_update
  ON onboarding_outbound_messages;
DROP POLICY IF EXISTS pa_onboarding_outbound_messages_worker_select
  ON onboarding_outbound_messages;
DROP POLICY IF EXISTS pa_onboarding_outbound_messages_ingress_insert
  ON onboarding_outbound_messages;
DROP POLICY IF EXISTS pa_channel_callback_receipts_ingress_insert
  ON channel_callback_receipts;
DROP POLICY IF EXISTS pa_channel_callback_receipts_ingress_select
  ON channel_callback_receipts;

DROP POLICY IF EXISTS pa_outbox_operator_repairs_household_scope
  ON outbox_operator_repairs;
DROP POLICY IF EXISTS pa_outbox_consumer_failures_household_scope
  ON outbox_consumer_failures;
DROP POLICY IF EXISTS pa_management_sessions_household_scope
  ON management_sessions;
DROP POLICY IF EXISTS pa_login_handoffs_household_scope
  ON login_handoffs;
DROP POLICY IF EXISTS pa_invitation_redemptions_household_scope
  ON invitation_redemptions;
DROP POLICY IF EXISTS pa_household_invitations_household_scope
  ON household_invitations;
DROP POLICY IF EXISTS pa_household_initializations_household_scope
  ON household_initializations;
DROP POLICY IF EXISTS pa_outbox_consumptions_household_scope
  ON outbox_consumptions;
DROP POLICY IF EXISTS pa_audit_events_household_scope
  ON audit_events;
DROP POLICY IF EXISTS pa_safety_events_household_scope
  ON safety_events;
DROP POLICY IF EXISTS pa_review_items_household_scope
  ON review_items;
DROP POLICY IF EXISTS pa_delivery_attempts_household_scope
  ON delivery_attempts;
DROP POLICY IF EXISTS pa_outbound_messages_household_scope
  ON outbound_messages;
DROP POLICY IF EXISTS pa_outbox_events_household_scope
  ON outbox_events;
DROP POLICY IF EXISTS pa_inbound_events_household_scope
  ON inbound_events;
DROP POLICY IF EXISTS pa_messages_household_scope
  ON messages;
DROP POLICY IF EXISTS pa_conversations_household_scope
  ON conversations;
DROP POLICY IF EXISTS pa_children_household_scope
  ON children;
DROP POLICY IF EXISTS pa_channel_identities_household_scope
  ON channel_identities;
DROP POLICY IF EXISTS pa_household_memberships_household_scope
  ON household_memberships;
DROP POLICY IF EXISTS pa_users_household_scope
  ON users;
DROP POLICY IF EXISTS pa_households_household_scope
  ON households;

DROP FUNCTION IF EXISTS pa_current_household_id();

-- Constraint validation is monotonic PostgreSQL metadata and has no safe
-- inverse. The two validated foreign keys remain enforced after this rollback.

COMMIT;
