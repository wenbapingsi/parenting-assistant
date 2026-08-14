BEGIN;

-- The previous schema has nowhere equivalent to preserve acknowledgement
-- uncertainty, a reconciliation budget, or a receipt-missing operator alert.
-- Serialize every outbox writer before checking so the downgrade cannot race
-- a new state into the rows immediately before the columns are dropped.
LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM outbox_events
    WHERE status = 'publish_uncertain'
       OR reconciliation_attempt_count > 0
       OR last_reconciled_at IS NOT NULL
       OR last_error_code = 'CONSUMER_RECEIPT_MISSING'
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'cannot downgrade while outbox reconciliation state exists';
  END IF;
END;
$$;

DROP INDEX IF EXISTS outbox_published_reconciliation_idx;
DROP INDEX IF EXISTS outbox_operator_failure_idx;
DROP INDEX IF EXISTS outbox_claim_ready_idx;

ALTER TABLE outbox_events
  DROP CONSTRAINT IF EXISTS outbox_events_failure_metadata_check,
  DROP CONSTRAINT IF EXISTS outbox_events_status_attempt_check,
  DROP CONSTRAINT IF EXISTS outbox_events_status_check,
  DROP CONSTRAINT IF EXISTS outbox_events_reconciliation_time_check,
  DROP CONSTRAINT IF EXISTS outbox_events_reconciliation_attempt_check,
  DROP COLUMN IF EXISTS last_reconciled_at,
  DROP COLUMN IF EXISTS reconciliation_attempt_count,
  ADD CONSTRAINT outbox_events_status_check
    CHECK (status IN (
      'pending',
      'publishing',
      'published',
      'retry_wait',
      'dead',
      'failed_permanent'
    )),
  ADD CONSTRAINT outbox_events_status_attempt_check
    CHECK (
      (status IN ('pending', 'retry_wait') AND attempt_count < max_attempts)
      OR (status IN ('publishing', 'published', 'failed_permanent') AND attempt_count BETWEEN 1 AND max_attempts)
      OR (status = 'dead' AND attempt_count = max_attempts)
    ),
  ADD CONSTRAINT outbox_events_failure_metadata_check
    CHECK (
      status NOT IN ('retry_wait', 'dead', 'failed_permanent')
      OR (
        last_error_code IS NOT NULL
        AND last_error_summary IS NOT NULL
        AND last_failed_at IS NOT NULL
      )
    );

CREATE INDEX outbox_claim_ready_idx
  ON outbox_events (household_id, queue_name, available_at, created_at, id)
  WHERE status IN ('pending', 'retry_wait');

CREATE INDEX outbox_operator_failure_idx
  ON outbox_events (household_id, status, updated_at DESC)
  WHERE status IN ('dead', 'failed_permanent');

COMMIT;
