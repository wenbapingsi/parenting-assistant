BEGIN;

DO $preflight$
BEGIN
  IF current_user <> session_user
    OR pg_catalog.current_setting('role') <> 'none'
    OR pg_catalog.current_schemas(false)::text[] IS DISTINCT FROM
       ARRAY[pg_catalog.current_setting('app.local_pilot_schema')]
    OR (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname = current_schema())
       IS DISTINCT FROM current_user::pg_catalog.regrole
    OR (SELECT pg_catalog.array_agg(name ORDER BY name) FROM schema_migrations)
       IS DISTINCT FROM ARRAY[
         '0001_local_pilot_rls_contract.up.sql',
         '0002_local_pilot_deletion_stop_use.up.sql',
         '0003_local_pilot_purge_restore.up.sql',
         '0004_local_pilot_child_profiles.up.sql',
         '0005_local_pilot_conversations.up.sql',
         '0006_local_pilot_child_profile_lifecycle.up.sql',
         '0007_local_pilot_conversation_row_lock_privilege.up.sql',
         '0008_local_pilot_asq3_reports.up.sql',
         '0009_local_pilot_asq3_guided_workflow.up.sql',
         '0010_local_pilot_structured_document_kinds.up.sql',
         '0011_local_pilot_asq3_report_deletion.up.sql',
         '0012_local_pilot_child_toys_and_books.up.sql',
         '0013_local_pilot_child_resource_owner_privileges.up.sql',
         '0014_local_pilot_health_exam_deletion.up.sql',
         '0015_local_pilot_presentation_failure_code.up.sql',
         '0016_local_pilot_child_growth_journals.up.sql',
         '0017_local_pilot_structured_document_lineage.up.sql',
         '0018_local_pilot_review_work_items.up.sql',
         '0019_local_pilot_member_authority.up.sql'
       ]::text[] THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'report authority migration requires exact prior schema';
  END IF;
END;
$preflight$;

LOCK TABLE local_pilot_asq3_reports IN ACCESS EXCLUSIVE MODE;

-- Preserve the immutable lineage and version checks from 0017.
DO $guards$
DECLARE
  definition text;
  edit record;
BEGIN
  definition := pg_catalog.pg_get_functiondef('pa_local_pilot_asq3_report_transition_guard()'::regprocedure);
  FOR edit IN SELECT * FROM (VALUES
      ($value$actor_is_wife boolean;$value$, $value$actor_role text;$value$),
      ($value$SELECT member.relationship = 'wife'
  INTO actor_is_wife$value$, $value$SELECT member.role
  INTO actor_role$value$),
      ($value$actor_is_wife IS DISTINCT FROM true$value$, $value$(actor_role IS NULL OR actor_role NOT IN ('primary_guardian', 'co_guardian'))$value$),
      ($value$OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'$value$, $value$OR actor_role IS DISTINCT FROM 'primary_guardian'
      OR NEW.retirement_reason IS DISTINCT FROM 'discarded_draft'$value$)
    ) AS fields(previous, replacement)
  LOOP
    IF pg_catalog.strpos(definition, edit.previous) = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'unexpected prior report guard';
    END IF;
    definition := pg_catalog.replace(definition, edit.previous, edit.replacement);
  END LOOP;
  EXECUTE definition;
  definition := pg_catalog.pg_get_functiondef('pa_local_pilot_structured_document_lineage_guard()'::regprocedure);
  FOR edit IN SELECT * FROM (VALUES
      ($value$parent_report local_pilot_asq3_reports%ROWTYPE;$value$, $value$parent_report record;$value$),
      ($value$SELECT parent.*$value$, $value$SELECT parent.status, parent.is_current, parent.document_type, parent.schema_id, parent.lineage_root_id$value$)
    ) AS fields(previous, replacement)
  LOOP
    IF pg_catalog.strpos(definition, edit.previous) = 0 THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'unexpected prior report guard';
    END IF;
    definition := pg_catalog.replace(definition, edit.previous, edit.replacement);
  END LOOP;
  EXECUTE definition;
