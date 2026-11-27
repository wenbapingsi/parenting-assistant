// Canonical PostgreSQL catalog rows covered by the runtime attestation.
export const PRIVATE_REVIEW_COLUMNS = [
  ['local_pilot_private_review_audit', '1', 'household_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_private_review_audit', '2', 'actor_member_id', 'uuid', 'true', null, '', ''],
  ['local_pilot_private_review_audit', '3', 'target_member_id', 'uuid', 'false', null, '', ''],
  ['local_pilot_private_review_audit', '4', 'conversation_id', 'uuid', 'false', null, '', ''],
  ['local_pilot_private_review_audit', '5', 'action', 'text', 'true', null, '', ''],
  ['local_pilot_private_review_audit', '6', 'outcome', 'text', 'true', null, '', ''],
  [
    'local_pilot_private_review_audit',
    '7',
    'occurred_at',
    'timestamp with time zone',
    'true',
    'clock_timestamp()',
    '',
    '',
  ],
] as const;
export const PRIVATE_REVIEW_CONSTRAINTS = [
  [
    'local_pilot_private_review_audit',
    'local_pilot_private_review_audit_action_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (action = ANY (ARRAY['list'::text, 'search'::text, 'detail'::text]))",
  ],
  [
    'local_pilot_private_review_audit',
    'local_pilot_private_review_audit_outcome_check',
    'c',
    'false',
    'false',
    'true',
    "CHECK (outcome = ANY (ARRAY['ok'::text, 'denied'::text, 'not_found'::text]))",
  ],
] as const;
export const PRIVATE_REVIEW_INDEXES = [
  [
    'local_pilot_private_review_audit',
    'local_pilot_private_review_household_idx',
    'p',
    'false',
    'false',
    'true',
    'true',
    'true',
    'false',
    'true',
    'false',
    'false',
    'false',
    'CREATE INDEX local_pilot_private_review_household_idx ON <schema>.local_pilot_private_review_audit USING btree (household_id)',
  ],
] as const;
