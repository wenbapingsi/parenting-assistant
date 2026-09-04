import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  reissueLocalRealTextAlphaProof,
  type LocalRealTextAlphaProofReissueDependencies,
  type LocalRealTextAlphaProofReissueInput,
} from './real-text-alpha-proof-reissue.js';

const ADMIN_URL = 'postgresql://parenting:local-admin@127.0.0.1:5432/postgres';
const RUNTIME_URL =
  'postgresql://parenting_alpha_runtime_v1:runtime-secret@127.0.0.1:5432/parenting_alpha_v1';
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('local real-text Alpha proof reissue', () => {
  it('atomically replaces only the requested member proof without returning bearer material', async () => {
    const fixture = await proofFixture();
    const freshProof = proof('n');
    let issuedSigningKey: Uint8Array | undefined;
    const dependencies = fakeDependencies({
      issueProof: async (input) => {
        issuedSigningKey = input.proofSigningKey;
        expect(input.adminDatabaseUrl).toBe(ADMIN_URL);
        expect(input.member).toBe('husband');
        expect(input.proofSigningKey).toEqual(new Uint8Array(32).fill(7));
        return { proof: freshProof, expiresAt: '2099-01-01T00:00:00.000Z' };
      },
    });

    const result = await reissueLocalRealTextAlphaProof(
      { ...fixture.input, member: 'husband' },
      dependencies,
    );

    expect(result).toEqual({
      status: 'ok',
      profile: 'local-real-text-alpha-v1',
      member: 'husband',
      proofRoot: fixture.proofRoot,
      proof: { file: 'husband.proof', expiresAt: '2099-01-01T00:00:00.000Z' },
    });
    expect(JSON.stringify(result)).not.toContain(freshProof);
    expect(JSON.stringify(result)).not.toContain('runtime-secret');
    expect(await readFile(join(fixture.proofRoot, 'husband.proof'), 'utf8')).toBe(freshProof);
    expect(await readFile(join(fixture.proofRoot, 'wife.proof'), 'utf8')).toBe(fixture.wifeProof);
    expect((await readdir(fixture.proofRoot)).sort()).toEqual(['husband.proof', 'wife.proof']);
    expect((await lstat(join(fixture.proofRoot, 'husband.proof'))).mode & 0o7777).toBe(0o400);
    expect((await lstat(join(fixture.proofRoot, 'wife.proof'))).mode & 0o7777).toBe(0o400);
    expect(dependencies.loadProofMaterial).toHaveBeenCalledOnce();
    expect(dependencies.issueProof).toHaveBeenCalledOnce();
    expect(issuedSigningKey).toEqual(new Uint8Array(32));
  });

  it('leaves both proof files unchanged when proof issuance fails', async () => {
    const fixture = await proofFixture();
    const dependencies = fakeDependencies({
      issueProof: async () => {
        throw new Error('injected issuer failure containing sensitive context');
      },
    });

    await expect(
      reissueLocalRealTextAlphaProof({ ...fixture.input, member: 'wife' }, dependencies),
    ).rejects.toMatchObject({ code: 'LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_FAILED' });

    expect(await readFile(join(fixture.proofRoot, 'husband.proof'), 'utf8')).toBe(
      fixture.husbandProof,
    );
    expect(await readFile(join(fixture.proofRoot, 'wife.proof'), 'utf8')).toBe(fixture.wifeProof);
    expect((await readdir(fixture.parent)).sort()).toEqual(['alpha-proofs', 'alpha-secrets']);
  });

  it('rejects unsupported members before opening proof material', async () => {
    const fixture = await proofFixture();
    const dependencies = fakeDependencies();
    const invalidInput = {
      ...fixture.input,
      member: 'child',
    } as unknown as LocalRealTextAlphaProofReissueInput;

    await expect(reissueLocalRealTextAlphaProof(invalidInput, dependencies)).rejects.toMatchObject({
      code: 'LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_FAILED',
    });

    expect(dependencies.loadProofMaterial).not.toHaveBeenCalled();
    expect(dependencies.issueProof).not.toHaveBeenCalled();
  });

  it('rejects non-canonical or overlapping custody paths before opening proof material', async () => {
    const fixture = await proofFixture();

    for (const input of [
      { ...fixture.input, proofRoot: `${fixture.proofRoot}/` },
      { ...fixture.input, proofRoot: fixture.secretRoot },
      { ...fixture.input, secretRoot: `${fixture.proofRoot}/../alpha-secrets` },
    ]) {
      const dependencies = fakeDependencies();
      await expect(reissueLocalRealTextAlphaProof(input, dependencies)).rejects.toMatchObject({
        code: 'LOCAL_REAL_TEXT_ALPHA_PROOF_REISSUE_FAILED',
      });
      expect(dependencies.loadProofMaterial).not.toHaveBeenCalled();
      expect(dependencies.issueProof).not.toHaveBeenCalled();
    }
  });
});

function fakeDependencies(
  options: Readonly<{
    issueProof?: LocalRealTextAlphaProofReissueDependencies['issueProof'];
  }> = {},
): LocalRealTextAlphaProofReissueDependencies & {
  loadProofMaterial: ReturnType<typeof vi.fn>;
  issueProof: ReturnType<typeof vi.fn>;
} {
  return {
    loadProofMaterial: vi.fn(async () => ({
      databaseUrl: RUNTIME_URL,
      proofSigningKey: new Uint8Array(32).fill(7),
      dispose: vi.fn(),
    })),
    issueProof: vi.fn(
      options.issueProof ??
        (async () => ({ proof: proof('f'), expiresAt: '2099-01-01T00:00:00.000Z' })),
    ),
  };
}

async function proofFixture(): Promise<
  Readonly<{
    parent: string;
    proofRoot: string;
    secretRoot: string;
    husbandProof: string;
    wifeProof: string;
    input: LocalRealTextAlphaProofReissueInput;
  }>
> {
  const created = await mkdtemp(join(tmpdir(), 'pa-alpha-proof-reissue-test-'));
  const parent = await realpath(created);
  roots.push(parent);
  await chmod(parent, 0o700);
  const proofRoot = join(parent, 'alpha-proofs');
  const secretRoot = join(parent, 'alpha-secrets');
  await Promise.all([mkdir(proofRoot, { mode: 0o700 }), mkdir(secretRoot, { mode: 0o700 })]);
  await Promise.all([chmod(proofRoot, 0o700), chmod(secretRoot, 0o700)]);
  const husbandProof = proof('h');
  const wifeProof = proof('w');
  await Promise.all([
    writeFile(join(proofRoot, 'husband.proof'), husbandProof, { mode: 0o400 }),
    writeFile(join(proofRoot, 'wife.proof'), wifeProof, { mode: 0o400 }),
  ]);
  await Promise.all([
    chmod(join(proofRoot, 'husband.proof'), 0o400),
    chmod(join(proofRoot, 'wife.proof'), 0o400),
  ]);
  return Object.freeze({
    parent,
    proofRoot,
    secretRoot,
    husbandProof,
    wifeProof,
    input: Object.freeze({
      adminDatabaseUrl: ADMIN_URL,
      member: 'husband',
      proofRoot,
      secretRoot,
    }),
  });
}

function proof(fill: string): string {
  return `palp1.${fill.repeat(180)}.${fill.repeat(43)}`;
}