END;
$guards$;

-- Replace only the actor predicate; keep each document type, status and family check.
DO $policies$
DECLARE
  item record;
  predicate text;
  check_predicate text;
BEGIN
  FOR item IN SELECT * FROM (VALUES
      ('local_pilot_asq3_reports_wife_lifecycle', 'local_pilot_asq3_reports_guardian_lifecycle', 'w', $value$member.relationship = 'wife'::text$value$, $value$member.role = ANY (ARRAY['primary_guardian'::text, 'co_guardian'::text])$value$),
      ('local_pilot_asq3_reports_wife_delete', 'local_pilot_asq3_reports_primary_delete', 'd', $value$member.relationship = 'wife'::text$value$, $value$member.role = 'primary_guardian'::text$value$),
      ('local_pilot_health_exams_wife_delete', 'local_pilot_health_exams_primary_delete', 'd', $value$member.relationship = 'wife'::text$value$, $value$member.role = 'primary_guardian'::text$value$),
      ('local_pilot_asq3_reports_draft_discard', 'local_pilot_asq3_reports_draft_discard', 'w', $value$(member.status = 'active'::text)$value$, $value$((member.role = 'primary_guardian'::text) AND (member.status = 'active'::text))$value$)
    ) AS changes(old_name, new_name, command, previous, replacement)
  LOOP
    SELECT pg_catalog.pg_get_expr(p.polqual, p.polrelid),
           pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid)
    INTO STRICT predicate, check_predicate
    FROM pg_catalog.pg_policy AS p
    WHERE p.polrelid = 'local_pilot_asq3_reports'::regclass
      AND p.polname = item.old_name AND p.polcmd::text = item.command;
    IF pg_catalog.strpos(predicate, item.previous) = 0 OR
       (item.command = 'w' AND (check_predicate IS NULL OR pg_catalog.strpos(check_predicate, item.previous) = 0)) THEN
      RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'unexpected prior report policy';
    END IF;
    -- A current confirmation records its actor. Retiring a predecessor only changes is_current;
    -- the transition and deferred handoff guards keep its original evidence and require a confirmed successor.
    IF item.old_name = 'local_pilot_asq3_reports_wife_lifecycle' THEN
      IF pg_catalog.strpos(check_predicate, $attribution$(confirmed_by_member_id = pa_local_pilot_current_member_id())$attribution$) = 0 THEN
        RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'unexpected prior report attribution policy';
      END IF;
      check_predicate := pg_catalog.replace(check_predicate,
        $attribution$(confirmed_by_member_id = pa_local_pilot_current_member_id())$attribution$,
        $attribution$((is_current AND (confirmed_by_member_id = pa_local_pilot_current_member_id())) OR ((NOT is_current) AND (confirmed_by_member_id IS NOT NULL)))$attribution$);
    END IF;
    IF item.command = 'd' THEN
      predicate := pg_catalog.format(
        $rule$(%s) AND (corrects_id IS NULL OR (status = 'superseded' AND retirement_reason = 'discarded_draft' AND confirmed_at IS NULL))$rule$,
        predicate
      );
    END IF;
    EXECUTE pg_catalog.format('ALTER POLICY %I ON local_pilot_asq3_reports USING (%s)%s',
      item.old_name, pg_catalog.replace(predicate, item.previous, item.replacement),
      CASE WHEN check_predicate IS NULL THEN '' ELSE pg_catalog.format(
        ' WITH CHECK (%s)', pg_catalog.replace(check_predicate, item.previous, item.replacement)
      ) END);
    IF item.old_name <> item.new_name THEN
      EXECUTE pg_catalog.format('ALTER POLICY %I ON local_pilot_asq3_reports RENAME TO %I', item.old_name, item.new_name);
    END IF;
  END LOOP;
END;
$policies$;

DO $source$
DECLARE
  pilot_schema_name text := pg_catalog.current_schema();
  runtime_role text := pg_catalog.current_setting('app.local_pilot_runtime_role');
