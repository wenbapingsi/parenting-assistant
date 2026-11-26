BEGIN;

-- A downgrade would discard security evidence. Serialize writers and require
-- an operator to export or expire every aggregate before removing the table.
LOCK TABLE channel_webhook_security_events IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM channel_webhook_security_events LIMIT 1) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = 'cannot downgrade while channel webhook security events exist';
  END IF;
END;
$$;

DROP INDEX IF EXISTS channel_webhook_security_events_retention_idx;
DROP TABLE IF EXISTS channel_webhook_security_events;

COMMIT;
