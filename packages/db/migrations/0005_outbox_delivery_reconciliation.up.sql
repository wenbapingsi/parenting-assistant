BEGIN;

-- Redis is coordination, not the source of truth. A job can disappear after the
-- publisher commits status=published but before the consumer commits its receipt.
-- These fields bound recovery of that failure window without changing the stable
-- queue job ID or copying event payloads into Redis.
ALTER TABLE outbox_events
  DROP CONSTRAINT outbox_events_status_check,
  DROP CONSTRAINT outbox_events_status_attempt_check,
  DROP CONSTRAINT outbox_events_failure_metadata_check,
  ADD COLUMN reconciliation_attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN last_reconciled_at timestamptz,
  ADD CONSTRAINT outbox_events_reconciliation_attempt_check
    CHECK (reconciliation_attempt_count BETWEEN 0 AND 10),
  ADD CONSTRAINT outbox_events_reconciliation_time_check
    CHECK (
      (reconciliation_attempt_count = 0 AND last_reconciled_at IS NULL)
      OR (reconciliation_attempt_count > 0 AND last_reconciled_at IS NOT NULL)
    ),
  ADD CONSTRAINT outbox_events_status_check
    CHECK (status IN (
      'pending',
      'publishing',
      'published',
      'publish_uncertain',
      'retry_wait',
      'dead',
      'failed_permanent'
    )),
  ADD CONSTRAINT outbox_events_status_attempt_check
    CHECK (
      (status IN ('pending', 'retry_wait') AND attempt_count < max_attempts)
      OR (
        status IN ('publishing', 'published', 'publish_uncertain', 'failed_permanent')
        AND attempt_count BETWEEN 1 AND max_attempts
      )
      OR (status = 'dead' AND attempt_count = max_attempts)
    ),
  ADD CONSTRAINT outbox_events_failure_metadata_check
    CHECK (
      status NOT IN ('publish_uncertain', 'retry_wait', 'dead', 'failed_permanent')
      OR (
        last_error_code IS NOT NULL
        AND last_error_summary IS NOT NULL
        AND last_failed_at IS NOT NULL
      )
    );

DROP INDEX outbox_claim_ready_idx;
DROP INDEX outbox_operator_failure_idx;

CREATE INDEX outbox_claim_ready_idx
  ON outbox_events (household_id, queue_name, available_at, created_at, id)
  WHERE status IN ('pending', 'publish_uncertain', 'retry_wait');

CREATE INDEX outbox_operator_failure_idx
  ON outbox_events (household_id, status, updated_at DESC)
  WHERE status IN ('publish_uncertain', 'dead', 'failed_permanent');

CREATE INDEX outbox_published_reconciliation_idx
  ON outbox_events (household_id, queue_name, published_at, id)
  WHERE status = 'published';

COMMIT;
