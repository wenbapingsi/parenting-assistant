import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0008_runtime_recovery_and_operator_repairs.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0008_runtime_recovery_and_operator_repairs.down.sql', import.meta.url),
  'utf8',
);

describe('runtime recovery and operator repair migration', () => {
  it('persists the publisher lease purpose for crash-safe reconciliation recovery', () => {
    expect(up).toContain('ADD COLUMN publisher_lease_kind text');
    expect(up).toContain("SET publisher_lease_kind = 'publish'");
    expect(up).toContain('outbox_events_publisher_lease_kind_check');
    expect(up).toContain('publisher_lease_kind IS NOT NULL');
    expect(up).toContain("publisher_lease_kind IN ('publish', 'reconcile')");
    expect(up).toContain("status <> 'publishing' AND publisher_lease_kind IS NULL");
  });

  it('adds service-wide bounded indexes without weakening household foreign keys', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(up).toContain('CREATE INDEX outbox_service_claim_ready_idx');
    expect(up).toContain('(queue_name, available_at, created_at, household_id, id)');
    expect(up).toContain('CREATE INDEX outbox_service_expired_publisher_lease_idx');
    expect(up).toContain('(queue_name, leased_until, household_id, id)');
    expect(up).toContain('CREATE INDEX outbox_service_published_receipt_idx');
    expect(up).toContain('CREATE INDEX outbox_service_receipt_marker_repair_idx');
    expect(up).toContain("last_error_code = 'CONSUMER_RECEIPT_MISSING'");
    expect(up).toContain('CREATE INDEX outbox_consumer_failure_service_repair_idx');
    expect(up).toContain('(consumer_name, status, household_id, outbox_event_id)');
    expect(up).toContain('CREATE INDEX outbound_delivery_service_expired_lease_idx');
    expect(up).toContain('CREATE INDEX onboarding_delivery_service_expired_lease_idx');
    expect(up).toContain(
      'FOREIGN KEY (household_id, outbox_event_id)\n    REFERENCES outbox_events (household_id, id)',
    );
  });

  it('stores only fenced, fixed-vocabulary, payload-free repair audit metadata', () => {
    const table = up.match(/CREATE TABLE outbox_operator_repairs \(([\s\S]*?)\n\);/u)?.[1];
    expect(table).toBeDefined();
    expect(table).toContain('request_id uuid NOT NULL');
    expect(table).toContain("strategy IN ('requeue_if_absent', 'terminalize')");
    expect(table).toContain("status IN (\n        'prepared'");
    expect(table).toContain("'observed_runnable'");
    expect(table).toContain("actor_kind text NOT NULL CHECK (actor_kind = 'system')");
    expect(table).toContain(
      "actor_reference text NOT NULL CHECK (actor_reference = 'system:recovery-worker')",
    );
    expect(table).toContain(
      "repair_owner text NOT NULL CHECK (repair_owner = 'system:recovery-worker')",
    );
    expect(table).toContain('lease_ms integer NOT NULL CHECK (lease_ms BETWEEN 10000 AND 900000)');
    expect(table).toContain(
      "repair_token text CHECK (repair_token IS NULL OR repair_token ~ '^[a-f0-9]{64}$')",
    );
    expect(table).toContain('outbox_operator_repairs_lease_state_check');
    expect(table).not.toMatch(
      /message_body|payload|external_user|exception|stack|free_text|provider_response/iu,
    );
    expect(up).toContain("'QUEUE_REPAIR_TERMINAL'");
    expect(up).toContain('REVOKE ALL ON TABLE outbox_operator_repairs FROM PUBLIC');
  });

  it('fails closed on downgrade while any repair-specific state exists', () => {
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down).toContain('LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE');
    expect(down).toContain('LOCK TABLE outbox_operator_repairs IN ACCESS EXCLUSIVE MODE');
    expect(down).toContain('LOCK TABLE outbox_consumer_failures IN ACCESS EXCLUSIVE MODE');
    expect(down.indexOf('LOCK TABLE')).toBeLessThan(down.indexOf('IF EXISTS'));
    expect(down).toContain("error_code = 'QUEUE_REPAIR_TERMINAL'");
    expect(down).toContain("publisher_lease_kind = 'reconcile'");
    expect(down).toContain("ERRCODE = '55000'");
    expect(down).toContain('DROP TABLE IF EXISTS outbox_operator_repairs');
    for (const index of [
      'onboarding_delivery_service_expired_lease_idx',
      'outbound_delivery_service_expired_lease_idx',
      'outbox_consumer_failure_service_repair_idx',
      'outbox_service_receipt_marker_repair_idx',
      'outbox_service_published_receipt_idx',
      'outbox_service_expired_publisher_lease_idx',
      'outbox_service_claim_ready_idx',
    ]) {
      expect(down).toContain(`DROP INDEX IF EXISTS ${index}`);
    }
    expect(down).toContain('DROP CONSTRAINT IF EXISTS outbox_events_publisher_lease_kind_check');
    expect(down).toContain('DROP COLUMN IF EXISTS publisher_lease_kind');
  });
});
