import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const up = await readFile(
  new URL('../migrations/0011_durable_generation.up.sql', import.meta.url),
  'utf8',
);
const down = await readFile(
  new URL('../migrations/0011_durable_generation.down.sql', import.meta.url),
  'utf8',
);

describe('durable generation migration', () => {
  it('creates three household-scoped tables with strict UUIDv7 and composite references', () => {
    expect(up.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(down.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/u);
    expect(createdTables()).toEqual([
      'generation_runs',
      'generation_attempts',
      'generation_run_sources',
    ]);
    expect(up).toContain('CONSTRAINT generation_runs_id_uuidv7 CHECK (pa_is_uuid_v7(id))');
    expect(up).toContain('CONSTRAINT generation_attempts_id_uuidv7 CHECK (pa_is_uuid_v7(id))');

    const sql = compact(up);
    for (const fragment of [
      'CONSTRAINT generation_runs_membership_fk FOREIGN KEY (household_id, member_id) REFERENCES household_memberships (household_id, user_id)',
      'CONSTRAINT generation_runs_binding_member_fk FOREIGN KEY (household_id, binding_id, member_id) REFERENCES channel_identities (household_id, id, user_id)',
      'CONSTRAINT generation_runs_conversation_member_fk FOREIGN KEY (household_id, conversation_id, member_id) REFERENCES conversations (household_id, id, member_id)',
      'CONSTRAINT generation_runs_source_message_fk FOREIGN KEY (household_id, source_message_id, member_id, binding_id) REFERENCES messages (household_id, id, member_id, channel_identity_id)',
      'CONSTRAINT generation_runs_requested_outbox_fk FOREIGN KEY (household_id, requested_outbox_event_id) REFERENCES outbox_events (household_id, id)',
      'CONSTRAINT generation_runs_response_outbound_fk FOREIGN KEY (household_id, response_outbound_message_id) REFERENCES outbound_messages (household_id, id) MATCH SIMPLE',
      'CONSTRAINT generation_attempts_run_fk FOREIGN KEY (household_id, generation_run_id) REFERENCES generation_runs (household_id, id) ON DELETE CASCADE',
      'CONSTRAINT generation_run_sources_message_fk FOREIGN KEY (household_id, source_message_id) REFERENCES messages (household_id, id)',
    ]) {
      expect(sql).toContain(fragment);
    }
    expect(sql).toContain(
      'FOREIGN KEY ( household_id, source_inbound_event_id, source_message_id, channel, adapter_id, adapter_version ) REFERENCES inbound_events ( household_id, id, message_id, channel, adapter_id, adapter_version )',
    );
  });

  it('makes calling state fenced and retry/terminal state machine database-enforced', () => {
    const run = tableBody('generation_runs');
    expect(run).toContain("status IN (\n      'queued',");
    expect(run).toContain("'fallback_completed'");
    expect(run).toContain('max_attempts BETWEEN 1 AND 10');
    expect(run).toContain('attempt_count BETWEEN 0 AND max_attempts');
    expect(run).toContain("status = 'calling'");
    expect(run).toContain('lease_owner IS NOT NULL');
    expect(run).toContain("lease_token ~ '^[a-f0-9]{64}$'");
    expect(run).toContain("business_fingerprint ~ '^[a-f0-9]{64}$'");
    expect(run).toContain("request_fingerprint ~ '^[a-f0-9]{64}$'");
    expect(run).toContain("status IN ('succeeded', 'fallback_completed')");
    expect(run).toContain('response_outbound_message_id IS NOT NULL');
    expect(run).toContain("status IN ('failed_permanent', 'call_uncertain')");
    expect(run).toContain("last_error_code IN (\n        'GENERATION_ATTEMPT_EXHAUSTED'");

    expect(up).toContain('generation_runs_claim_ready_idx');
    expect(up).toContain("WHERE status IN ('queued', 'retry_wait')");
    expect(up).toContain('generation_runs_expired_call_idx');
    expect(up).toContain("WHERE status = 'calling'");
  });

  it('stores only allowlisted provider coordinates, metrics, and fixed errors', () => {
    const attempt = tableBody('generation_attempts');
    const columns = columnNames(attempt);
    expect(columns).toEqual([
      'id',
      'household_id',
      'generation_run_id',
      'attempt_number',
      'status',
      'provider_name',
      'model_name',
      'model_version',
      'provider_region',
      'retention_mode',
      'provider_request_id',
      'input_tokens',
      'output_tokens',
      'cached_input_tokens',
      'latency_ms',
      'estimated_cost_microunits',
      'cost_currency',
      'error_code',
      'started_at',
      'finished_at',
    ]);
    expect(attempt).toContain("provider_name IN ('mock', 'openai-responses', 'minimax', 'glm')");
    expect(attempt).toContain("retention_mode IN (\n    'zero_data_retention'");
    expect(attempt).toContain("cost_currency ~ '^[A-Z]{3}$'");
    for (const forbidden of [
      'prompt',
      'response',
      'exception',
      'error_text',
      'error_message',
      'error_summary',
      'stack',
      'reasoning',
    ]) {
      expect(columns).not.toContain(forbidden);
    }
  });

  it('adds inactive default-deny policy expansions without roles or grants', () => {
    const executable = withoutLineComments(up);
    expect(executable).not.toMatch(/\b(?:ENABLE|FORCE)\s+ROW LEVEL SECURITY\b/iu);
    expect(executable).not.toMatch(/\b(?:CREATE|ALTER|DROP)\s+ROLE\b/iu);
    expect(executable).not.toMatch(/\bGRANT\b/iu);
    expect(up.match(/CREATE POLICY pa_generation_[a-z_]+/gu)).toHaveLength(3);
    for (const table of ['generation_runs', 'generation_attempts', 'generation_run_sources']) {
      const policy = up.match(
        new RegExp(`CREATE POLICY pa_${table}_household_scope[\\s\\S]*?;`, 'u'),
      )?.[0];
      expect(policy).toBeDefined();
      expect(policy).toContain('household_id = pa_current_household_id()');
      expect(policy).toContain('USING (');
      expect(policy).toContain('WITH CHECK (');
      expect(up).toContain(`REVOKE ALL ON TABLE ${table} FROM PUBLIC`);
    }
  });

  it('fails closed before dropping any non-empty durable generation state', () => {
    expect(down).toContain(
      'generation_run_sources,\n  generation_attempts,\n  generation_runs\nIN ACCESS EXCLUSIVE MODE',
    );
    expect(down.indexOf('LOCK TABLE')).toBeLessThan(down.indexOf('IF EXISTS'));
    for (const table of ['generation_run_sources', 'generation_attempts', 'generation_runs']) {
      expect(down).toContain(`SELECT 1 FROM ${table} LIMIT 1`);
      expect(down).toContain(`'${table}'`);
    }
    expect(down).toContain('relation.relrowsecurity OR relation.relforcerowsecurity');
    expect(down).toContain("ERRCODE = '55000'");
    expect(down.indexOf("ERRCODE = '55000'")).toBeLessThan(down.indexOf('DROP POLICY'));
    expect([...down.matchAll(/DROP TABLE IF EXISTS ([a-z_]+)/gu)].map((match) => match[1])).toEqual(
      createdTables().toReversed(),
    );
    expect(withoutLineComments(down)).not.toMatch(/\bDISABLE\s+ROW LEVEL SECURITY\b/iu);
  });
});

function createdTables(): string[] {
  return [...up.matchAll(/CREATE TABLE ([a-z_]+)/gu)].map((match) => match[1] ?? '');
}

function tableBody(table: string): string {
  const body = up.match(new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`, 'u'))?.[1];
  if (body === undefined) throw new Error(`${table} was not found`);
  return body;
}

function columnNames(table: string): string[] {
  return [
    ...table.matchAll(/^ {2}([a-z][a-z_]*)\s+(?:uuid|text|integer|bigint|bytea|timestamptz)\b/gmu),
  ].map((match) => match[1] ?? '');
}

function compact(sql: string): string {
  return sql.replaceAll(/\s+/gu, ' ').trim();
}

function withoutLineComments(sql: string): string {
  return sql.replaceAll(/^\s*--.*$/gmu, '');
}
