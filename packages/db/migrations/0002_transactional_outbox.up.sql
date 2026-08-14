BEGIN;

-- Outbox rows are claimed by queue class. Queue payloads contain only the
-- outbox ID and routing metadata; the sensitive event payload remains here.
ALTER TABLE outbox_events
  DROP CONSTRAINT outbox_events_event_name_aggregate_id_key,
  DROP CONSTRAINT outbox_events_status_check,
  ADD COLUMN queue_name text,
  ADD COLUMN idempotency_key text,
  ADD COLUMN payload_fingerprint text,
  ADD COLUMN max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN lease_owner text,
  ADD COLUMN lease_token text,
  ADD COLUMN last_error_summary text,
  ADD COLUMN last_failed_at timestamptz,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

-- The previous migration could contain in-flight rows during an application
-- upgrade. Reset those leases so the publisher can replay them using the
-- stable outbox ID as the queue idempotency key.
UPDATE outbox_events
SET
  queue_name = 'default',
  idempotency_key = event_name || ':' || aggregate_id::text,
  payload_fingerprint = 'legacy-md5:' || md5(payload::text),
  max_attempts = CASE
    WHEN status = 'dead' THEN GREATEST(1, LEAST(attempt_count, 25))
    WHEN attempt_count >= 25 THEN 25
    ELSE GREATEST(max_attempts, attempt_count + 1, 1)
  END,
  status = CASE
    WHEN status <> 'published' AND attempt_count >= 25 THEN 'dead'
    WHEN status = 'publishing' THEN 'retry_wait'
    ELSE status
  END,
  attempt_count = CASE
    WHEN status IN ('published', 'dead') THEN GREATEST(1, LEAST(attempt_count, 25))
    ELSE LEAST(attempt_count, 25)
  END,
  leased_until = NULL,
  published_at = CASE
    WHEN status = 'published' THEN COALESCE(published_at, updated_at)
    ELSE NULL
  END,
  last_error_code = CASE
    WHEN status = 'publishing' THEN 'MIGRATION_RECOVERED_LEASE'
    WHEN status <> 'published' AND attempt_count >= 25
      THEN 'LEGACY_RETRY_BUDGET_EXHAUSTED'
    WHEN status = 'dead' AND last_error_code IS NULL THEN 'LEGACY_DEAD'
    WHEN last_error_code IS NOT NULL
      AND last_error_code !~ '^[A-Z][A-Z0-9_]{0,63}$' THEN 'LEGACY_FAILURE'
    ELSE last_error_code
  END,
  last_error_summary = CASE
    WHEN status = 'publishing' THEN 'In-flight lease recovered during outbox migration'
    WHEN status <> 'published' AND attempt_count >= 25
      THEN 'Legacy retry budget was already exhausted'
    WHEN status = 'dead' THEN 'Legacy outbox event was already dead'
    ELSE NULL
  END,
  last_failed_at = CASE
    WHEN status IN ('publishing', 'dead')
      OR (status <> 'published' AND attempt_count >= 25)
      OR last_error_code IS NOT NULL THEN updated_at
    ELSE NULL
  END;

