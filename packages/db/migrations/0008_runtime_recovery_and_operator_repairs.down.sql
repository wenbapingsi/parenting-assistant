BEGIN;

-- Downgrade cannot preserve repair attribution or the new terminal category.
-- Serialize writers and refuse until an operator has exported/resolved them.
LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE;
LOCK TABLE outbox_consumer_failures IN ACCESS EXCLUSIVE MODE;
LOCK TABLE outbox_operator_repairs IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM outbox_operator_repairs)
     OR EXISTS (
       SELECT 1
       FROM outbox_consumer_failures
       WHERE error_code = 'QUEUE_REPAIR_TERMINAL'
     )
     OR EXISTS (
       SELECT 1
       FROM outbox_events
       WHERE status = 'publishing'
         AND publisher_lease_kind = 'reconcile'
     ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'cannot downgrade while durable queue repair state exists';
  END IF;
END;
$$;

DROP INDEX IF EXISTS outbox_operator_repairs_service_idx;
DROP INDEX IF EXISTS outbox_operator_repairs_active_idx;
DROP TABLE IF EXISTS outbox_operator_repairs;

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
        'QUEUE_WORKER_ABORTED',
        'QUEUE_WORKER_STALLED'
      )
    );

DROP INDEX IF EXISTS onboarding_delivery_service_expired_lease_idx;
DROP INDEX IF EXISTS outbound_delivery_service_expired_lease_idx;
DROP INDEX IF EXISTS outbox_consumer_failure_service_repair_idx;
DROP INDEX IF EXISTS outbox_service_receipt_marker_repair_idx;
DROP INDEX IF EXISTS outbox_service_published_receipt_idx;
DROP INDEX IF EXISTS outbox_service_expired_publisher_lease_idx;
DROP INDEX IF EXISTS outbox_service_claim_ready_idx;

ALTER TABLE outbox_events
  DROP CONSTRAINT IF EXISTS outbox_events_publisher_lease_kind_check,
  DROP COLUMN IF EXISTS publisher_lease_kind;

COMMIT;
