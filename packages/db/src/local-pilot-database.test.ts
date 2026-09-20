import { describe, expect, it, vi } from 'vitest';
import type { QueryResult, QueryResultRow } from 'pg';

import type {
  IsolatedPrincipalTransactionPort,
  PrincipalTransactionScope,
  Queryable,
} from './index.js';
import {
  applyLocalPilotSqlMigrations,
  assertLocalPilotIssuerContract,
  assertLocalPilotRuntimeContract,
  LocalPilotIssuerAttestationError,
  LocalPilotMigrationError,
  LocalPilotPrincipalTransactionPort,
  LocalPilotProvisioningError,
  LocalPilotRuntimeAttestationError,
  provisionLocalPilotHousehold,
} from './local-pilot-database.js';
import type { MigrationClient, MigrationConnectionProvider } from './sql-migrations.js';

const COORDINATES = Object.freeze({
  issuerRole: 'pilot_issuer_test',
  maintenanceRole: 'pilot_maintenance_test',
  runtimeRole: 'pilot_runtime_test',
  schemaName: 'pilot_schema_test',
});
const PRINCIPAL = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000001',
  memberId: '00000000-0000-7000-8000-000000000011',
});
const PROVISIONING = Object.freeze({
  householdId: '00000000-0000-7000-8000-000000000021',
  husbandMemberId: '00000000-0000-7000-8000-000000000022',
  wifeMemberId: '00000000-0000-7000-8000-000000000023',
});