BEGIN
  EXECUTE pg_catalog.format(
    'REVOKE SELECT ON local_pilot_asq3_reports FROM %I', runtime_role
  );
  EXECUTE pg_catalog.format(
    'GRANT SELECT(household_id, id, version, status, report_ciphertext, source_media_type, source_byte_size, source_fingerprint, created_by_member_id, confirmed_by_member_id, retirement_reason, retired_by_member_id, created_at, updated_at, confirmed_at, retired_at, document_type, schema_id, lineage_root_id, corrects_id, revision_number, is_current) ON local_pilot_asq3_reports TO %I', runtime_role
  );
  EXECUTE pg_catalog.format($policy$
    CREATE POLICY local_pilot_reports_guardian_source ON local_pilot_asq3_reports
      FOR SELECT TO %1$I
      USING (current_user = %1$L AND session_user = %2$L
        AND household_id::text = pg_catalog.current_setting('app.household_id', true))
  $policy$, current_user, runtime_role);
  EXECUTE pg_catalog.format($ddl$
    CREATE FUNCTION %1$I.pa_local_pilot_read_report_source(p_report_id uuid, p_document_type text)
    RETURNS bytea LANGUAGE sql STABLE STRICT SECURITY DEFINER SET search_path = pg_catalog
    AS $fn$
      SELECT report.source_ciphertext
      FROM %1$I.local_pilot_asq3_reports AS report
      JOIN %1$I.local_pilot_households AS household ON household.id = report.household_id
      JOIN %1$I.local_pilot_members AS member ON member.household_id = household.id
      WHERE session_user = %2$L
        AND report.id = p_report_id AND report.document_type = p_document_type
        AND household.id::text = pg_catalog.current_setting('app.household_id', true)
        AND member.id::text = pg_catalog.current_setting('app.member_id', true)
        AND household.status = 'active' AND household.stop_use_epoch = 0
        AND member.status = 'active' AND member.revoked_at IS NULL
        AND member.role IN ('primary_guardian', 'co_guardian')
    $fn$
  $ddl$, pilot_schema_name, runtime_role);
  REVOKE ALL ON FUNCTION pa_local_pilot_read_report_source(uuid, text) FROM PUBLIC;
  EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION pa_local_pilot_read_report_source(uuid, text) TO %I', runtime_role);
END;
$source$;

DO $purge_ledger$
DECLARE
  pilot_schema_name text := pg_catalog.current_setting('app.local_pilot_schema', true);
  function_oid regprocedure;
  function_definition text;
  previous_definition text;
  old_fragment text;
  new_fragment text;
BEGIN
  function_oid := (
    pg_catalog.quote_ident(pilot_schema_name) ||
    '.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz)'
  )::regprocedure;
  EXECUTE pg_catalog.format(
    'GRANT EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) TO %I',
    pilot_schema_name, current_user
  );
  SELECT pg_catalog.pg_get_functiondef(function_oid) INTO function_definition;

  previous_definition := function_definition;
  function_definition := pg_catalog.replace(
    function_definition, 'SELECT count(*) = 19', 'SELECT count(*) = 20'
  );
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge ledger source drift';
  END IF;

  old_fragment := $$AND count(*) FILTER (
                         WHERE migration.name =
                               '0019_local_pilot_member_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  new_fragment := old_fragment || $$
                       AND count(*) FILTER (
                         WHERE migration.name =
                               '0020_local_pilot_report_authority.up.sql'
                           AND migration.checksum ~ '^[a-f0-9]{64}$'
                       ) = 1$$;
  previous_definition := function_definition;
  function_definition := pg_catalog.replace(function_definition, old_fragment, new_fragment);
  IF function_definition = previous_definition THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'local pilot purge migration source drift';
  END IF;

  EXECUTE function_definition;
  EXECUTE pg_catalog.format(
    'REVOKE EXECUTE ON FUNCTION %I.pa_local_pilot_apply_purge_watermark(uuid,uuid,uuid,uuid,bigint,bigint,bigint,timestamptz,timestamptz) FROM %I',
    pilot_schema_name, current_user
  );
END;
$purge_ledger$;

COMMIT;
