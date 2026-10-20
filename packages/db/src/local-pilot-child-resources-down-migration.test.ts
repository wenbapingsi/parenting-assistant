import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const DOWN = new URL(
  '../pilot-migrations/0012_local_pilot_child_toys_and_books.down.sql',
  import.meta.url,
);

const RESOURCE_TABLES = [
  'local_pilot_child_toys',
  'local_pilot_child_toy_ability_links',
  'local_pilot_child_toy_challenges',
  'local_pilot_child_toy_play_events',
  'local_pilot_child_books',
  'local_pilot_child_book_goals',
  'local_pilot_child_book_reading_events',
] as const;

describe('exact local-pilot child-resource teardown migration', () => {
  it('pins the reviewed down asset', async () => {
    const down = await readFile(DOWN, 'utf8');
    expect(createHash('sha256').update(down, 'utf8').digest('hex')).toBe(
      '6127a6295e7ce639a0c3973bcae3ab0f597459d97614440380efa04a0fa14450',
    );
  });

  it('grants only the privileges needed to lock and prove the seven tables empty', async () => {
    const down = await readFile(DOWN, 'utf8');
    const preconditionEnd = down.indexOf('$child_resources_teardown$;');
    const grantStart = down.indexOf('DO $grant_child_resource_teardown_lock_privileges$');
    const grantEnd = down.indexOf(
      '$grant_child_resource_teardown_lock_privileges$;',
      grantStart + 1,
    );
    const lockStart = down.indexOf('LOCK TABLE');

    expect(preconditionEnd).toBeGreaterThan(-1);
    expect(grantStart).toBeGreaterThan(preconditionEnd);
    expect(grantEnd).toBeGreaterThan(grantStart);
    expect(lockStart).toBeGreaterThan(grantEnd);

    const grantBlock = down.slice(grantStart, grantEnd);
    expect(grantBlock).toContain("'GRANT SELECT, DELETE ON TABLE %1$I.%2$I TO %3$I'");
    for (const table of RESOURCE_TABLES) expect(grantBlock).toContain(`'${table}'`);
    expect(grantBlock).not.toMatch(/\b(?:INSERT|UPDATE|TRUNCATE|REFERENCES|TRIGGER)\b/iu);
    expect(grantBlock).not.toContain('WITH GRANT OPTION');
  });
});
