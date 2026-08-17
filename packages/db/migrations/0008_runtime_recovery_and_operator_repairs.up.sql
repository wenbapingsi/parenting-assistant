BEGIN;

-- A publisher lease and a reconciliation lease have different crash recovery
-- semantics. Persist the purpose explicitly so a process restart never spends
-- either budget merely because Redis inspection had not completed yet.
ALTER TABLE outbox_events
  ADD COLUMN publisher_lease_kind text;

UPDATE outbox_events
SET publisher_lease_kind = 'publish'
WHERE status = 'publishing';

ALTER TABLE outbox_events
  ADD CONSTRAINT outbox_events_publisher_lease_kind_check
    CHECK (
      (
        status = 'publishing'
        AND publisher_lease_kind IS NOT NULL
        AND publisher_lease_kind IN ('publish', 'reconcile')
      )
      OR (status <> 'publishing' AND publisher_lease_kind IS NULL)
    );

-- The preceding indexes intentionally begin with household_id for tenant
-- repositories. Recovery workers are service-only and must discover bounded
-- work without enumerating households in application memory.
CREATE INDEX outbox_service_claim_ready_idx
  ON outbox_events (queue_name, available_at, created_at, household_id, id)
  WHERE status IN ('pending', 'publish_uncertain', 'retry_wait');

CREATE INDEX outbox_service_expired_publisher_lease_idx
  ON outbox_events (queue_name, leased_until, household_id, id)
  WHERE status = 'publishing';

CREATE INDEX outbox_service_published_receipt_idx
  ON outbox_events (queue_name, published_at, household_id, id)
  WHERE status = 'published';

-- Operator repair discovery uses two bounded branches. Keep the exact receipt
-- marker branch independent from the durable-failure branch so neither has to
-- scan an OR predicate across unrelated indexes.
CREATE INDEX outbox_service_receipt_marker_repair_idx
  ON outbox_events (queue_name, updated_at, household_id, id)
  WHERE status IN ('published', 'publish_uncertain')
    AND last_error_code = 'CONSUMER_RECEIPT_MISSING';

CREATE INDEX outbox_consumer_failure_service_repair_idx
  ON outbox_consumer_failures
    (consumer_name, status, household_id, outbox_event_id)
  WHERE status IN ('retrying', 'dead');

CREATE INDEX outbound_delivery_service_expired_lease_idx
  ON outbound_messages (lease_expires_at, household_id, id)
  WHERE status IN ('leased', 'sending');

CREATE INDEX onboarding_delivery_service_expired_lease_idx
  ON onboarding_outbound_messages (lease_expires_at, adapter_id, adapter_version, id)
  WHERE status IN ('leased', 'sending');

-- A retained failed Redis job is a consumption failure, not a successful
-- duplicate publication. This fixed category carries no exception or payload.
ALTER TABLE outbox_consumer_failures
  DROP CONSTRAINT outbox_consumer_failures_error_code_check,
  ADD CONSTRAINT outbox_consumer_failures_error_code_check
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
        'QUEUE_REPAIR_TERMINAL',
        'QUEUE_WORKER_ABORTED',
        'QUEUE_WORKER_STALLED'
      )
    );

-- Queue inspection and mutation happen outside PostgreSQL transactions. A
-- prepared repair is committed first, Redis is then inspected or changed, and
-- the result is fenced back with repair_token. The table intentionally stores
-- no event payload, message body, external identity, exception, or free text.
CREATE TABLE outbox_operator_repairs (
  id uuid PRIMARY KEY
    CONSTRAINT outbox_operator_repairs_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  request_id uuid NOT NULL
    CONSTRAINT outbox_operator_repairs_request_id_uuidv7 CHECK (pa_is_uuid_v7(request_id)),
  household_id uuid NOT NULL,
  outbox_event_id uuid NOT NULL,
  consumer_name text NOT NULL
    CHECK (consumer_name ~ '^[a-z][a-z0-9_.-]{0,127}$'),
  queue_name text NOT NULL
    CHECK (queue_name ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  event_name text NOT NULL
    CHECK (event_name ~ '^[a-z][a-z0-9_.-]{2,127}\.v[1-9][0-9]*$'),
  actor_kind text NOT NULL CHECK (actor_kind = 'system'),
  actor_reference text NOT NULL CHECK (actor_reference = 'system:recovery-worker'),
  reason_code text NOT NULL
    CHECK (reason_code IN ('CONSUMER_RECEIPT_MISSING', 'DURABLE_CONSUMER_FAILURE')),
  strategy text NOT NULL CHECK (strategy IN ('requeue_if_absent', 'terminalize')),
  status text NOT NULL
    CHECK (
      status IN (
        'prepared',
        'requeued',
        'terminalized',
        'observed_consumed',
        'observed_runnable',
        'manual_review'
      )
    ),
  observed_queue_state text
    CHECK (
      observed_queue_state IS NULL
      OR observed_queue_state IN (
        'absent',
        'waiting',
        'delayed',
        'active',
        'completed',
        'failed',
        'not_inspected',
        'unknown'
      )
    ),
  repair_owner text NOT NULL CHECK (repair_owner = 'system:recovery-worker'),
  repair_token text CHECK (repair_token IS NULL OR repair_token ~ '^[a-f0-9]{64}$'),
  lease_ms integer NOT NULL CHECK (lease_ms BETWEEN 10000 AND 900000),
  repair_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  CONSTRAINT outbox_operator_repairs_request_unique UNIQUE (request_id),
  CONSTRAINT outbox_operator_repairs_event_fk
    FOREIGN KEY (household_id, outbox_event_id)
    REFERENCES outbox_events (household_id, id)
    ON DELETE CASCADE,
  CONSTRAINT outbox_operator_repairs_lease_state_check
    CHECK (
      (
        status = 'prepared'
        AND observed_queue_state IS NULL
        AND repair_owner IS NOT NULL
        AND repair_token IS NOT NULL
        AND repair_expires_at IS NOT NULL
        AND completed_at IS NULL
      )
      OR
      (
        status <> 'prepared'
        AND observed_queue_state IS NOT NULL
        AND repair_owner IS NOT NULL
        AND repair_token IS NOT NULL
        AND repair_expires_at IS NULL
        AND completed_at IS NOT NULL
      )
    ),
  CONSTRAINT outbox_operator_repairs_time_check
    CHECK (
      created_at <= updated_at
      AND (completed_at IS NULL OR created_at <= completed_at)
      AND (repair_expires_at IS NULL OR created_at < repair_expires_at)
    )
);

CREATE UNIQUE INDEX outbox_operator_repairs_active_idx
  ON outbox_operator_repairs (household_id, outbox_event_id, consumer_name)
  WHERE status = 'prepared';

CREATE INDEX outbox_operator_repairs_service_idx
  ON outbox_operator_repairs (status, repair_expires_at, created_at, id);

REVOKE ALL ON TABLE outbox_operator_repairs FROM PUBLIC;

COMMIT;
