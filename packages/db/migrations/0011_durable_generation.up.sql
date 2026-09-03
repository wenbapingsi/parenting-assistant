BEGIN;

-- A generation run is durable application state, not an in-process promise.
-- The protected request is the minimum current-message text needed by the
-- provider worker.  Prompts, provider responses, and exception text are never
-- stored as provider metadata.
CREATE TABLE generation_runs (
  id uuid PRIMARY KEY
    CONSTRAINT generation_runs_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL REFERENCES households(id),
  source_inbound_event_id uuid NOT NULL,
  source_message_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  member_id uuid NOT NULL,
  binding_id uuid NOT NULL,
  requested_outbox_event_id uuid NOT NULL,
  channel text NOT NULL,
  adapter_id text NOT NULL,
  adapter_version text NOT NULL,
  membership_version integer NOT NULL CHECK (membership_version > 0),
  binding_version integer NOT NULL CHECK (binding_version > 0),
  purpose text NOT NULL,
  business_fingerprint text NOT NULL,
  request_fingerprint text NOT NULL,
  request_ciphertext bytea NOT NULL,
  response_ciphertext bytea,
  response_outbound_message_id uuid,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN (
      'queued',
      'calling',
      'retry_wait',
      'succeeded',
      'fallback_completed',
      'failed_permanent',
      'call_uncertain',
      'cancelled'
    )),
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  lease_owner text,
  lease_token text,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  completed_at timestamptz,
  CONSTRAINT generation_runs_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT generation_runs_business_unique UNIQUE (household_id, business_fingerprint),
  CONSTRAINT generation_runs_requested_outbox_unique
    UNIQUE (household_id, requested_outbox_event_id),
  CONSTRAINT generation_runs_response_outbound_unique
    UNIQUE (household_id, response_outbound_message_id),
  CONSTRAINT generation_runs_membership_fk
    FOREIGN KEY (household_id, member_id)
    REFERENCES household_memberships (household_id, user_id),
  CONSTRAINT generation_runs_binding_member_fk
    FOREIGN KEY (household_id, binding_id, member_id)
    REFERENCES channel_identities (household_id, id, user_id),
  CONSTRAINT generation_runs_conversation_member_fk
    FOREIGN KEY (household_id, conversation_id, member_id)
    REFERENCES conversations (household_id, id, member_id),
  CONSTRAINT generation_runs_source_message_fk
    FOREIGN KEY (household_id, source_message_id, member_id, binding_id)
    REFERENCES messages (household_id, id, member_id, channel_identity_id),
  CONSTRAINT generation_runs_source_event_route_fk
    FOREIGN KEY (
      household_id,
      source_inbound_event_id,
      source_message_id,
      channel,
      adapter_id,
      adapter_version
    )
    REFERENCES inbound_events (
      household_id,
      id,
      message_id,
      channel,
      adapter_id,
      adapter_version
    ),
  CONSTRAINT generation_runs_requested_outbox_fk
    FOREIGN KEY (household_id, requested_outbox_event_id)
    REFERENCES outbox_events (household_id, id),
  CONSTRAINT generation_runs_response_outbound_fk
    FOREIGN KEY (household_id, response_outbound_message_id)
    REFERENCES outbound_messages (household_id, id)
    MATCH SIMPLE,
  CONSTRAINT generation_runs_channel_check
    CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  CONSTRAINT generation_runs_adapter_id_check
    CHECK (adapter_id ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  CONSTRAINT generation_runs_adapter_version_check
    CHECK (
      length(adapter_version) BETWEEN 1 AND 32
      AND adapter_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]*$'
    ),
  CONSTRAINT generation_runs_purpose_check
    CHECK (purpose ~ '^[a-z][a-z0-9_.-]{0,63}$'),
  CONSTRAINT generation_runs_business_fingerprint_check
    CHECK (business_fingerprint ~ '^[a-f0-9]{64}$'),
  CONSTRAINT generation_runs_request_fingerprint_check
    CHECK (request_fingerprint ~ '^[a-f0-9]{64}$'),
  CONSTRAINT generation_runs_request_ciphertext_check
    CHECK (octet_length(request_ciphertext) BETWEEN 1 AND 1048640),
  CONSTRAINT generation_runs_response_ciphertext_check
    CHECK (
      response_ciphertext IS NULL
      OR octet_length(response_ciphertext) BETWEEN 1 AND 1048640
    ),
  CONSTRAINT generation_runs_attempt_budget_check
    CHECK (
      max_attempts BETWEEN 1 AND 10
      AND attempt_count BETWEEN 0 AND max_attempts
    ),
  CONSTRAINT generation_runs_status_attempt_check
    CHECK (
      (status = 'queued' AND attempt_count = 0)
      OR (status = 'retry_wait' AND attempt_count BETWEEN 1 AND max_attempts - 1)
      OR (status IN ('calling', 'succeeded', 'fallback_completed', 'failed_permanent', 'call_uncertain')
          AND attempt_count BETWEEN 1 AND max_attempts)
      OR (status = 'cancelled' AND attempt_count BETWEEN 0 AND max_attempts)
    ),
  CONSTRAINT generation_runs_lease_state_check
    CHECK (
      (
        status = 'calling'
        AND lease_owner IS NOT NULL
        AND lease_token IS NOT NULL
        AND lease_expires_at IS NOT NULL
      )
      OR (
        status <> 'calling'
        AND lease_owner IS NULL
        AND lease_token IS NULL
        AND lease_expires_at IS NULL
      )
    ),
  CONSTRAINT generation_runs_lease_owner_check
    CHECK (
      lease_owner IS NULL
      OR (
        length(lease_owner) BETWEEN 1 AND 128
        AND lease_owner ~ '^[a-z][a-z0-9_.:-]*$'
      )
    ),
  CONSTRAINT generation_runs_lease_token_check
    CHECK (lease_token IS NULL OR lease_token ~ '^[a-f0-9]{64}$'),
  CONSTRAINT generation_runs_error_code_check
    CHECK (
      last_error_code IS NULL
      OR last_error_code IN (
        'GENERATION_ATTEMPT_EXHAUSTED',
        'GENERATION_AUTHORIZATION_REVOKED',
        'GENERATION_CALL_OUTCOME_UNKNOWN',
        'GENERATION_OUTPUT_INVALID',
        'GENERATION_PROVIDER_AUTHENTICATION_FAILED',
        'GENERATION_PROVIDER_RATE_LIMITED',
        'GENERATION_PROVIDER_REJECTED',
        'GENERATION_PROVIDER_TIMEOUT',
        'GENERATION_PROVIDER_UNAVAILABLE',
        'GENERATION_SAFETY_REJECTED',
        'GENERATION_WORKER_ABORTED'
      )
    ),
  CONSTRAINT generation_runs_failure_state_check
    CHECK (
      (status IN ('queued', 'calling', 'succeeded') AND last_error_code IS NULL)
      OR (status IN ('retry_wait', 'fallback_completed', 'failed_permanent', 'call_uncertain', 'cancelled')
          AND last_error_code IS NOT NULL)
    ),
  CONSTRAINT generation_runs_response_state_check
    CHECK (
      (
        status IN ('succeeded', 'fallback_completed')
        AND response_ciphertext IS NOT NULL
        AND response_outbound_message_id IS NOT NULL
      )
      OR (
        status IN ('failed_permanent', 'call_uncertain')
        AND response_ciphertext IS NULL
      )
      OR (
        status IN ('queued', 'calling', 'retry_wait', 'cancelled')
        AND response_ciphertext IS NULL
        AND response_outbound_message_id IS NULL
      )
    ),
  CONSTRAINT generation_runs_completion_state_check
    CHECK (
      (status IN ('succeeded', 'fallback_completed', 'failed_permanent', 'call_uncertain', 'cancelled')
       AND completed_at IS NOT NULL)
      OR (status IN ('queued', 'calling', 'retry_wait') AND completed_at IS NULL)
    ),
  CONSTRAINT generation_runs_time_check
    CHECK (
      created_at <= updated_at
      AND (completed_at IS NULL OR created_at <= completed_at)
      AND (lease_expires_at IS NULL OR created_at < lease_expires_at)
    )
);

