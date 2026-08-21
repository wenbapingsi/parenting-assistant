import { describe, expect, it } from 'vitest';

import { loadConfig } from '@parenting-assistant/config';

import {
  localDurableMigrationStatus,
  migrateLocalDurableDatabase,
  seedLocalDurableDatabase,
} from './operations.js';
import { runLocalDurableSmoke } from './smoke.js';

describe('local durable operations gate', () => {
  const disabled = loadConfig({});

  it.each([
    ['migration status', () => localDurableMigrationStatus(disabled)],
    ['migration apply', () => migrateLocalDurableDatabase(disabled)],
    ['synthetic seed', () => seedLocalDurableDatabase(disabled)],
    ['synthetic smoke', () => runLocalDurableSmoke(disabled, {})],
  ])('rejects %s before opening a dependency', async (_name, operation) => {
    await expect(operation()).rejects.toMatchObject({
      code: 'LOCAL_DURABLE_DISABLED',
    });
  });
});
