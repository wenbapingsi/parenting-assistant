import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0005_outbox_delivery_reconciliation.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0005_outbox_delivery_reconciliation.down.sql', import.meta.url),
  'utf8',
);

describe('outbox delivery reconciliation migration', () => {
  it('is transactional, bounded, and indexed only over durable published rows', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(up).toContain('ADD COLUMN reconciliation_attempt_count integer NOT NULL DEFAULT 0');
    expect(up).toContain('reconciliation_attempt_count BETWEEN 0 AND 10');
    expect(up).toContain('ADD COLUMN last_reconciled_at timestamptz');
    expect(up).toContain("'publish_uncertain'");
    expect(up).toContain("WHERE status IN ('pending', 'publish_uncertain', 'retry_wait')");
    expect(up).toContain('CREATE INDEX outbox_published_reconciliation_idx');
    expect(up).toContain("WHERE status = 'published'");
    expect(up).not.toMatch(/ADD COLUMN (?:payload|message_body|external_user)/i);
  });

  it('locks before a fail-closed downgrade and reverses only empty reconciliation state', () => {
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(down).toContain('LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE');
    expect(down.indexOf('LOCK TABLE')).toBeLessThan(down.indexOf('IF EXISTS'));
    expect(down).toContain("ERRCODE = '55000'");
    expect(down).toContain("status = 'publish_uncertain'");
    expect(down).toContain('reconciliation_attempt_count > 0');
    expect(down).toContain('last_reconciled_at IS NOT NULL');
    expect(down).toContain("last_error_code = 'CONSUMER_RECEIPT_MISSING'");
    expect(down).toContain('DROP INDEX IF EXISTS outbox_published_reconciliation_idx');
    expect(down).toContain('DROP CONSTRAINT IF EXISTS outbox_events_reconciliation_time_check');
    expect(down).toContain('DROP CONSTRAINT IF EXISTS outbox_events_reconciliation_attempt_check');
    expect(down).toContain('DROP COLUMN IF EXISTS last_reconciled_at');
    expect(down).toContain('DROP COLUMN IF EXISTS reconciliation_attempt_count');
    expect(down).toContain("WHERE status IN ('pending', 'retry_wait')");
  });
});