COMMENT ON TABLE generation_runs IS
  'Household-scoped durable generation state. Request/response bodies are context-bound ciphertext; provider calls occur outside database transactions.';
COMMENT ON COLUMN generation_runs.last_error_code IS
  'Fixed machine category only. Exception text, provider response text, and prompt excerpts are prohibited.';

CREATE TABLE generation_attempts (
  id uuid PRIMARY KEY
    CONSTRAINT generation_attempts_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  household_id uuid NOT NULL,
  generation_run_id uuid NOT NULL,
  attempt_number integer NOT NULL CHECK (attempt_number BETWEEN 1 AND 10),
  status text NOT NULL CHECK (status IN (
    'calling',
    'succeeded',
    'retryable_failure',
    'permanent_failure',
    'call_uncertain'
  )),
  provider_name text NOT NULL,
  model_name text NOT NULL,
  model_version text NOT NULL,
  provider_region text NOT NULL,
  retention_mode text NOT NULL CHECK (retention_mode IN (
    'zero_data_retention',
    'contractual_no_training',
    'provider_default'
  )),
  provider_request_id text,
  input_tokens integer,
  output_tokens integer,
  cached_input_tokens integer,
  latency_ms integer,
  estimated_cost_microunits bigint,
  cost_currency text,
  error_code text,
  started_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  finished_at timestamptz,
  CONSTRAINT generation_attempts_household_id_unique UNIQUE (household_id, id),
  CONSTRAINT generation_attempts_run_attempt_unique
    UNIQUE (household_id, generation_run_id, attempt_number),
  CONSTRAINT generation_attempts_run_fk
    FOREIGN KEY (household_id, generation_run_id)
    REFERENCES generation_runs (household_id, id)
    ON DELETE CASCADE,
  CONSTRAINT generation_attempts_provider_name_check
    CHECK (provider_name IN ('mock', 'openai-responses', 'minimax', 'glm')),
  CONSTRAINT generation_attempts_model_name_check
    CHECK (
      length(model_name) BETWEEN 1 AND 128
      AND model_name ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]*$'
    ),
  CONSTRAINT generation_attempts_model_version_check
    CHECK (
      length(model_version) BETWEEN 1 AND 64
      AND model_version ~ '^[A-Za-z0-9][A-Za-z0-9._:-]*$'
    ),
  CONSTRAINT generation_attempts_provider_region_check
    CHECK (
      length(provider_region) BETWEEN 2 AND 64
      AND provider_region ~ '^[a-z0-9][a-z0-9._-]*$'
    ),
  CONSTRAINT generation_attempts_provider_request_id_check
    CHECK (
      provider_request_id IS NULL
      OR (
        length(provider_request_id) BETWEEN 1 AND 200
        AND provider_request_id ~ '^[A-Za-z0-9][A-Za-z0-9._:/-]*$'
      )
    ),
  CONSTRAINT generation_attempts_token_check
    CHECK (
      (input_tokens IS NULL OR input_tokens BETWEEN 0 AND 1000000)
      AND (output_tokens IS NULL OR output_tokens BETWEEN 0 AND 1000000)
      AND (cached_input_tokens IS NULL OR cached_input_tokens BETWEEN 0 AND 1000000)
      AND (input_tokens IS NULL OR cached_input_tokens IS NULL OR cached_input_tokens <= input_tokens)
    ),
  CONSTRAINT generation_attempts_latency_check
    CHECK (latency_ms IS NULL OR latency_ms BETWEEN 0 AND 900000),
  CONSTRAINT generation_attempts_cost_check
    CHECK (
      (estimated_cost_microunits IS NULL AND cost_currency IS NULL)
      OR (
        estimated_cost_microunits BETWEEN 0 AND 9000000000000000
        AND cost_currency ~ '^[A-Z]{3}$'
      )
    ),
  CONSTRAINT generation_attempts_error_code_check
    CHECK (
      error_code IS NULL
      OR error_code IN (
        'GENERATION_ATTEMPT_EXHAUSTED',
        'GENERATION_CALL_OUTCOME_UNKNOWN',
        'GENERATION_OUTPUT_INVALID',
        'GENERATION_PROVIDER_AUTHENTICATION_FAILED',
        'GENERATION_PROVIDER_RATE_LIMITED',
        'GENERATION_PROVIDER_REJECTED',
        'GENERATION_PROVIDER_TIMEOUT',
        'GENERATION_PROVIDER_UNAVAILABLE',
        'GENERATION_SAFETY_REJECTED',
        'GENERATION_WORKER_ABORTED'
      )
    ),
  CONSTRAINT generation_attempts_terminal_state_check
    CHECK (
      (status = 'calling' AND finished_at IS NULL AND error_code IS NULL)
      OR (status = 'succeeded' AND finished_at IS NOT NULL AND error_code IS NULL)
      OR (status IN ('retryable_failure', 'permanent_failure', 'call_uncertain')
          AND finished_at IS NOT NULL AND error_code IS NOT NULL)
    ),
  CONSTRAINT generation_attempts_time_check
    CHECK (finished_at IS NULL OR started_at <= finished_at)
);

