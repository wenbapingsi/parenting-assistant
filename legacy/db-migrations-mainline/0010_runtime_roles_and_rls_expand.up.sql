BEGIN;

-- These two foreign keys were introduced as NOT VALID in 0004 so an upgrade
-- could separate historical-data repair from enforcement on new rows. The RLS
-- checkpoint must not be enabled over an unverified cross-member boundary.
ALTER TABLE messages
  VALIDATE CONSTRAINT message_conversation_member_fk;

ALTER TABLE messages
  VALIDATE CONSTRAINT message_channel_identity_member_fk;

-- Missing, empty, malformed, non-canonical, UUIDv4, and non-RFC-variant
-- settings all become NULL. A policy comparison with NULL denies the row
-- instead of raising an input-syntax error or selecting a default household.
CREATE FUNCTION pa_current_household_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $function$
  SELECT CASE
    WHEN configured.scope ~
      '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      THEN configured.scope::uuid
    ELSE NULL
  END
  FROM (
    SELECT pg_catalog.current_setting('app.household_id', true) AS scope
  ) AS configured
$function$;

COMMENT ON FUNCTION pa_current_household_id() IS
  'Returns only a canonical transaction-local UUIDv7 household scope; invalid or absent state is NULL/default-deny.';

REVOKE ALL ON FUNCTION pa_current_household_id() FROM PUBLIC;

-- The policies in this migration are an expand-only checkpoint. They are
-- deliberately installed before row security is enabled so role-separated
-- pools and every repository can be migrated without a permissive bridge.
-- PUBLIC is only the policy attachment point: each expression fixes the exact
-- current_user duties and all table privileges remain externally managed.

CREATE POLICY pa_households_household_scope
  ON households
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND id = pa_current_household_id()
  );

-- users is the only tenant-domain table without household_id. Reads and
-- existing-row mutations require a membership in the current household.
-- Inserts need a non-null scope because a user row is inserted immediately
-- before its first membership in the same transaction.
CREATE POLICY pa_users_household_scope
  ON users
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND EXISTS (
      SELECT 1
      FROM household_memberships AS membership
      WHERE membership.household_id = pa_current_household_id()
        AND membership.user_id = users.id
    )
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND pa_current_household_id() IS NOT NULL
  );

CREATE POLICY pa_household_memberships_household_scope
  ON household_memberships
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_channel_identities_household_scope
  ON channel_identities
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_children_household_scope
  ON children
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_conversations_household_scope
  ON conversations
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_messages_household_scope
  ON messages
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_inbound_events_household_scope
  ON inbound_events
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_outbox_events_household_scope
  ON outbox_events
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'ingress_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_outbound_messages_household_scope
  ON outbound_messages
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_delivery_attempts_household_scope
  ON delivery_attempts
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_review_items_household_scope
  ON review_items
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_safety_events_household_scope
  ON safety_events
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_audit_events_household_scope
  ON audit_events
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_outbox_consumptions_household_scope
  ON outbox_consumptions
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_household_initializations_household_scope
  ON household_initializations
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_household_invitations_household_scope
  ON household_invitations
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_invitation_redemptions_household_scope
  ON invitation_redemptions
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_login_handoffs_household_scope
  ON login_handoffs
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_management_sessions_household_scope
  ON management_sessions
  FOR ALL
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_outbox_consumer_failures_household_scope
  ON outbox_consumer_failures
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_outbox_operator_repairs_household_scope
  ON outbox_operator_repairs
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

-- Service-only/global relations intentionally do not invent a household. Their
-- policies fix both the duty and the SQL command. Later ACLs remain a separate
-- deployment concern and must be at least as narrow as these policy surfaces.

CREATE POLICY pa_channel_callback_receipts_ingress_select
  ON channel_callback_receipts
  FOR SELECT
  TO PUBLIC
  USING (current_user = 'ingress_runtime');

CREATE POLICY pa_channel_callback_receipts_ingress_insert
  ON channel_callback_receipts
  FOR INSERT
  TO PUBLIC
  WITH CHECK (current_user = 'ingress_runtime');

CREATE POLICY pa_onboarding_outbound_messages_ingress_insert
  ON onboarding_outbound_messages
  FOR INSERT
  TO PUBLIC
  WITH CHECK (current_user = 'ingress_runtime');

CREATE POLICY pa_onboarding_outbound_messages_worker_select
  ON onboarding_outbound_messages
  FOR SELECT
  TO PUBLIC
  USING (current_user = 'worker_runtime');

CREATE POLICY pa_onboarding_outbound_messages_worker_update
  ON onboarding_outbound_messages
  FOR UPDATE
  TO PUBLIC
  USING (current_user = 'worker_runtime')
  WITH CHECK (current_user = 'worker_runtime');

CREATE POLICY pa_channel_webhook_security_events_recorder_select
  ON channel_webhook_security_events
  FOR SELECT
  TO PUBLIC
  USING (current_user IN ('security_recorder', 'operator'));

CREATE POLICY pa_channel_webhook_security_events_recorder_insert
  ON channel_webhook_security_events
  FOR INSERT
  TO PUBLIC
  WITH CHECK (current_user = 'security_recorder');

CREATE POLICY pa_channel_webhook_security_events_recorder_update
  ON channel_webhook_security_events
  FOR UPDATE
  TO PUBLIC
  USING (current_user = 'security_recorder')
  WITH CHECK (current_user = 'security_recorder');

COMMIT;
