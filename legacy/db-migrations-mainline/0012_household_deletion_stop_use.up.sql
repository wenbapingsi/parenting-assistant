BEGIN;

-- A household stop-use transition is irreversible in this checkpoint. Refuse
-- to invent deletion evidence for a database which was already mutated outside
-- the reviewed request path.
LOCK TABLE households, audit_events IN SHARE ROW EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM households
    WHERE status <> 'active'
    LIMIT 1
  ) THEN
    RAISE EXCEPTION
      '0012 requires every pre-existing household to be active; stage and audit earlier deletion state before migration'
      USING ERRCODE = '55000';
  END IF;
END;
$migration$;

ALTER TABLE households
  ADD COLUMN stop_use_epoch bigint NOT NULL DEFAULT 0,
  ADD CONSTRAINT households_stop_use_epoch_check
    CHECK (
      (status = 'active' AND stop_use_epoch = 0)
      OR (status IN ('deleting', 'deleted') AND stop_use_epoch BETWEEN 1 AND 9223372036854775807)
    );

CREATE TABLE household_deletion_requests (
  request_id uuid PRIMARY KEY
    CONSTRAINT household_deletion_requests_id_uuidv7 CHECK (pa_is_uuid_v7(request_id)),
  household_id uuid NOT NULL REFERENCES households(id),
  requested_by_member_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL
    CONSTRAINT household_deletion_requests_status_check
    CHECK (status = 'stop_use_committed'),
  stop_use_epoch bigint NOT NULL
    CONSTRAINT household_deletion_requests_epoch_check
    CHECK (stop_use_epoch BETWEEN 1 AND 9223372036854775807),
  stopped_at timestamptz NOT NULL,
  CONSTRAINT household_deletion_requests_household_unique UNIQUE (household_id),
  CONSTRAINT household_deletion_requests_actor_membership_fk
    FOREIGN KEY (household_id, requested_by_member_id)
    REFERENCES household_memberships (household_id, user_id)
);

COMMENT ON TABLE household_deletion_requests IS
  'Immutable, body-free evidence for the transaction which changed one household from active to deleting.';

ALTER TABLE audit_events
  ADD CONSTRAINT audit_events_household_deletion_shape_check
    CHECK (
      action <> 'household_deletion_requested'
      OR (
        actor_user_id IS NOT NULL
        AND object_type = 'household_deletion_request'
        AND object_id IS NOT NULL
        AND id = object_id
        AND result = 'stop_use_committed'
        AND safe_metadata = '{}'::jsonb
        AND correlation_id = object_id
      )
    );

CREATE UNIQUE INDEX audit_events_household_deletion_request_unique
  ON audit_events (household_id, object_id)
  WHERE action = 'household_deletion_requested';

CREATE INDEX household_deletion_requests_stopped_at_idx
  ON household_deletion_requests (stopped_at, household_id);

-- The two deferred checks let the application update the household, insert the
-- immutable request and insert its fixed audit row in any order inside one
-- transaction, while refusing a commit if any part of the evidence is absent.
CREATE FUNCTION pa_validate_household_stop_use_state()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.status IN ('deleting', 'deleted') AND NOT EXISTS (
    SELECT 1
    FROM household_deletion_requests AS request
    WHERE request.household_id = NEW.id
      AND request.status = 'stop_use_committed'
      AND request.stop_use_epoch = NEW.stop_use_epoch
  ) THEN
    RAISE EXCEPTION 'household stop-use state is missing immutable deletion evidence'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE FUNCTION pa_validate_household_deletion_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM households AS household
    WHERE household.id = NEW.household_id
      AND household.status IN ('deleting', 'deleted')
      AND household.stop_use_epoch = NEW.stop_use_epoch
  ) OR NOT EXISTS (
    SELECT 1
    FROM audit_events AS audit
    WHERE audit.id = NEW.request_id
      AND audit.household_id = NEW.household_id
      AND audit.actor_user_id = NEW.requested_by_member_id
      AND audit.action = 'household_deletion_requested'
      AND audit.object_type = 'household_deletion_request'
      AND audit.object_id = NEW.request_id
      AND audit.result = 'stop_use_committed'
      AND audit.safe_metadata = '{}'::jsonb
      AND audit.correlation_id = NEW.request_id
      AND audit.created_at = NEW.stopped_at
  ) THEN
    RAISE EXCEPTION 'household deletion evidence is incomplete or inconsistent'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE FUNCTION pa_validate_household_deletion_audit_evidence()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.action = 'household_deletion_requested' AND NOT EXISTS (
    SELECT 1
    FROM household_deletion_requests AS request
    JOIN households AS household
      ON household.id = request.household_id
    WHERE request.request_id = NEW.id
      AND request.household_id = NEW.household_id
      AND request.requested_by_member_id = NEW.actor_user_id
      AND request.status = 'stop_use_committed'
      AND request.stop_use_epoch = household.stop_use_epoch
      AND request.stopped_at = NEW.created_at
      AND household.status IN ('deleting', 'deleted')
  ) THEN
    RAISE EXCEPTION 'household deletion audit is missing immutable request evidence'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE FUNCTION pa_reject_household_deletion_request_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'household deletion request evidence is immutable'
    USING ERRCODE = '55000';