COMMENT ON TABLE generation_attempts IS
  'One allowlisted provider selection and bounded metric record per call attempt; no prompt, response, exception, or free-text error field exists.';

CREATE TABLE generation_run_sources (
  household_id uuid NOT NULL,
  generation_run_id uuid NOT NULL,
  source_message_id uuid NOT NULL,
  source_ordinal integer NOT NULL CHECK (source_ordinal BETWEEN 0 AND 31),
  source_role text NOT NULL CHECK (source_role IN ('current_request', 'shared_context')),
  observed_visibility text NOT NULL
    CHECK (observed_visibility IN ('household_shared', 'member_private')),
  created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  PRIMARY KEY (household_id, generation_run_id, source_message_id),
  CONSTRAINT generation_run_sources_run_ordinal_unique
    UNIQUE (household_id, generation_run_id, source_ordinal),
  CONSTRAINT generation_run_sources_run_fk
    FOREIGN KEY (household_id, generation_run_id)
    REFERENCES generation_runs (household_id, id)
    ON DELETE CASCADE,
  CONSTRAINT generation_run_sources_message_fk
    FOREIGN KEY (household_id, source_message_id)
    REFERENCES messages (household_id, id)
);

COMMENT ON TABLE generation_run_sources IS
  'Payload-free disclosure manifest. The first slice records only the authoritative current request message.';