describe('standalone local-pilot database primitives', () => {
  it('binds the one migration client before lock/ledger SQL and destroys it after cleanup', async () => {
    const client = new RecordingMigrationClient();
    const { connect, provider } = providerFor(client);

    await expect(applyLocalPilotSqlMigrations(provider, COORDINATES)).resolves.toEqual([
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
    ]);

    expect(connect).toHaveBeenCalledOnce();
    expect(client.commands[0]?.text).toContain("set_config('search_path'");
    expect(client.commands[0]?.values).toEqual([
      COORDINATES.schemaName,
      COORDINATES.runtimeRole,
      COORDINATES.issuerRole,
      COORDINATES.maintenanceRole,
    ]);
    expect(client.commands[1]?.text).toContain('exact_path');
    expect(client.commands[1]?.text).toContain('database.datdba = migration.oid');
    expect(client.commands[1]?.text).toContain('pg_catalog.pg_auth_members AS membership');
    expect(client.commands[1]?.text).toContain('migration.oid');
    expect(client.commands[1]?.text).not.toContain('membership.admin_option');
    expect(client.commands[1]?.text).not.toContain('membership.inherit_option');
    expect(client.commands[1]?.text).not.toContain('membership.set_option');
    expect(client.commands[2]?.text).toContain('pg_advisory_lock');
    expect(
      client.commands.findIndex(({ text }) => text.includes('CREATE TABLE IF NOT EXISTS')),
    ).toBe(4);
    expect(
      client.commands.some(({ text }) => text.includes('CREATE TABLE local_pilot_turns')),
    ).toBe(true);
    const conversationMigration = client.commands.find(({ text }) =>
      text.includes('CREATE TABLE local_pilot_conversations'),
    )?.text;
    expect(conversationMigration).toContain('local_pilot_turns_legacy_singleton_check');
    expect(conversationMigration).toContain(
      "feedback IS NOT NULL\n        AND feedback = 'helpful'",
    );
    expect(conversationMigration).toContain(
      "feedback IS NOT NULL\n        AND feedback = 'not_helpful'",
    );
    const lifecycleMigration = client.commands.find(({ text }) =>
      text.includes('pa_local_pilot_child_profile_transition_guard'),
    )?.text;
    expect(lifecycleMigration).toContain('child_profile_version_used');
    expect(lifecycleMigration).toContain("retirement_reason = 'legacy_superseded'");
    const conversationRowLockMigration = client.commands.find(({ text }) =>
      text.includes('$grant_conversation_row_lock_privilege$'),
    )?.text;
    expect(conversationRowLockMigration).toContain('local_pilot_conversations');
    const asq3Migration = client.commands.find(({ text }) =>
      text.includes('CREATE TABLE local_pilot_asq3_reports'),
    )?.text;
    expect(asq3Migration).toContain('pa_local_pilot_asq3_report_transition_guard');
    const guidedWorkflowMigration = client.commands.find(({ text }) =>
      text.includes('$asq3_guided_workflow_contract$'),
    )?.text;
    expect(guidedWorkflowMigration).toContain('local_pilot_asq3_reports_draft_edit');
    expect(client.commands.slice(-6).map(({ text }) => text)).toEqual([
      'RESET app.local_pilot_issuer_role',
      'RESET app.local_pilot_maintenance_role',
      'RESET app.local_pilot_runtime_role',
      'RESET app.local_pilot_schema',
      "SELECT pg_catalog.set_config('search_path', 'pg_catalog', false)",
      expect.stringContaining('coordinates_cleared'),
    ]);
    expect(client.releases).toHaveLength(1);
    expect(client.releases[0]).toBeInstanceOf(Error);
  });

  it('rejects invalid coordinates before connection and redacts bind failures', async () => {
    const client = new RecordingMigrationClient();
    const { connect, provider } = providerFor(client);

    await expect(
      applyLocalPilotSqlMigrations(provider, {
        issuerRole: COORDINATES.issuerRole,
        maintenanceRole: COORDINATES.maintenanceRole,
        runtimeRole: 'Unsafe-Role',
        schemaName: COORDINATES.schemaName,
      }),
    ).rejects.toEqual(new LocalPilotMigrationError());
    expect(connect).not.toHaveBeenCalled();

    client.bindsExactly = false;
    await expect(applyLocalPilotSqlMigrations(providerFor(client), COORDINATES)).rejects.toEqual(
      new LocalPilotMigrationError(),
    );
    expect(client.commands.some(({ text }) => text.includes('CREATE TABLE IF NOT EXISTS'))).toBe(
      false,
    );
    expect(client.commands.some(({ text }) => text.includes('pg_advisory_lock'))).toBe(false);
    expect(client.releases.at(-1)).toBeInstanceOf(Error);
  });

  it('accepts only one exact runtime-attestation row and exposes no catalog detail', async () => {
    const passing = queryableReturning([{ contract_ok: true }]);
    await expect(
      assertLocalPilotRuntimeContract(passing.database, COORDINATES),
    ).resolves.toBeUndefined();
    expect(passing.query).toHaveBeenCalledWith(
      expect.stringContaining("routine.proparallel = 's'"),
      [
        COORDINATES.runtimeRole,
        COORDINATES.schemaName,
        expect.stringContaining('local_pilot_households.id'),
        expect.stringContaining('pa_local_pilot_current_member_id()'),
        expect.stringContaining("visibility = 'member_private'::text"),
        expect.stringContaining("current_setting('app.household_id'"),
        expect.stringContaining("current_setting('app.member_id'"),
        expect.stringContaining('request_ciphertext'),
        expect.stringContaining('local_pilot_turns_request_ciphertext_check'),
        expect.stringContaining('local_pilot_turns_member_created_idx'),
        expect.stringContaining('CURRENT_USER = SESSION_USER'),
        expect.stringContaining("relationship = ANY (ARRAY['husband'::text, 'wife'::text])"),
        true,
        COORDINATES.issuerRole,
        expect.stringContaining('pa_local_pilot_issue_login_proof'),
        expect.stringContaining('pa_local_pilot_consume_login_proof'),
        true,
        expect.stringContaining('pa_local_pilot_request_household_deletion'),
        expect.stringContaining('deletion receipt is immutable'),
        expect.stringContaining('stop-use transition is invalid'),
        COORDINATES.maintenanceRole,
        true,
        expect.stringMatching(/^[a-f0-9]{64}$/u),
        expect.stringContaining('purge receipt is immutable'),
        true,
        expect.stringContaining('local_pilot_child_profile_revisions.household_id'),
        expect.stringContaining('created_by_member_id = pa_local_pilot_current_member_id()'),
        expect.stringContaining("status = 'draft'::text"),
        expect.stringContaining("status = 'superseded'::text"),
        expect.stringContaining("member.relationship = 'wife'::text"),
        expect.stringContaining("member.relationship = 'wife'::text"),
        true,
        expect.stringContaining('local_pilot_conversations conversation'),
        expect.stringContaining('local_pilot_conversations.household_id'),
        expect.stringContaining("provider_id = 'legacy'::text"),
        expect.stringContaining('local_pilot_turns.household_id'),
        true,
        expect.stringContaining('invalid child profile transition'),
        true,
        true,
        expect.stringContaining('invalid structured document transition'),
        expect.stringContaining('local_pilot_asq3_reports.household_id'),
        expect.stringContaining('created_by_member_id = pa_local_pilot_current_member_id()'),
        expect.stringContaining("status = 'draft'::text"),
        expect.stringContaining("retirement_reason = 'discarded_draft'::text"),
        expect.stringContaining("member.relationship = 'wife'::text"),
        expect.stringContaining("retirement_reason = 'deactivated_confirmed'::text"),
        true,
        expect.stringContaining("status = 'draft'::text"),
        expect.stringContaining('confirmed_by_member_id IS NULL'),
        true,
      ],
    );
    const attestationCall = passing.query.mock.calls[0] as unknown as readonly [
      string,
      readonly unknown[],
    ];
    const attestationSql = attestationCall[0];
    expect(attestationSql).toContain('pg_catalog.pg_attribute');
    expect(attestationSql).toContain('logical_attribute.attnum <= attribute.attnum');
    expect(attestationSql).toContain('pg_catalog.pg_constraint');
    expect(attestationSql).toContain('pg_catalog.pg_index');
    expect(attestationSql).toContain('relation.relpersistence');
    expect(attestationSql).toContain('pg_catalog.pg_rewrite');
    expect(attestationSql).toContain('pg_catalog.pg_inherits');
    expect(attestationSql).toContain('owner_role AS');
    expect(attestationSql).toContain('owner.oid = database.datdba');
    expect(attestationSql).toContain('owner.rolcanlogin');
    expect(attestationSql).toContain('pg_catalog.pg_auth_members AS membership');
    expect(attestationSql).toContain('pg_catalog.pg_db_role_setting AS role_setting');
    expect(attestationSql).toContain('schema.nspowner');
    expect(attestationSql).toContain('database.datdba');
    expect(attestationSql).not.toContain('membership.admin_option');
    expect(attestationSql).not.toContain('membership.inherit_option');
    expect(attestationSql).not.toContain('membership.set_option');
    expect(attestationSql).toContain('local_pilot_households_proof_authority_select');
    expect(attestationSql).toContain('local_pilot_login_proofs_consume_update');
    expect(attestationSql).toContain('local_pilot_child_profiles_household_select');
    expect(attestationSql).toContain('local_pilot_child_profiles_wife_confirm');
    expect(attestationSql).toContain('local_pilot_conversations_self_insert');
    expect(attestationSql).toContain('local_pilot_conversations_self_lock');
    expect(attestationSql).toContain('local_pilot_turns_self_feedback');
    expect(attestationSql).toContain('$39::boolean');
    expect(attestationSql).toContain('$40::boolean');
    expect(attestationSql).toContain('local_pilot_asq3_reports_household_select');
    expect(attestationSql).toContain('local_pilot_asq3_reports_draft_edit');
    expect(attestationSql).toContain('$48::boolean');
    expect(attestationSql).toContain('$51::boolean');
    expect(attestationSql).toContain('pg_get_expr(policy.polwithcheck');
    expect(String(attestationCall[1][14])).toContain(
      "p_issued_at < issuance_time_value - interval '30 seconds'",
    );
    const deletionFunctionBody = String(attestationCall[1][17]);
    expect(deletionFunctionBody).toContain('GET DIAGNOSTICS affected_rows = ROW_COUNT');
    expect(deletionFunctionBody).toContain('IF affected_rows <> 1 THEN');
    expect(deletionFunctionBody).toContain('transitioned_epoch := 1');
    expect(deletionFunctionBody).not.toContain('RETURNING household.stop_use_epoch');

    const failing = queryableReturning([{ contract_ok: false }]);
    await expect(assertLocalPilotRuntimeContract(failing.database, COORDINATES)).rejects.toEqual(
      new LocalPilotRuntimeAttestationError(),
    );

    const driverFailure = { query: vi.fn().mockRejectedValue(new Error('secret-host detail')) };
    const error = await assertLocalPilotRuntimeContract(driverFailure, COORDINATES).catch(
      (failure: unknown) => failure,
    );
    expect(error).toEqual(new LocalPilotRuntimeAttestationError());
    expect(JSON.stringify(error)).not.toContain('secret-host');
  });

  it('attests the exact issuer catalog before its direct identity', async () => {
    const query = vi
      .fn()
      .mockResolvedValueOnce(result([{ contract_ok: true }]))
      .mockResolvedValueOnce(result([{ identity_ok: true }]));

    await expect(assertLocalPilotIssuerContract({ query }, COORDINATES)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining([COORDINATES.runtimeRole, COORDINATES.issuerRole]),
    );
    expect(query.mock.calls[1]?.[1]).toEqual([COORDINATES.issuerRole, COORDINATES.schemaName]);

    const failedIdentity = vi
      .fn()
      .mockResolvedValueOnce(result([{ contract_ok: true }]))
      .mockResolvedValueOnce(result([{ identity_ok: false }]));
    await expect(
      assertLocalPilotIssuerContract({ query: failedIdentity }, COORDINATES),
    ).rejects.toEqual(new LocalPilotIssuerAttestationError());
  });

  it('checks the same isolated principal transaction before invoking business SQL', async () => {
    const underlying = new RecordingIsolatedPrincipalPort(true);
    const transactions = new LocalPilotPrincipalTransactionPort(underlying, COORDINATES);
    const operation = vi.fn(async (database: Queryable) => {
      await database.query('SELECT local_pilot_business_read()');
      return 'ok';
    });

    await expect(transactions.withPrincipalTransaction(PRINCIPAL, operation)).resolves.toBe('ok');
    expect(underlying.scopes).toEqual([PRINCIPAL]);
    expect(underlying.queries[0]).toMatchObject({
      values: [
        COORDINATES.runtimeRole,
        COORDINATES.schemaName,
        PRINCIPAL.householdId,
        PRINCIPAL.memberId,
      ],
    });
    expect(underlying.queries[0]?.text).toContain('current_user = session_user');
    expect(underlying.queries[1]?.text).toBe('SELECT local_pilot_business_read()');
    expect(operation).toHaveBeenCalledOnce();
  });

  it('never invokes principal business code when the same-session check fails', async () => {
    const underlying = new RecordingIsolatedPrincipalPort(false);
    const transactions = new LocalPilotPrincipalTransactionPort(underlying, COORDINATES);
    const operation = vi.fn();

    await expect(transactions.withPrincipalTransaction(PRINCIPAL, operation)).rejects.toEqual(
      new LocalPilotRuntimeAttestationError(),
    );
    expect(operation).not.toHaveBeenCalled();
  });

  it('rejects a principal port that does not promise one-shot physical connections', () => {
    expect(
      () =>
        new LocalPilotPrincipalTransactionPort(
          {
            connectionDisposition: 'reuse',
            withPrincipalTransaction: vi.fn(),
          } as unknown as IsolatedPrincipalTransactionPort,
          COORDINATES,
        ),
    ).toThrow(new LocalPilotRuntimeAttestationError());
  });

  it.each([
    ['missing runtime role', { bootstrapRowPresent: false }],
    ['unsafe runtime role', { runtimeRoleSafe: false }],
    ['unexpected schema object', { emptySchema: false, installedContract: false }],
  ] as const)('rejects %s before advisory lock or ledger mutation', async (_label, state) => {
    const client = new RecordingMigrationClient();
    Object.assign(client, state);

    await expect(applyLocalPilotSqlMigrations(providerFor(client), COORDINATES)).rejects.toEqual(
      new LocalPilotMigrationError(),
    );
    expect(client.commands.some(({ text }) => text.includes('pg_advisory_lock'))).toBe(false);
    expect(client.commands.some(({ text }) => text.includes('CREATE TABLE IF NOT EXISTS'))).toBe(
      false,
    );
    expect(client.releases).toEqual([expect.any(Error)]);
  });

  it('accepts an exact ledger-only bootstrap state without an unlocked catalog fallback', async () => {
    const client = new RecordingMigrationClient();
    client.emptySchema = false;
    client.ledgerOnlySchema = true;

    await expect(applyLocalPilotSqlMigrations(providerFor(client), COORDINATES)).resolves.toEqual([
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
    ]);
    expect(client.commands[2]?.text).toContain('pg_advisory_lock');
  });

  it('requires an exact installed-catalog proof before locking a populated schema', async () => {
    const client = new RecordingMigrationClient();
    client.emptySchema = false;

    await expect(applyLocalPilotSqlMigrations(providerFor(client), COORDINATES)).resolves.toEqual([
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
    ]);
    expect(client.commands[2]?.text).toContain('AS contract_ok');
    expect(client.commands[3]?.text).toContain('AS ledger_ok');
    expect(client.commands[4]?.text).toContain('pg_advisory_lock');
  });

  it('admits only the exact stop-use predecessor plus its two-row ledger for an upgrade bind', async () => {
    const client = new RecordingMigrationClient();
    client.emptySchema = false;
    client.installedContractResults.push(
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    );

    await expect(
      provisionLocalPilotHousehold(providerFor(client), COORDINATES, PROVISIONING),
    ).resolves.toEqual({ state: 'created', ...PROVISIONING });

    const catalogCalls = client.commands.filter(({ text }) => text.includes('AS contract_ok'));
    expect(catalogCalls[0]?.values?.[24]).toBe(true);
    expect(catalogCalls[0]?.values?.[31]).toBe(true);
    expect(catalogCalls[0]?.values?.[36]).toBe(true);
    expect(catalogCalls[0]?.values?.[38]).toBe(true);
    expect(catalogCalls[0]?.values?.[39]).toBe(true);
    expect(catalogCalls[0]?.values?.[47]).toBe(true);
    expect(catalogCalls[1]?.values?.[24]).toBe(true);
    expect(catalogCalls[1]?.values?.[31]).toBe(true);
    expect(catalogCalls[1]?.values?.[36]).toBe(true);
    expect(catalogCalls[1]?.values?.[38]).toBe(true);
    expect(catalogCalls[1]?.values?.[39]).toBe(true);
    expect(catalogCalls[1]?.values?.[47]).toBe(true);
    expect(catalogCalls[2]?.values?.[24]).toBe(true);
    expect(catalogCalls[2]?.values?.[31]).toBe(true);
    expect(catalogCalls[2]?.values?.[36]).toBe(true);
    expect(catalogCalls[2]?.values?.[38]).toBe(true);
    expect(catalogCalls[2]?.values?.[39]).toBe(true);
    expect(catalogCalls[2]?.values?.[47]).toBe(false);
    expect(catalogCalls[3]?.values?.[24]).toBe(true);
    expect(catalogCalls[3]?.values?.[31]).toBe(true);
    expect(catalogCalls[3]?.values?.[36]).toBe(true);
    expect(catalogCalls[3]?.values?.[38]).toBe(true);
    expect(catalogCalls[3]?.values?.[39]).toBe(false);
    expect(catalogCalls[4]?.values?.[24]).toBe(true);
    expect(catalogCalls[4]?.values?.[31]).toBe(true);
    expect(catalogCalls[4]?.values?.[36]).toBe(true);
    expect(catalogCalls[4]?.values?.[38]).toBe(false);
    expect(catalogCalls[5]?.values?.[24]).toBe(true);
    expect(catalogCalls[5]?.values?.[31]).toBe(true);
    expect(catalogCalls[5]?.values?.[36]).toBe(false);
    expect(catalogCalls[6]?.values?.[24]).toBe(true);
    expect(catalogCalls[6]?.values?.[31]).toBe(false);
    expect(catalogCalls[7]?.values?.[21]).toBe(true);
    expect(catalogCalls[7]?.values?.[24]).toBe(false);
    expect(catalogCalls[8]?.values?.[16]).toBe(true);
    expect(catalogCalls[8]?.values?.[21]).toBe(false);
    expect(
      client.commands.some(
        ({ text, values }) =>
          text.includes('AS ledger_ok') && String(values?.[0]).includes('0001_'),
      ),
    ).toBe(true);
  });

  it('provisions exactly one fixed spouse pair on a locked one-shot migrator connection', async () => {
    const client = new RecordingMigrationClient();
    const { connect, provider } = providerFor(client);

    await expect(
      provisionLocalPilotHousehold(provider, COORDINATES, PROVISIONING),
    ).resolves.toEqual({ state: 'created', ...PROVISIONING });

    expect(connect).toHaveBeenCalledOnce();
    const statements = client.commands.map(({ text }) => text);
    const begin = statements.indexOf('BEGIN ISOLATION LEVEL SERIALIZABLE');
    const advisoryLock = statements.findIndex((text) => text.includes('pg_advisory_xact_lock'));
    const tableLock = statements.findIndex((text) => text.startsWith('LOCK TABLE'));
    const emptyCheck = statements.findIndex((text) => text.includes('AS empty_boundary'));
    const householdInsert = statements.findIndex((text) =>
      text.startsWith('INSERT INTO local_pilot_households'),
    );
    const memberInsert = statements.findIndex((text) =>
      text.startsWith('INSERT INTO local_pilot_members'),
    );
    const exactCheck = statements.findIndex((text) => text.includes('AS exact_authority'));
    const commit = statements.indexOf('COMMIT');
    expect([
      begin,
      advisoryLock,
      tableLock,
      emptyCheck,
      householdInsert,
      memberInsert,
      exactCheck,
      commit,
    ]).toEqual(
      [
        ...new Set([
          begin,
          advisoryLock,
          tableLock,
          emptyCheck,
          householdInsert,
          memberInsert,
          exactCheck,
          commit,
        ]),
      ].toSorted((left, right) => left - right),
    );
    expect(statements.filter((text) => text.startsWith('ALTER TABLE'))).toHaveLength(36);
    expect(statements.some((text) => text.startsWith('INSERT INTO local_pilot_turns'))).toBe(false);
    expect(client.releases).toEqual([expect.any(Error)]);
  });

  it('rejects malformed spouse coordinates before acquiring a migrator connection', async () => {
    const client = new RecordingMigrationClient();
    const { connect, provider } = providerFor(client);

    await expect(
      provisionLocalPilotHousehold(provider, COORDINATES, {
        ...PROVISIONING,
        wifeMemberId: PROVISIONING.husbandMemberId,
      }),
    ).rejects.toEqual(new LocalPilotProvisioningError());
    expect(connect).not.toHaveBeenCalled();
  });

  it('rejects accessor and symbol-bearing descriptors without invoking them or connecting', async () => {
    const getter = vi.fn(() => PROVISIONING.householdId);
    const descriptor = Object.defineProperties(
      { husbandMemberId: PROVISIONING.husbandMemberId, wifeMemberId: PROVISIONING.wifeMemberId },
      {
        householdId: { enumerable: true, get: getter },
        [Symbol('hidden')]: { enumerable: false, value: 'unexpected' },
      },
    );
    const client = new RecordingMigrationClient();
    const { connect, provider } = providerFor(client);

    await expect(
      provisionLocalPilotHousehold(
        provider,
        COORDINATES,
        descriptor as unknown as typeof PROVISIONING,
      ),
    ).rejects.toEqual(new LocalPilotProvisioningError());
    expect(getter).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('rolls back without inserting or disclosing IDs when the pilot database is non-empty', async () => {
    const client = new RecordingMigrationClient();
    client.emptyAuthority = false;

    const failure = await provisionLocalPilotHousehold(
      providerFor(client),
      COORDINATES,
      PROVISIONING,
    ).catch((error: unknown) => error);

    expect(failure).toEqual(new LocalPilotProvisioningError());
    expect(client.commands.some(({ text }) => text.startsWith('INSERT INTO'))).toBe(false);
    expect(client.commands.at(-1)?.text).toBe('ROLLBACK');
    expect(client.releases).toEqual([expect.any(Error)]);
    for (const id of Object.values(PROVISIONING)) {
      expect(String(failure)).not.toContain(id);
      expect(JSON.stringify(failure)).not.toContain(id);
    }
  });

  it('rejects an extra user schema before changing FORCE RLS or inserting authority', async () => {
    const client = new RecordingMigrationClient();
    client.independentBoundary = false;

    await expect(
      provisionLocalPilotHousehold(providerFor(client), COORDINATES, PROVISIONING),
    ).rejects.toEqual(new LocalPilotProvisioningError());
    expect(client.commands.some(({ text }) => text.startsWith('ALTER TABLE'))).toBe(false);
    expect(client.commands.some(({ text }) => text.startsWith('INSERT INTO'))).toBe(false);
    expect(client.commands.at(-1)?.text).toBe('ROLLBACK');
  });

  it('rejects a missing or checksum-drifted pilot ledger before opening a transaction', async () => {
    const client = new RecordingMigrationClient();
    client.exactPilotLedger = false;

    await expect(
      provisionLocalPilotHousehold(providerFor(client), COORDINATES, PROVISIONING),
    ).rejects.toEqual(new LocalPilotProvisioningError());
    expect(client.commands.some(({ text }) => text.startsWith('BEGIN ISOLATION'))).toBe(false);
    expect(client.commands.some(({ text }) => text.startsWith('INSERT INTO'))).toBe(false);
    expect(client.releases).toEqual([expect.any(Error)]);
  });
});

class RecordingMigrationClient implements MigrationClient {
  readonly commands: Array<{ text: string; values?: readonly unknown[] }> = [];
  readonly releases: Array<Error | boolean | undefined> = [];
  bootstrapRowPresent = true;
  bindsExactly = true;
  emptySchema = true;
  installedContract = true;
  readonly installedContractResults: boolean[] = [];
  independentBoundary = true;
  emptyAuthority = true;
  exactAuthority = true;
  exactPilotLedger = true;
  ledgerOnlySchema = false;
  runtimeRoleSafe = true;

  async query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>> {
    const normalized = text.trim();
    this.commands.push(values === undefined ? { text: normalized } : { text: normalized, values });
    if (normalized.includes('AS exact_path')) {
      if (!this.bootstrapRowPresent) return result<R>([]);
      return result([
        {
          empty_schema_ok: this.emptySchema,
          exact_path: this.bindsExactly,
          exact_role: this.bindsExactly,
          exact_schema: this.bindsExactly,
          ledger_only_schema_ok: this.ledgerOnlySchema,
          migration_role_ok: this.bindsExactly,
          runtime_role_ok: this.runtimeRoleSafe,
          issuer_role_ok: this.runtimeRoleSafe,
          maintenance_role_ok: this.runtimeRoleSafe,
        },
      ]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('AS contract_ok')) {
      return result([
        { contract_ok: this.installedContractResults.shift() ?? this.installedContract },
      ]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('AS boundary_ok')) {
      return result([{ boundary_ok: this.independentBoundary }]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('AS ledger_ok')) {
      return result([{ ledger_ok: this.exactPilotLedger }]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('AS empty_boundary')) {
      return result([{ empty_boundary: this.emptyAuthority }]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('AS exact_authority')) {
      return result([{ exact_authority: this.exactAuthority }]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('pg_advisory_unlock')) {
      return result([{ unlocked: true }]) as unknown as QueryResult<R>;
    }
    if (normalized.includes('SELECT name, checksum, applied_at')) {
      return result<R>([]);
    }
    if (normalized.includes('AS coordinates_cleared')) {
      return result([
        { coordinates_cleared: true, neutral_search_path: true },
      ]) as unknown as QueryResult<R>;
    }
    if (normalized.startsWith('INSERT INTO local_pilot_households')) {
      return { ...result<R>([]), command: 'INSERT', rowCount: 1 };
    }
    if (normalized.startsWith('INSERT INTO local_pilot_members')) {
      return { ...result<R>([]), command: 'INSERT', rowCount: 2 };
    }
    const command = normalized.split(/\s/u)[0]?.toUpperCase() ?? 'SELECT';
    return { ...result<R>([]), command };
  }

  release(error?: Error | boolean): void {
    this.releases.push(error);
  }
}

class RecordingIsolatedPrincipalPort implements IsolatedPrincipalTransactionPort {
  readonly connectionDisposition = 'destroy' as const;
  readonly queries: Array<{ text: string; values?: readonly unknown[] }> = [];
  readonly scopes: PrincipalTransactionScope[] = [];

  constructor(private readonly validSession: boolean) {}

  async withPrincipalTransaction<T>(
    scope: PrincipalTransactionScope,
    operation: (client: Queryable) => Promise<T>,
  ): Promise<T> {
    this.scopes.push(scope);
    return await operation({
      query: async <R extends QueryResultRow = QueryResultRow>(
        text: string,
        values?: readonly unknown[],
      ): Promise<QueryResult<R>> => {
        this.queries.push(values === undefined ? { text } : { text, values });
        if (text.includes('AS contract_ok')) {
          return result([{ contract_ok: this.validSession }]) as unknown as QueryResult<R>;
        }
        return result<R>([]);
      },
    });
  }
}

function providerFor(client: MigrationClient): {
  connect: ReturnType<typeof vi.fn>;
  provider: MigrationConnectionProvider;
} {
  const connect = vi.fn().mockResolvedValue(client);
  return { connect, provider: { connect } };
}

function queryableReturning(rows: QueryResultRow[]): {
  database: Queryable;
  query: ReturnType<typeof vi.fn>;
} {
  const query = vi.fn().mockResolvedValue(result(rows));
  return { database: { query }, query };
}

function result<R extends QueryResultRow>(rows: R[]): QueryResult<R> {
  return {
    command: 'SELECT',
    rowCount: rows.length,
    oid: 0,
    fields: [],
    rows,
  };
}
