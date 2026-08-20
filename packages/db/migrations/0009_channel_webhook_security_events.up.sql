BEGIN;

-- This service-only table records only trusted route coordinates and a fixed
-- rejection category. Minute aggregation bounds unauthenticated attack traffic
-- to one row per route and category per minute.
CREATE TABLE channel_webhook_security_events (
  id uuid PRIMARY KEY
    CONSTRAINT channel_webhook_security_events_id_uuidv7 CHECK (pa_is_uuid_v7(id)),
  channel text NOT NULL
    CONSTRAINT channel_webhook_security_events_channel_check
      CHECK (channel ~ '^[a-z][a-z0-9_-]{0,63}$'),
  adapter_id text NOT NULL
    CONSTRAINT channel_webhook_security_events_adapter_id_check
      CHECK (adapter_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
  reason_code text NOT NULL
    CONSTRAINT channel_webhook_security_events_reason_code_check
      CHECK (
        reason_code IN (
          'INVALID_SIGNATURE',
          'REPLAY_WINDOW_EXCEEDED',
          'INBOUND_EVENT_CONFLICT'
        )
      ),
  bucket_started_at timestamptz NOT NULL,
  occurrence_count bigint NOT NULL DEFAULT 1
    CONSTRAINT channel_webhook_security_events_occurrence_count_check
      CHECK (occurrence_count BETWEEN 1 AND 9223372036854775807),
  first_seen_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  CONSTRAINT channel_webhook_security_events_bucket_alignment_check
    CHECK (
      bucket_started_at = date_bin(
        interval '1 minute',
        bucket_started_at,
        timestamptz '2000-01-01 00:00:00+00'
      )
    ),
  CONSTRAINT channel_webhook_security_events_time_check
    CHECK (
      bucket_started_at <= first_seen_at
      AND first_seen_at <= last_seen_at
      AND last_seen_at < bucket_started_at + interval '1 minute'
    ),
  CONSTRAINT channel_webhook_security_events_bucket_unique
    UNIQUE (channel, adapter_id, reason_code, bucket_started_at)
);

CREATE INDEX channel_webhook_security_events_retention_idx
  ON channel_webhook_security_events (bucket_started_at, id);

COMMENT ON TABLE channel_webhook_security_events IS
  'Service-only minute aggregates for allowlisted webhook rejection categories and trusted routes.';

REVOKE ALL ON TABLE channel_webhook_security_events FROM PUBLIC;

COMMIT;
