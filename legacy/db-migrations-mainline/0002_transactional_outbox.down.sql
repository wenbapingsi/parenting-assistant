BEGIN;

DROP INDEX IF EXISTS outbox_operator_failure_idx;
DROP INDEX IF EXISTS outbox_expired_lease_idx;
DROP INDEX IF EXISTS outbox_claim_ready_idx;

DROP TABLE IF EXISTS outbox_consumptions;

ALTER TABLE outbox_events
  DROP CONSTRAINT IF EXISTS outbox_events_failure_metadata_check,
  DROP CONSTRAINT IF EXISTS outbox_events_error_summary_check,
  DROP CONSTRAINT IF EXISTS outbox_events_error_code_check,
  DROP CONSTRAINT IF EXISTS outbox_events_published_state_check,
  DROP CONSTRAINT IF EXISTS outbox_events_lease_state_check,
  DROP CONSTRAINT IF EXISTS outbox_events_status_attempt_check,
  DROP CONSTRAINT IF EXISTS outbox_events_attempt_budget_check,
  DROP CONSTRAINT IF EXISTS outbox_events_max_attempts_check,
  DROP CONSTRAINT IF EXISTS outbox_events_payload_size_check,
  DROP CONSTRAINT IF EXISTS outbox_events_payload_object_check,
  DROP CONSTRAINT IF EXISTS outbox_events_payload_fingerprint_check,
  DROP CONSTRAINT IF EXISTS outbox_events_idempotency_key_check,
  DROP CONSTRAINT IF EXISTS outbox_events_aggregate_type_check,
  DROP CONSTRAINT IF EXISTS outbox_events_event_name_check,
  DROP CONSTRAINT IF EXISTS outbox_events_queue_name_check,
  DROP CONSTRAINT IF EXISTS outbox_events_status_check,
  DROP CONSTRAINT IF EXISTS outbox_events_idempotency_unique,
  DROP CONSTRAINT IF EXISTS outbox_events_household_id_unique;

UPDATE outbox_events
SET
  status = CASE
    WHEN status = 'retry_wait' THEN 'pending'
    WHEN status = 'failed_permanent' THEN 'dead'
    ELSE status
  END,
  leased_until = CASE WHEN status = 'publishing' THEN leased_until ELSE NULL END,
  published_at = CASE WHEN status = 'published' THEN published_at ELSE NULL END;

ALTER TABLE outbox_events
  DROP COLUMN updated_at,
  DROP COLUMN last_failed_at,
  DROP COLUMN last_error_summary,
  DROP COLUMN lease_token,
  DROP COLUMN lease_owner,
  DROP COLUMN max_attempts,
  DROP COLUMN payload_fingerprint,
  DROP COLUMN idempotency_key,
  DROP COLUMN queue_name,
  ADD CONSTRAINT outbox_events_status_check
    CHECK (status IN ('pending', 'publishing', 'published', 'dead')),
  ADD CONSTRAINT outbox_events_event_name_aggregate_id_key
    UNIQUE (event_name, aggregate_id);

CREATE INDEX outbox_ready_idx
  ON outbox_events (status, available_at)
  WHERE status IN ('pending', 'publishing');

COMMIT;
