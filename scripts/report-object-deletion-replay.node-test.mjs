import assert from 'node:assert/strict';
import test from 'node:test';
import { replayReportDeletions } from './report-deletion-replay.mjs';

test('deletion replay refuses an existing server before reading reports or opening a maintenance connection', async () => {
  const checks = [];
  const db = {
    query: async (text, values) => {
      checks.push({ text, values });
      return { rows: [{ isolated: false }] };
    },
  };
  await assert.rejects(
    replayReportDeletions({
      db,
      dbOptions: { host: '/private/fixture/socket', port: 5432 },
      binding: { database: 'fixture', schema: 'unit' },
      objects: '/private/fixture/restored/objects',
    }),
    { message: 'replay-target' },
  );
  assert.equal(checks.length, 1);
  assert.match(checks[0].text, /inet_server_addr\(\) IS NULL/u);
  assert.match(checks[0].text, /current_setting\('data_directory'\)=\$4/u);
  assert.deepEqual(checks[0].values, [
    'fixture',
    'unit',
    '/private/fixture/socket',
    '/private/fixture/restored/pgdata',
  ]);
});
