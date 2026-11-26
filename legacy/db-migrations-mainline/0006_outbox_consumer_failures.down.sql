BEGIN;

-- A downgrade has nowhere equivalent to preserve per-consumer terminal state.
-- Refuse it until an operator has explicitly repaired or exported every row.
LOCK TABLE outbox_consumer_failures IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM outbox_consumer_failures) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'cannot downgrade while durable outbox consumer failures exist';
  END IF;
END;
$$;

DROP INDEX IF EXISTS outbox_consumer_failure_operator_idx;
DROP TABLE IF EXISTS outbox_consumer_failures;

COMMIT;
