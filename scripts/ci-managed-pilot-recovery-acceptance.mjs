import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function createRecoveryAssessmentFixture({ root, connection, command, saveConfig }) {
  const { host, port, backupUser, passwordFile } = connection;
  const authority = { host, port, backupUser, passwordFile };
  const prefix = join(root, 'empty');
  const candidateRoot = prefix + '-provider-vault';
  const providerEnv = (secretRoot, ocrProvider = 'client') => ({
    GENERATION_PROVIDER: 'local_admin',
    OCR_PROVIDER: ocrProvider,
    PA_LOCAL_REAL_TEXT_ALPHA_SECRET_ROOT: secretRoot,
  });
  const emptyEnvironment = await saveConfig('empty-env', providerEnv(prefix));
  await mkdir(candidateRoot, { mode: 0o700 });
  const empty = { mode: 'empty', candidateRoot };

  async function assess(name, request, credentials = empty) {
    const output = join(root, 'assessed-' + name);
    return command(
      'assess',
      await saveConfig('assess-' + name, {
        providerEnvironmentFile: emptyEnvironment,
        ...request,
        authority,
        credentials,
        output,
      }),
    );
  }

  async function reject(name, request, code, credentials) {
    await assert.rejects(assess(name, request, credentials), (err) => {
      assert.equal(err.code, 1);
      assert.equal(err.stdout, '');
      assert.deepEqual(JSON.parse(err.stderr), { status: 'failed', code });
      return true;
    });
    const target = join(root, 'assessed-' + name);
    await assert.rejects(readFile(join(target, 'quarantine.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(target, 'pgdata', 'postmaster.pid')), { code: 'ENOENT' });
  }

  async function accept(name, request, status, credentials, vaultStatus, originals) {
    const receipt = await assess(name, request, credentials);
    assert.equal(receipt.status, 'quarantined');
    assert.equal(receipt.recoveryAssessment.status, status);
    assert.deepEqual(receipt.recoveryAssessment.credentials, { status: vaultStatus });
    assert.ok(Number.isFinite(Date.parse(receipt.recoveryAssessment.observedAt)));
    assert.deepEqual(receipt.reportOriginals, {
      count: originals,
      status: originals ? 'verified' : 'no-remaining-originals',
    });
    const target = join(root, 'assessed-' + name);
    assert.deepEqual(JSON.parse(await readFile(join(target, 'quarantine.json'), 'utf8')), receipt);
    await assert.rejects(readFile(join(target, 'pgdata', 'postmaster.pid')), { code: 'ENOENT' });
  }

  return {
    async active({ request, current, wrongKey, originals }) {
      // The replay of the first backup omits additions/recreated IDs present on the authority.
      await reject('missing-current-reports', request, 'recovery-report-drift');
      const checkpoint = join(root, 'current-cutoff');
      const point = await command(
        'checkpoint',
        await saveConfig('current-cutoff', {
          ...connection,
          ...current,
          output: checkpoint,
        }),
      );
      const latest = { ...request, ...current, checkpoint, expectedCheckpointSha256: point.sha256 };
      await reject(
        'wrong-recovery-key',
        { ...latest, keyringFile: wrongKey },
        'report-key-verification',
      );

      // Only the synthetic API key changes. Format version, provider, model and approval stay identical.
      const authorityRoot = join(root, 'current-vault');
      const copiedPrefix = join(root, 'copied');
      const copiedRoot = copiedPrefix + '-provider-vault';
      const providerEnvironmentFile = await saveConfig(
        'copied-env',
        providerEnv(copiedPrefix, 'local'),
      );
      const withVault = { ...latest, providerEnvironmentFile };
      const currentVault = { mode: 'match-current', authorityRoot, candidateRoot: copiedRoot };
      const vaultFile = 'generation-providers.json';
      const sample = (apiKey) =>
        JSON.stringify({
          version: 1,
          selectedProvider: 'qwen',
          selectedDocumentParser: 'local_pipeline',
          providers: {
            qwen: {
              apiKey,
              model: 'synthetic-model',
              retention: 'none',
              approvedForFamilyData: true,
            },
          },
        }) + '\n';
      const prior = sample('synthetic-old-key'),
        rotated = sample('synthetic-current-key');
      for (const dir of [authorityRoot, copiedRoot]) await mkdir(dir, { mode: 0o700 });
      await writeFile(join(authorityRoot, vaultFile), rotated, { mode: 0o600, flag: 'wx' });
      await writeFile(join(copiedRoot, vaultFile), prior, { mode: 0o600, flag: 'wx' });
      await reject('rotated-vault', withVault, 'recovery-credentials-mismatch', currentVault);
      await writeFile(join(copiedRoot, vaultFile), rotated);
      await accept(
        'current',
        withVault,
        'report-checks-passed',
        currentVault,
        'matches-current-vault',
        originals,
      );
      const bypassEnvironment = await saveConfig('bypass-env', {
        ...providerEnv(prefix),
        OPENAI_API_KEY: 'synthetic-only',
      });
      await reject(
        'provider-bypass',
        { ...latest, providerEnvironmentFile: bypassEnvironment },
        'recovery-provider-environment',
      );
      // The Web config loader trims the prefix. A different, empty directory cannot stand in for the one Web will use.
      const spacedPrefix = copiedPrefix + ' ';
      const spacedRoot = spacedPrefix + '-provider-vault';
      await mkdir(spacedRoot, { mode: 0o700 });
      await reject(
        'normalized-vault-path',
        {
          ...latest,
          providerEnvironmentFile: await saveConfig('spaced-env', providerEnv(spacedPrefix)),
        },
        'recovery-provider-environment',
        { mode: 'empty', candidateRoot: spacedRoot },
      );
      return {
        afterEdit: () => reject('changed-content', latest, 'recovery-report-drift'),
        afterAddition: () => reject('changed-cutoff', latest, 'recovery-cutoff-changed'),
      };
    },
    async purged(request) {
      await accept('purged', request, 'household-purged', empty, 'empty-vault', 0);
    },
  };
}