ALTER TABLE outbox_events
  ALTER COLUMN queue_name SET NOT NULL,
  ALTER COLUMN idempotency_key SET NOT NULL,
  ALTER COLUMN payload_fingerprint SET NOT NULL,
  ADD CONSTRAINT outbox_events_household_id_unique UNIQUE (household_id, id),
  ADD CONSTRAINT outbox_events_idempotency_unique UNIQUE (household_id, idempotency_key),
  ADD CONSTRAINT outbox_events_status_check
    CHECK (status IN (
      'pending',
      'publishing',
      'published',
      'retry_wait',
      'dead',
      'failed_permanent'
    )),
  ADD CONSTRAINT outbox_events_queue_name_check
    CHECK (queue_name ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  ADD CONSTRAINT outbox_events_event_name_check
    CHECK (event_name ~ '^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$'),
  ADD CONSTRAINT outbox_events_aggregate_type_check
    CHECK (aggregate_type ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  ADD CONSTRAINT outbox_events_idempotency_key_check
    CHECK (
      length(idempotency_key) BETWEEN 1 AND 200
      AND idempotency_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$'
    ),
  ADD CONSTRAINT outbox_events_payload_fingerprint_check
    CHECK (
      length(payload_fingerprint) BETWEEN 8 AND 128
      AND payload_fingerprint ~ '^[a-z0-9][a-z0-9:._-]*$'
    ),
  ADD CONSTRAINT outbox_events_payload_object_check
    CHECK (jsonb_typeof(payload) = 'object'),
  ADD CONSTRAINT outbox_events_payload_size_check
    CHECK (octet_length(payload::text) <= 16384),
  ADD CONSTRAINT outbox_events_max_attempts_check
    CHECK (max_attempts BETWEEN 1 AND 25),
  ADD CONSTRAINT outbox_events_attempt_budget_check
    CHECK (attempt_count <= max_attempts),
  ADD CONSTRAINT outbox_events_status_attempt_check
    CHECK (
      (status IN ('pending', 'retry_wait') AND attempt_count < max_attempts)
      OR (status IN ('publishing', 'published', 'failed_permanent') AND attempt_count BETWEEN 1 AND max_attempts)
      OR (status = 'dead' AND attempt_count = max_attempts)
    ),
  ADD CONSTRAINT outbox_events_lease_state_check
    CHECK (
      (
        status = 'publishing'
        AND lease_owner IS NOT NULL
        AND lease_token IS NOT NULL
        AND leased_until IS NOT NULL
      )
      OR
      (
        status <> 'publishing'
        AND lease_owner IS NULL
        AND lease_token IS NULL
        AND leased_until IS NULL
      )
    ),
  ADD CONSTRAINT outbox_events_published_state_check
    CHECK (
      (status = 'published' AND published_at IS NOT NULL)
      OR (status <> 'published' AND published_at IS NULL)
    ),
  ADD CONSTRAINT outbox_events_error_code_check
    CHECK (
      last_error_code IS NULL
      OR (
        length(last_error_code) BETWEEN 1 AND 64
        AND last_error_code ~ '^[A-Z][A-Z0-9_]*$'
      )
    ),
  ADD CONSTRAINT outbox_events_error_summary_check
    CHECK (
      last_error_summary IS NULL
      OR (
        length(last_error_summary) BETWEEN 1 AND 240
        AND last_error_summary !~ '[[:cntrl:]]'
      )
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

-- A consumer inserts this receipt in the same transaction as its database
-- side effects. A duplicate delivery observes the primary-key conflict and
-- skips the handler. External side effects still need their own idempotency key.
CREATE TABLE outbox_consumptions (
  household_id uuid NOT NULL REFERENCES households(id),
  outbox_event_id uuid NOT NULL,
  consumer_name text NOT NULL
    CHECK (consumer_name ~ '^[a-z][a-z0-9_.-]{0,127}$'),
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (household_id, consumer_name, outbox_event_id),
  CONSTRAINT outbox_consumption_event_household_fk
    FOREIGN KEY (household_id, outbox_event_id)
    REFERENCES outbox_events (household_id, id)
    ON DELETE CASCADE
);

DROP INDEX outbox_ready_idx;

CREATE INDEX outbox_claim_ready_idx
  ON outbox_events (household_id, queue_name, available_at, created_at, id)
  WHERE status IN ('pending', 'retry_wait');

CREATE INDEX outbox_expired_lease_idx
  ON outbox_events (household_id, queue_name, leased_until, id)
  WHERE status = 'publishing';

CREATE INDEX outbox_operator_failure_idx
  ON outbox_events (household_id, status, updated_at DESC)
  WHERE status IN ('dead', 'failed_permanent');

COMMIT;