END;
$function$;

-- Once stop-use has committed, neither status nor its epoch fence may move
-- backwards. The only later state change is deleting -> deleted at the same
-- epoch; active -> deleted and arbitrary epoch jumps are refused.
CREATE FUNCTION pa_validate_household_stop_use_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.status = 'active' THEN
    IF NEW.status = 'active' AND NEW.stop_use_epoch = 0 THEN
      RETURN NEW;
    END IF;
    IF NEW.status = 'deleting'
      AND OLD.stop_use_epoch = 0
      AND NEW.stop_use_epoch = 1 THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'deleting'
    AND NEW.status IN ('deleting', 'deleted')
    AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN
    RETURN NEW;
  ELSIF OLD.status = 'deleted'
    AND NEW.status = 'deleted'
    AND NEW.stop_use_epoch = OLD.stop_use_epoch THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'household stop-use transition or epoch fence is invalid'
    USING ERRCODE = '55000';
END;
$function$;

CREATE FUNCTION pa_reject_household_deletion_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF OLD.action = 'household_deletion_requested'
    OR (TG_OP = 'UPDATE' AND NEW.action = 'household_deletion_requested') THEN
    RAISE EXCEPTION 'household deletion audit evidence is immutable'
      USING ERRCODE = '55000';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER validate_household_stop_use_transition
BEFORE UPDATE OF status, stop_use_epoch ON households
FOR EACH ROW
EXECUTE FUNCTION pa_validate_household_stop_use_transition();

CREATE CONSTRAINT TRIGGER validate_household_stop_use_state
AFTER INSERT OR UPDATE ON households
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION pa_validate_household_stop_use_state();

CREATE CONSTRAINT TRIGGER validate_household_deletion_evidence
AFTER INSERT ON household_deletion_requests
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION pa_validate_household_deletion_evidence();

CREATE CONSTRAINT TRIGGER validate_household_deletion_audit_evidence
AFTER INSERT ON audit_events
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION pa_validate_household_deletion_audit_evidence();

CREATE TRIGGER reject_household_deletion_request_mutation
BEFORE UPDATE OR DELETE ON household_deletion_requests
FOR EACH ROW
EXECUTE FUNCTION pa_reject_household_deletion_request_mutation();

CREATE TRIGGER reject_household_deletion_audit_mutation
BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW
EXECUTE FUNCTION pa_reject_household_deletion_audit_mutation();

-- Expand-only policy checkpoint. Exact grants and ENABLE/FORCE RLS remain a
-- later reviewed enforcement migration.
CREATE POLICY pa_household_deletion_requests_tenant_select
  ON household_deletion_requests
  FOR SELECT
  TO PUBLIC
  USING (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_household_deletion_requests_tenant_insert
  ON household_deletion_requests
  FOR INSERT
  TO PUBLIC
  WITH CHECK (
    current_user = 'tenant_runtime'
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_household_deletion_requests_operator_select
  ON household_deletion_requests
  FOR SELECT
  TO PUBLIC
  USING (
    current_user = 'operator'
    AND household_id = pa_current_household_id()
  );

REVOKE ALL ON TABLE household_deletion_requests FROM PUBLIC;

COMMIT;
