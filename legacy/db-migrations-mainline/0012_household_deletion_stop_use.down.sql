BEGIN;

LOCK TABLE
  household_deletion_requests,
  audit_events,
  households
IN ACCESS EXCLUSIVE MODE;

-- Never erase stop-use evidence, remove its epoch fence, or tear down policy
-- structure beneath an enabled RLS deployment.
DO $migration$
BEGIN
  IF EXISTS (SELECT 1 FROM household_deletion_requests LIMIT 1)
    OR EXISTS (
      SELECT 1
      FROM audit_events
      WHERE action = 'household_deletion_requested'
      LIMIT 1
    )
    OR EXISTS (
      SELECT 1
      FROM households
      WHERE status <> 'active' OR stop_use_epoch <> 0
      LIMIT 1
    ) THEN
    RAISE EXCEPTION
      'cannot remove household deletion stop-use while deletion state or evidence exists'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = current_schema()
      AND relation.relname IN (
        'household_deletion_requests',
        'audit_events',
        'households'
      )
      AND (relation.relrowsecurity OR relation.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION
      'cannot remove household deletion stop-use while row security is active'
      USING ERRCODE = '55000';
  END IF;
END;
$migration$;

DROP TRIGGER IF EXISTS reject_household_deletion_audit_mutation
  ON audit_events;
DROP TRIGGER IF EXISTS reject_household_deletion_request_mutation
  ON household_deletion_requests;
DROP TRIGGER IF EXISTS validate_household_stop_use_transition
  ON households;
DROP TRIGGER IF EXISTS validate_household_deletion_audit_evidence
  ON audit_events;
DROP TRIGGER IF EXISTS validate_household_deletion_evidence
  ON household_deletion_requests;
DROP TRIGGER IF EXISTS validate_household_stop_use_state
  ON households;

DROP POLICY IF EXISTS pa_household_deletion_requests_operator_select
  ON household_deletion_requests;
DROP POLICY IF EXISTS pa_household_deletion_requests_tenant_insert
  ON household_deletion_requests;
DROP POLICY IF EXISTS pa_household_deletion_requests_tenant_select
  ON household_deletion_requests;

DROP INDEX IF EXISTS household_deletion_requests_stopped_at_idx;
DROP INDEX IF EXISTS audit_events_household_deletion_request_unique;

ALTER TABLE audit_events
  DROP CONSTRAINT IF EXISTS audit_events_household_deletion_shape_check;

DROP TABLE IF EXISTS household_deletion_requests;

ALTER TABLE households
  DROP CONSTRAINT IF EXISTS households_stop_use_epoch_check,
  DROP COLUMN IF EXISTS stop_use_epoch;

DROP FUNCTION IF EXISTS pa_reject_household_deletion_audit_mutation();
DROP FUNCTION IF EXISTS pa_reject_household_deletion_request_mutation();
DROP FUNCTION IF EXISTS pa_validate_household_stop_use_transition();
DROP FUNCTION IF EXISTS pa_validate_household_deletion_audit_evidence();
DROP FUNCTION IF EXISTS pa_validate_household_deletion_evidence();
DROP FUNCTION IF EXISTS pa_validate_household_stop_use_state();

COMMIT;
