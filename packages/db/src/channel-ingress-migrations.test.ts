import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

const upSql = await readFile(
  new URL('../migrations/0004_channel_ingress.up.sql', import.meta.url),
  'utf8',
);
const downSql = await readFile(
  new URL('../migrations/0004_channel_ingress.down.sql', import.meta.url),
  'utf8',
);

function compactSql(sql: string): string {
  return sql.replaceAll(/\s+/g, ' ').trim();
}

function tableBody(table: string): string {
  const body = upSql.match(new RegExp(`CREATE TABLE ${table} \\(([\\s\\S]*?)\\n\\);`))?.[1];
  if (body === undefined) throw new Error(`Migration table ${table} was not found`);
  return body;
}

describe('persistent channel ingress migration static contract', () => {
  it('is reversible and keeps application-generated UUIDv7 identifiers', () => {
    expect(upSql.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(downSql.trim()).toMatch(/^BEGIN;[\s\S]*COMMIT;$/);
    expect(upSql).toContain('channel_callback_receipts_id_uuidv7');
    expect(upSql).toContain('onboarding_outbound_messages_id_uuidv7');
    expect(upSql).not.toMatch(/gen_random_uuid|uuid_generate_v4/i);
    expect(downSql).toContain('DROP TABLE IF EXISTS channel_callback_receipts');
    expect(downSql).toContain('DROP TABLE IF EXISTS onboarding_outbound_messages');
    expect(downSql).toContain('DROP COLUMN IF EXISTS channel_identity_id');
  });

  it('uses one service-only global fingerprint receipt without callback plaintext', () => {
    const receipt = compactSql(tableBody('channel_callback_receipts'));
    expect(receipt).toContain(
      'CONSTRAINT channel_callback_receipts_dedupe_unique UNIQUE (channel, account_fingerprint, external_event_fingerprint)',
    );
    expect(receipt).toContain('external_user_fingerprint text NOT NULL');
    expect(receipt).toContain('payload_fingerprint text NOT NULL');
    expect(receipt).toContain('disposition text NOT NULL, household_id uuid');
    expect(receipt).not.toMatch(
      /\bdisposition text NOT NULL(?: CONSTRAINT [a-z_][a-z0-9_]*)? CHECK\b/u,
    );
    expect(
      receipt.match(/\bCONSTRAINT channel_callback_receipts_disposition_check\b/gu),
    ).toHaveLength(1);
    expect(receipt).not.toMatch(/\bexternal_user_id\b/);
    expect(receipt).not.toMatch(/\bexternal_event_id\b/);
    expect(receipt).not.toMatch(/\baccount_id\b/);
    expect(receipt).not.toMatch(/\bbody\b|\bpayload\s+(?:jsonb|bytea|text)/i);
    expect(upSql).toContain('REVOKE ALL ON TABLE channel_callback_receipts FROM PUBLIC');
  });

  it('makes bound and unbound receipt references mutually exclusive', () => {
    const receipt = compactSql(tableBody('channel_callback_receipts'));
    expect(receipt).toContain(
      "disposition = 'bound' AND household_id IS NOT NULL AND member_id IS NOT NULL AND channel_identity_id IS NOT NULL AND message_id IS NOT NULL AND inbound_event_id IS NOT NULL AND outbox_event_id IS NOT NULL AND onboarding_outbound_message_id IS NULL",
    );
    expect(receipt).toContain(
      "disposition = 'unbound' AND household_id IS NULL AND member_id IS NULL AND channel_identity_id IS NULL AND message_id IS NULL AND inbound_event_id IS NULL AND outbox_event_id IS NULL AND onboarding_outbound_message_id IS NOT NULL",
    );
    expect(receipt).toContain(
      'FOREIGN KEY (household_id, channel_identity_id, member_id) REFERENCES channel_identities (household_id, id, user_id) MATCH FULL',
    );
    expect(receipt).toContain(
      'FOREIGN KEY (household_id, outbox_event_id) REFERENCES outbox_events (household_id, id) MATCH FULL',
    );
  });

  it('allows unbound identities to request only a versioned static template', () => {
    const onboarding = compactSql(tableBody('onboarding_outbound_messages'));
    expect(onboarding).toContain('account_id_ciphertext bytea NOT NULL');
    expect(onboarding).toContain('target_external_user_id_ciphertext bytea NOT NULL');
    expect(onboarding).toContain(
      "CHECK (template_key = 'identity-binding-onboarding' AND template_version = 1)",
    );
    expect(onboarding).not.toMatch(/\bhousehold_id\b|\bmember_id\b/);
    expect(onboarding).not.toMatch(/\b(?:body|payload|content)(?:_|\s+(?:text|bytea|jsonb))/i);
    expect(upSql).toContain(
      'A sender must re-resolve address_fingerprint against an active binding and membership immediately before delivery',
    );
    expect(upSql).toContain('REVOKE ALL ON TABLE onboarding_outbound_messages FROM PUBLIC');
  });

  it('closes cross-member conversation and channel-identity joins for all new messages', () => {
    const sql = compactSql(upSql);
    expect(sql).toContain(
      'CONSTRAINT conversations_household_id_member_unique UNIQUE (household_id, id, member_id)',
    );
    expect(sql).toContain(
      'CONSTRAINT channel_identities_household_id_member_unique UNIQUE (household_id, id, user_id)',
    );
    expect(sql).toContain(
      'CONSTRAINT message_conversation_member_fk FOREIGN KEY (household_id, conversation_id, member_id) REFERENCES conversations (household_id, id, member_id) NOT VALID',
    );
    expect(sql).toContain(
      'CONSTRAINT message_channel_identity_member_fk FOREIGN KEY (household_id, channel_identity_id, member_id) REFERENCES channel_identities (household_id, id, user_id) NOT VALID',
    );
    expect(sql).toContain(
      'CONSTRAINT channel_callback_receipts_message_fk FOREIGN KEY (household_id, message_id, member_id, channel_identity_id) REFERENCES messages (household_id, id, member_id, channel_identity_id) MATCH FULL',
    );
  });
});
