import { glob, readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE } from '@parenting-assistant/config';

const COMPOSE_PATH = new URL(
  '../../../infra/compose/docker-compose.local-pilot.yml',
  import.meta.url,
);
const DB_INDEX_PATH = new URL('../../../packages/db/src/index.ts', import.meta.url);
const RUNTIME_COPIER_PATH = new URL(
  '../../../infra/local-pilot/copy-runtime-workspaces.mjs',
  import.meta.url,
);
const IMAGE_POLICY_PATH = new URL(
  '../../../scripts/local-pilot-image-policy.live.mjs',
  import.meta.url,
);
const SERVING_DB_MANIFEST_PATH = new URL(
  '../../../infra/local-pilot/runtime-db-package.json',
  import.meta.url,
);
const SERVING_SOURCE_PATHS = [
  new URL('./app.ts', import.meta.url),
  new URL('./exact-composition.ts', import.meta.url),
  new URL('./synthetic-https-composition.ts', import.meta.url),
  new URL('./synthetic-https-host.ts', import.meta.url),
  new URL('./synthetic-https-service.ts', import.meta.url),
] as const;
const SOURCE_DIRECTORY = new URL('./', import.meta.url);

describe('offline purge/restore serving boundary', () => {
  it('keeps every real-data and external capability closed', () => {
    expect(LOCAL_PILOT_SYNTHETIC_HTTPS_PROFILE).toMatchObject({
      acceptsFamilyData: false,
      networkEgressApproved: false,
      provider: false,
      channel: false,
      queue: false,
      worker: false,
      outbox: false,
      model: false,
      executableSkills: false,
    });
  });

  it('does not add purge, archive, watermark, or recovery authority to serving code', async () => {
    const modulePaths: string[] = [];
    for await (const path of glob(['http/**/*.ts', 'routes/**/*.ts'], {
      cwd: SOURCE_DIRECTORY,
      exclude: ['**/*.test.ts', '**/*.spec.ts', '**/*.d.ts'],
    })) {
      modulePaths.push(path);
    }
    expect(modulePaths).toContainEqual(expect.stringMatching(/^http[/\\]/u));
    expect(modulePaths).toContainEqual(expect.stringMatching(/^routes[/\\]admin[/\\]/u));
    const moduleSources = await Promise.all(
      modulePaths.map((path) => readFile(new URL(path, SOURCE_DIRECTORY), 'utf8')),
    );
    for (const [index, source] of moduleSources.entries()) {
      // The Fastify option name contains "workEr" across two words. Scan its
      // entire implementation and keep checking every import and string literal.
      const isRequestLogger = /^http[/\\]request-logging\.ts$/u.test(modulePaths[index] ?? '');
      let scanned = isRequestLogger ? source.replace(/^ {4}frameworkErrors\(/mu, '    (') : source;
      if (modulePaths[index]?.replaceAll('\\', '/') === 'routes/composition.ts') {
        scanned = scanned.replace(
          "import type { WebAuthDeployment } from '@parenting-assistant/config/web-auth-deployment';",
          '',
        );
      }
      expect(scanned).not.toMatch(
        /@parenting-assistant\/(agent|channels|config|queue|testkit)|node:(http|https|net|tls)|\bfetch\s*\(|\.listen\s*\(|process\.env|loadLocalRealTextPilotSecretFiles|outbox|worker|redis|bullmq/iu,
      );
      expect(source).not.toMatch(/evaluateSafety|replyGenerator|responder/u);
    }
    const [sources, dbIndex, runtimeCopier, imagePolicy, servingDbManifest] = await Promise.all([
      Promise.all(SERVING_SOURCE_PATHS.map((path) => readFile(path, 'utf8'))),
      readFile(DB_INDEX_PATH, 'utf8'),
      readFile(RUNTIME_COPIER_PATH, 'utf8'),
      readFile(IMAGE_POLICY_PATH, 'utf8'),
      readFile(SERVING_DB_MANIFEST_PATH, 'utf8'),
    ]);
    for (const source of [...sources, ...moduleSources]) {
      expect(source).not.toMatch(
        /offline-purge|purge-watermark|apply_purge_watermark|recovery-secrets|archive-key/iu,
      );
    }
    expect(dbIndex).not.toMatch(/export \* from ['"]\.\/local-pilot-purge\.js['"]/u);
    expect(runtimeCopier).toContain(
      "const databaseOfflineAuthority = new Set(['local-pilot-purge.js'])",
    );
    expect(runtimeCopier).toContain(
      'const pilotApiOfflineAuthority = /^offline-[a-z0-9-]+\\.js$/u',
    );
    expect(imagePolicy).toContain('/workspace/packages/db/dist/local-pilot-purge.js');
    expect(imagePolicy).toContain('/workspace/apps/pilot-api/dist/offline-cold-backup.js');
    expect(imagePolicy).toContain('/workspace/apps/pilot-api/dist/offline-quarantine-restore.js');
    expect(JSON.parse(servingDbManifest)).toMatchObject({
      exports: { '.': { default: './dist/index.js' } },
    });
    expect(servingDbManifest).not.toContain('local-pilot-purge');
    expect(imagePolicy).toContain("require.resolve('@parenting-assistant/db/local-pilot-purge')");
    expect(imagePolicy).toContain("await import('@parenting-assistant/db/local-pilot-purge')");
  });

  it('keeps the ordinary composition at exactly three services with no recovery mount', async () => {
    const compose = await readFile(COMPOSE_PATH, 'utf8');
    const services = compose
      .slice(compose.indexOf('services:'), compose.indexOf('\nnetworks:'))
      .match(/^[ ]{2}[a-z][a-z0-9-]*:$/gmu)
      ?.map((entry) => entry.trim().slice(0, -1));

    expect(services).toEqual(['pilot-api', 'pilot-ingress', 'postgresql']);
    expect(compose).not.toMatch(/recovery-secrets|purge-watermark|archive-key/iu);
    expect(compose).not.toContain('parenting_pilot_synthetic_maintenance_v1');
  });
});
