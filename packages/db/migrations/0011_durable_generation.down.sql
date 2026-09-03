BEGIN;

LOCK TABLE
  generation_run_sources,
  generation_attempts,
  generation_runs
IN ACCESS EXCLUSIVE MODE;

DO $migration$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS relation
    JOIN pg_catalog.pg_namespace AS namespace
      ON namespace.oid = relation.relnamespace
    WHERE namespace.nspname = current_schema()
      AND relation.relname IN (
        'generation_runs',
        'generation_attempts',
        'generation_run_sources'
      )
      AND (relation.relrowsecurity OR relation.relforcerowsecurity)
  ) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = '0011 downgrade refuses active durable generation row security';
  END IF;

  IF EXISTS (SELECT 1 FROM generation_run_sources LIMIT 1)
    OR EXISTS (SELECT 1 FROM generation_attempts LIMIT 1)
    OR EXISTS (SELECT 1 FROM generation_runs LIMIT 1) THEN
    RAISE EXCEPTION USING
      ERRCODE = '55000',
      MESSAGE = '0011 downgrade requires empty durable generation tables';
  END IF;
END;
$migration$;

DROP POLICY IF EXISTS pa_generation_run_sources_household_scope
  ON generation_run_sources;
DROP POLICY IF EXISTS pa_generation_attempts_household_scope
  ON generation_attempts;
DROP POLICY IF EXISTS pa_generation_runs_household_scope
  ON generation_runs;

DROP INDEX IF EXISTS generation_attempts_run_idx;
DROP INDEX IF EXISTS generation_runs_operator_terminal_idx;
DROP INDEX IF EXISTS generation_runs_expired_call_idx;
DROP INDEX IF EXISTS generation_runs_claim_ready_idx;

DROP TABLE IF EXISTS generation_run_sources;
DROP TABLE IF EXISTS generation_attempts;
DROP TABLE IF EXISTS generation_runs;

COMMIT;
