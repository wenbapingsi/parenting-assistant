import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  upgradeLocalRealTextAlpha,
  type LocalRealTextAlphaUpgradeDependencies,
  type LocalRealTextAlphaUpgradeInput,
} from './real-text-alpha-upgrade.js';

const ADMIN_URL = 'postgresql://parenting:local-admin@127.0.0.1:5432/postgres';
const RUNTIME_URL =
  'postgresql://parenting_alpha_runtime_v1:runtime-secret@127.0.0.1:5432/parenting_alpha_v1';
const SECRET_ROOT = join(tmpdir(), 'pa-alpha-upgrade-secret-root');

describe('local real-text Alpha forward upgrade', () => {
  it('advances an exact 0035 installation to 0036 and disposes loaded runtime material', async () => {
    const fixture = fakeDependencies(['0036_local_pilot_web_rate_limit.up.sql']);

    const result = await upgradeLocalRealTextAlpha(
      { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
      fixture.dependencies,
    );

    expect(result).toEqual({
      status: 'ok',
      state: 'upgraded',
      appliedCount: 1,
    });
    expect(fixture.dependencies.upgradeDatabase).toHaveBeenCalledWith({
      adminDatabaseUrl: ADMIN_URL,
      runtimeDatabaseUrl: RUNTIME_URL,
    });
    expect(fixture.dispose).toHaveBeenCalledOnce();
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('local-admin');
    expect(serialized).not.toContain('runtime-secret');
    expect(serialized).not.toContain(SECRET_ROOT);
    expect(serialized).not.toContain('profile');
  });

  it('can advance an exact 0003 installation through all later migrations', async () => {
    const fixture = fakeDependencies([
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
      '0019_local_pilot_member_authority.up.sql',
      '0020_local_pilot_report_authority.up.sql',
      '0021_local_pilot_growth_authority.up.sql',
      '0022_local_pilot_member_governance.up.sql',
      '0023_local_pilot_member_accounts.up.sql',
      '0024_local_pilot_account_claims.up.sql',
      '0025_local_pilot_web_passkeys.up.sql',
      '0026_local_pilot_admin_conversation_review.up.sql',
      '0027_local_pilot_web_account_recovery.up.sql',
      '0028_local_pilot_report_source_locations.up.sql',
      '0029_local_pilot_report_object_writes.up.sql',
      '0030_local_pilot_knowledge_catalog.up.sql',
      '0031_local_pilot_background_jobs.up.sql',
      '0032_local_pilot_report_uploads.up.sql',
      '0033_local_pilot_report_review.up.sql',
      '0034_local_pilot_push_subscriptions.up.sql',
      '0035_local_pilot_push_dispatch.up.sql',
      '0036_local_pilot_web_rate_limit.up.sql',
    ]);

    await expect(
      upgradeLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
        fixture.dependencies,
      ),
    ).resolves.toEqual({ status: 'ok', state: 'upgraded', appliedCount: 33 });
    expect(fixture.dispose).toHaveBeenCalledOnce();
  });

  it('accepts only each ordered suffix from supported 0003 through 0035 ledgers', async () => {
    const migrations = [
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
      '0019_local_pilot_member_authority.up.sql',
      '0020_local_pilot_report_authority.up.sql',
      '0021_local_pilot_growth_authority.up.sql',
      '0022_local_pilot_member_governance.up.sql',
      '0023_local_pilot_member_accounts.up.sql',
      '0024_local_pilot_account_claims.up.sql',
      '0025_local_pilot_web_passkeys.up.sql',
      '0026_local_pilot_admin_conversation_review.up.sql',
      '0027_local_pilot_web_account_recovery.up.sql',
      '0028_local_pilot_report_source_locations.up.sql',
      '0029_local_pilot_report_object_writes.up.sql',
      '0030_local_pilot_knowledge_catalog.up.sql',
      '0031_local_pilot_background_jobs.up.sql',
      '0032_local_pilot_report_uploads.up.sql',
      '0033_local_pilot_report_review.up.sql',
      '0034_local_pilot_push_subscriptions.up.sql',
      '0035_local_pilot_push_dispatch.up.sql',
      '0036_local_pilot_web_rate_limit.up.sql',
    ] as const;

    for (let offset = 0; offset < migrations.length; offset += 1) {
      const fixture = fakeDependencies(migrations.slice(offset));
      await expect(
        upgradeLocalRealTextAlpha(
          { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
          fixture.dependencies,
        ),
      ).resolves.toEqual({
        status: 'ok',
        state: 'upgraded',
        appliedCount: migrations.length - offset,
      });
      expect(fixture.dispose).toHaveBeenCalledOnce();
    }
  });

  it('is an explicit no-op when the exact 0036 contract is already installed', async () => {
    const fixture = fakeDependencies([]);

    await expect(
      upgradeLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
        fixture.dependencies,
      ),
    ).resolves.toEqual({ status: 'ok', state: 'current', appliedCount: 0 });

    expect(fixture.dependencies.upgradeDatabase).toHaveBeenCalledOnce();
    expect(fixture.dispose).toHaveBeenCalledOnce();
  });

  it('rejects unsupported migration results and redacts dependency failures', async () => {
    const unsupported = fakeDependencies([
      '0003_local_pilot_purge_restore.up.sql',
      '0004_local_pilot_child_profiles.up.sql',
    ]);
    await expect(
      upgradeLocalRealTextAlpha(
        { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
        unsupported.dependencies,
      ),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_UPGRADE_FAILED' });
    expect(unsupported.dispose).toHaveBeenCalledOnce();

    const leaked = fakeDependencies([]);
    leaked.dependencies.upgradeDatabase.mockRejectedValueOnce(
      new Error('postgresql://role:secret@127.0.0.1/private-profile'),
    );
    const failure = await upgradeLocalRealTextAlpha(
      { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT },
      leaked.dependencies,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: 'LOCAL_REAL_TEXT_ALPHA_UPGRADE_FAILED',
      message: 'LOCAL_REAL_TEXT_ALPHA_UPGRADE_FAILED',
    });
    expect(String(failure)).not.toContain('private-profile');
    expect(leaked.dispose).toHaveBeenCalledOnce();
  });

  it('rejects non-fixed inputs before loading secret material', async () => {
    for (const input of [
      { adminDatabaseUrl: ADMIN_URL.replace('127.0.0.1', 'localhost'), secretRoot: SECRET_ROOT },
      { adminDatabaseUrl: ADMIN_URL, secretRoot: `${SECRET_ROOT}/../other` },
      { adminDatabaseUrl: ADMIN_URL, secretRoot: `${SECRET_ROOT}/` },
      { adminDatabaseUrl: ADMIN_URL, secretRoot: SECRET_ROOT, extra: true },
    ]) {
      const fixture = fakeDependencies([]);
      await expect(
        upgradeLocalRealTextAlpha(
          input as unknown as LocalRealTextAlphaUpgradeInput,
          fixture.dependencies,
        ),
      ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_UPGRADE_FAILED' });
      expect(fixture.dependencies.loadRuntimeConnection).not.toHaveBeenCalled();
      expect(fixture.dependencies.upgradeDatabase).not.toHaveBeenCalled();
    }
  });

  it('pins temporary-password retirement and exact migration/attestation primitives', async () => {
    const source = await readFile(new URL('./real-text-alpha-upgrade.ts', import.meta.url), 'utf8');
    const upgradeBody = functionBody(source, 'upgradeDatabaseWithTemporaryMigratorCredential');

    expect(upgradeBody).toContain('applyLocalPilotSqlMigrations');
    expect(upgradeBody).toContain('assertSupportedMigrationLedger');
    expect(upgradeBody).toContain('attestRuntimeDatabase');
    expect(upgradeBody).toMatch(/finally\s*\{[\s\S]*distinctRandomBase64Url32/u);
    expect(source).not.toContain('PASSWORD NULL');
  });
});

function fakeDependencies(applied: readonly string[]): Readonly<{
  dependencies: LocalRealTextAlphaUpgradeDependencies & {
    loadRuntimeConnection: ReturnType<typeof vi.fn>;
    upgradeDatabase: ReturnType<typeof vi.fn>;
  };
  dispose: ReturnType<typeof vi.fn>;
}> {
  const dispose = vi.fn();
  return Object.freeze({
    dependencies: {
      loadRuntimeConnection: vi.fn(async () => ({ databaseUrl: RUNTIME_URL, dispose })),
      upgradeDatabase: vi.fn(async () => applied),
    },
    dispose,
  });
}

function functionBody(source: string, name: string): string {
  const match = new RegExp(`async function ${name}\\(`, 'u').exec(source);
  if (match === null) throw new Error(`Missing function ${name}`);
  const start = source.indexOf('{', match.index) + 1;
  let depth = 1;
  for (let offset = start; offset < source.length; offset += 1) {
    if (source[offset] === '{') depth += 1;
    if (source[offset] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, offset);
  }
  throw new Error(`Unterminated function ${name}`);
}
