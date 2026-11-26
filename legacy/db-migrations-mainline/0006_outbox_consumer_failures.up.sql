BEGIN;

-- BullMQ's failed-job retention is operationally useful but is not durable
-- application state. Keep only tenant-scoped, machine-readable consumer
-- failure metadata in PostgreSQL; event payloads and exception text stay out
-- of this table.
CREATE TABLE outbox_consumer_failures (
  household_id uuid NOT NULL,
  outbox_event_id uuid NOT NULL,
  consumer_name text NOT NULL
    CHECK (consumer_name ~ '^[a-z][a-z0-9_.-]{0,127}$'),
  status text NOT NULL CHECK (status IN ('retrying', 'dead')),
  attempt_count integer NOT NULL CHECK (attempt_count BETWEEN 1 AND 25),
  max_attempts integer NOT NULL CHECK (max_attempts BETWEEN 1 AND 25),
  error_code text NOT NULL
    CHECK (
      error_code IN (
        'QUEUE_DEPENDENCY_UNAVAILABLE',
        'QUEUE_EVENT_NOT_FOUND',
        'QUEUE_EVENT_NOT_AUTHORIZED',
        'QUEUE_HANDLER_EXCEPTION',
        'QUEUE_HANDLER_PERMANENT_FAILURE',
        'QUEUE_HANDLER_RETRYABLE_FAILURE',
        'QUEUE_HANDLER_RESULT_INVALID',
        'QUEUE_HANDLER_TIMEOUT',
        'QUEUE_WORKER_ABORTED',
        'QUEUE_WORKER_STALLED'
      )
    ),
  first_failed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  last_failed_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (household_id, outbox_event_id, consumer_name),
  CONSTRAINT outbox_consumer_failure_event_household_fk
    FOREIGN KEY (household_id, outbox_event_id)
    REFERENCES outbox_events (household_id, id)
    ON DELETE CASCADE,
  CONSTRAINT outbox_consumer_failure_attempt_budget_check
    CHECK (attempt_count <= max_attempts),
  CONSTRAINT outbox_consumer_failure_state_check
    CHECK (
      (status = 'retrying' AND attempt_count < max_attempts)
      OR (status = 'dead' AND attempt_count <= max_attempts)
    ),
  CONSTRAINT outbox_consumer_failure_time_check
    CHECK (first_failed_at <= last_failed_at AND last_failed_at <= updated_at)
);

CREATE INDEX outbox_consumer_failure_operator_idx
  ON outbox_consumer_failures
    (household_id, status, last_failed_at DESC, outbox_event_id, consumer_name);

COMMIT;
