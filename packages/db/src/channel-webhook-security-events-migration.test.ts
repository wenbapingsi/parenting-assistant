import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0009_channel_webhook_security_events.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0009_channel_webhook_security_events.down.sql', import.meta.url),
  'utf8',
);

describe('channel webhook security event migration', () => {
  it('stores only bounded service-level minute aggregates', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    const table = tableBody();
    expect(columnNames(table)).toEqual([
      'id',
      'channel',
      'adapter_id',
      'reason_code',
      'bucket_started_at',
      'occurrence_count',
      'first_seen_at',
      'last_seen_at',
    ]);
    expect(table).toContain(
      "reason_code IN (\n          'INVALID_SIGNATURE',\n          'REPLAY_WINDOW_EXCEEDED',\n          'INBOUND_EVENT_CONFLICT'",
    );
    expect(table).toContain('occurrence_count BETWEEN 1 AND 9223372036854775807');
    expect(table).toContain("date_bin(\n        interval '1 minute'");
    expect(table).toContain("last_seen_at < bucket_started_at + interval '1 minute'");
    expect(compact(table)).toContain(
      'UNIQUE (channel, adapter_id, reason_code, bucket_started_at)',
    );
  });

  it('has no tenant, callback, request, identity, or free-text storage surface', () => {
    const columns = columnNames(tableBody());
    for (const forbidden of [
      'household',
      'member',
      'body',
      'payload',
      'external',
      'signature',
      'nonce',
      'header',
      'ip',
      'fingerprint',
      'summary',
      'message',
      'text',
    ]) {
      expect(columns.some((column) => column.includes(forbidden))).toBe(false);
    }
    expect(up).not.toMatch(/gen_random_uuid|uuid_generate_v4/iu);
    expect(up).toContain('channel_webhook_security_events_id_uuidv7');
    expect(up).toContain(
      'CREATE INDEX channel_webhook_security_events_retention_idx\n  ON channel_webhook_security_events (bucket_started_at, id)',
    );
    expect(up).toContain('REVOKE ALL ON TABLE channel_webhook_security_events FROM PUBLIC');
  });

  it('locks and fails closed before dropping non-empty security evidence', () => {
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down).toContain('LOCK TABLE channel_webhook_security_events IN ACCESS EXCLUSIVE MODE');
    expect(down.indexOf('LOCK TABLE')).toBeLessThan(down.indexOf('IF EXISTS'));
    expect(down).toContain('SELECT 1 FROM channel_webhook_security_events LIMIT 1');
    expect(down).toContain("ERRCODE = '55000'");
    expect(down).toContain('DROP INDEX IF EXISTS channel_webhook_security_events_retention_idx');
    expect(down).toContain('DROP TABLE IF EXISTS channel_webhook_security_events');
  });
});

function tableBody(): string {
  const table = up.match(/CREATE TABLE channel_webhook_security_events \(([\s\S]*?)\n\);/u)?.[1];
  if (table === undefined) throw new Error('Security event table was not found');
  return table;
}

function columnNames(table: string): string[] {
  return [...table.matchAll(/^ {2}([a-z][a-z_]*)\s+(?:uuid|text|timestamptz|bigint)\b/gmu)].map(
    (match) => match[1] ?? '',
  );
}

function compact(sql: string): string {
  return sql.replaceAll(/\s+/gu, ' ').trim();
}
