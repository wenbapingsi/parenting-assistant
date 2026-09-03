import { readFile } from 'node:fs/promises';

import { LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES, loadConfig } from '@parenting-assistant/config';
import { describe, expect, it } from 'vitest';

import { runLocalRealTextPilotPreflight } from './pilot-preflight.js';

describe('local real-text pilot preflight', () => {
  it('reports every required gate without opening a runnable profile', () => {
    const report = runLocalRealTextPilotPreflight(loadConfig({ NODE_ENV: 'development' }));

    expect(report).toMatchObject({
      profile: 'local-real-text-pilot-v1',
      ready: false,
      runnable: false,
      acceptsFamilyData: false,
      code: 'LOCAL_REAL_TEXT_PILOT_GATES_INCOMPLETE',
    });
    expect(report.checks.slice(1).map(({ id }) => id)).toEqual([
      ...LOCAL_REAL_TEXT_PILOT_REQUIRED_GATES,
    ]);
    expect(report.checks.slice(1).every(({ ready }) => !ready)).toBe(true);
  });

  it('cannot be made ready by enabling the planning flag or supplying credentials', () => {
    const secret = 'pilot-preflight-must-not-disclose-this-secret';
    const report = runLocalRealTextPilotPreflight(
      loadConfig({
        NODE_ENV: 'development',
        PA_LOCAL_REAL_TEXT_PILOT: 'true',
        DATABASE_URL: 'postgresql://pilot-user:pilot-password@127.0.0.1:5432/pilot',
        OPENAI_API_KEY: secret,
      }),
    );

    expect(report.ready).toBe(false);
    expect(report.runnable).toBe(false);
    expect(report.acceptsFamilyData).toBe(false);
    expect(report.checks[0]).toEqual({
      id: 'activation_flag_disabled',
      ready: false,
      code: 'LOCAL_REAL_TEXT_PILOT_FLAG_MUST_REMAIN_DISABLED',
    });
    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain(secret);
    expect(serialized).not.toContain('pilot-password');
    expect(serialized).not.toContain('127.0.0.1');
  });

  it('keeps the preflight module free of runtime and write capabilities', async () => {
    const [source, entrySource] = await Promise.all([
      readFile(new URL('./pilot-preflight.ts', import.meta.url), 'utf8'),
      readFile(new URL('./index.ts', import.meta.url), 'utf8'),
    ]);

    for (const forbidden of [
      '@parenting-assistant/channels',
      '@parenting-assistant/db',
      '@parenting-assistant/testkit',
      'createPool',
      'fetch(',
      'listen(',
      'writeFile',
      'appendFile',
      'node:http',
      'node:https',
      'node:net',
    ]) {
      expect(source).not.toContain(forbidden);
    }
    expect(entrySource).not.toContain("from './operations.js'");
    expect(entrySource).not.toContain("from './smoke.js'");
    expect(entrySource).toContain("await import('./operations.js')");
    expect(entrySource).toContain("await import('./smoke.js')");
  });
});
