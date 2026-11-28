import assert from 'node:assert/strict';
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { verifyRecoveryCredentials } from './report-recovery-credentials.mjs';

const basename = 'generation-providers.json';
const invalid = { message: 'recovery-credentials-invalid' };
const mismatch = { message: 'recovery-credentials-mismatch' };

async function fixture(t) {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'report-custody-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const authorityRoot = join(root, 'authority');
  const candidateRoot = join(root, 'candidate');
  await mkdir(authorityRoot, { mode: 0o700 });
  await mkdir(candidateRoot, { mode: 0o700 });
  return { root, authorityRoot, candidateRoot, mode: 'match-current' };
}

function vaultRecord(apiKey) {
  const providers = apiKey
    ? {
        qwen: {
          apiKey,
          model: 'fixture-model',
          retention: 'none',
          approvedForFamilyData: true,
        },
      }
    : {};
  return (
    JSON.stringify({
      version: 1,
      selectedProvider: apiKey ? 'qwen' : null,
      selectedDocumentParser: 'local_pipeline',
      providers,
    }) + '\n'
  );
}

test('identical private vaults match, including legacy canonical records, and only a status leaves the verifier', async (t) => {
  const { root, ...config } = await fixture(t);
  const materials = [
    vaultRecord('fixture-only-secret-a'),
    '{"version":1,"selectedProvider":null,"providers":{}}\n',
  ];
  for (const data of materials) {
    for (const dir of [config.authorityRoot, config.candidateRoot]) {
      await writeFile(join(dir, basename), data, { mode: 0o600 });
    }
    assert.deepEqual(await verifyRecoveryCredentials(config, [join(root, 'uncreated-output')]), {
      status: 'matches-current-vault',
    });
  }
});

test('same-provider key rotation and withdrawal both reject the older candidate', async (t) => {
  const { root, ...config } = await fixture(t);
  const old = vaultRecord('fixture-only-rotated-before');
  const candidateFile = join(config.candidateRoot, basename);
  const authorityFile = join(config.authorityRoot, basename);
  await writeFile(candidateFile, old, { mode: 0o600 });
  for (const current of [vaultRecord('fixture-only-rotated-after'), vaultRecord(null)]) {
    await writeFile(authorityFile, current, { mode: 0o600 });
    await assert.rejects(verifyRecoveryCredentials(config, [join(root, 'out')]), mismatch);
  }
  await rm(authorityFile);
  await assert.rejects(verifyRecoveryCredentials(config, []), mismatch);
  await rm(candidateFile);
  assert.deepEqual(await verifyRecoveryCredentials(config, []), { status: 'empty-vault' });
});

test('empty requires an existing private and physically empty custody directory', async (t) => {
  const { root, candidateRoot } = await fixture(t);
  const empty = { mode: 'empty', candidateRoot };
  assert.deepEqual(await verifyRecoveryCredentials(empty, []), { status: 'empty-vault' });
  await assert.rejects(
    verifyRecoveryCredentials({ ...empty, candidateRoot: join(root, 'missing') }, []),
    invalid,
  );
  assert.deepEqual((await readdir(root)).sort(), ['authority', 'candidate']);
  await chmod(candidateRoot, 0o755);
  await assert.rejects(verifyRecoveryCredentials(empty, []), invalid);
  await chmod(candidateRoot, 0o700);
  await writeFile(join(candidateRoot, basename), vaultRecord(null), { mode: 0o600 });
  await assert.rejects(verifyRecoveryCredentials(empty, []), invalid);
});

test('rejects malformed, unrecognized or nonprivate files and leaves them untouched', async (t) => {
  const { root, ...config } = await fixture(t);
  const file = join(config.candidateRoot, basename);
  await writeFile(file, 'private-fixture-that-is-not-a-vault', { mode: 0o600 });
  await assert.rejects(verifyRecoveryCredentials(config, []), invalid);
  await writeFile(file, vaultRecord('fixture-only-current'));
  await chmod(file, 0o644);
  await assert.rejects(verifyRecoveryCredentials(config, []), invalid);
  await chmod(file, 0o600);
  await link(file, join(root, 'hard-linked'));
  await assert.rejects(verifyRecoveryCredentials(config, []), invalid);
  await rm(file);
  await symlink(join(root, 'hard-linked'), file);
  await assert.rejects(verifyRecoveryCredentials(config, []), invalid);
  await rm(file);
  const extra = '.generation-providers.999999999.0123456789abcdef01234567.tmp';
  await writeFile(join(config.candidateRoot, extra), '', { mode: 0o600 });
  await assert.rejects(verifyRecoveryCredentials(config, []), invalid);
  assert.deepEqual(await readdir(config.candidateRoot), [extra]);
});

test('rejects alias and containment between custody roots and every excluded recovery input', async (t) => {
  const { root, ...config } = await fixture(t);
  await assert.rejects(
    verifyRecoveryCredentials({ ...config, authorityRoot: config.candidateRoot }, []),
    invalid,
  );
  for (const path of [root, config.authorityRoot, join(config.candidateRoot, 'new-output')]) {
    await assert.rejects(verifyRecoveryCredentials(config, [path]), invalid);
  }
  const alias = join(root, 'indirect');
  await symlink(config.candidateRoot, alias);
  await assert.rejects(verifyRecoveryCredentials({ ...config, authorityRoot: alias }, []), invalid);
  await assert.rejects(verifyRecoveryCredentials(config, [join(alias, 'new')]), invalid);
});