CREATE INDEX generation_runs_claim_ready_idx
  ON generation_runs (household_id, available_at, created_at, id)
  WHERE status IN ('queued', 'retry_wait');

CREATE INDEX generation_runs_expired_call_idx
  ON generation_runs (household_id, lease_expires_at, id)
  WHERE status = 'calling';

CREATE INDEX generation_runs_operator_terminal_idx
  ON generation_runs (household_id, updated_at DESC, id)
  WHERE status IN ('failed_permanent', 'call_uncertain', 'cancelled');

CREATE INDEX generation_attempts_run_idx
  ON generation_attempts (household_id, generation_run_id, attempt_number DESC);

-- This is an expand-only policy checkpoint matching 0010.  It deliberately
-- does not enable or force row security and does not create roles or grants.
CREATE POLICY pa_generation_runs_household_scope
  ON generation_runs
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_generation_attempts_household_scope
  ON generation_attempts
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

CREATE POLICY pa_generation_run_sources_household_scope
  ON generation_run_sources
  FOR ALL
  TO PUBLIC
  USING (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  )
  WITH CHECK (
    current_user IN ('tenant_runtime', 'worker_runtime', 'operator')
    AND household_id = pa_current_household_id()
  );

REVOKE ALL ON TABLE generation_runs FROM PUBLIC;
REVOKE ALL ON TABLE generation_attempts FROM PUBLIC;
REVOKE ALL ON TABLE generation_run_sources FROM PUBLIC;

COMMIT;
