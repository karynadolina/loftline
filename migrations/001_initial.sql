CREATE TABLE events (
  id BIGSERIAL PRIMARY KEY,
  dedup_key TEXT NOT NULL UNIQUE,
  payload_hash TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('race', 'arrival', 'power_on', 'clock_check', 'ring_replaced')),
  timer_id TEXT,
  sequence_no BIGINT,
  race_id TEXT,
  payload JSONB NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((timer_id IS NULL) = (sequence_no IS NULL))
);

CREATE UNIQUE INDEX events_timer_sequence ON events (timer_id, sequence_no) WHERE timer_id IS NOT NULL;
CREATE INDEX events_race_id ON events (race_id) WHERE race_id IS NOT NULL;
CREATE INDEX events_event_type ON events (event_type);

CREATE TABLE race_settings (
  race_id TEXT PRIMARY KEY,
  name TEXT,
  closed_at TIMESTAMPTZ
);

CREATE TABLE simulation_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  scenario TEXT NOT NULL DEFAULT 'mixed' CHECK (scenario IN ('mixed', 'clean', 'power_cut', 'late_delivery', 'ring_change')),
  interval_ms INTEGER NOT NULL DEFAULT 1500 CHECK (interval_ms BETWEEN 100 AND 10000),
  seed INTEGER NOT NULL DEFAULT 42 CHECK (seed >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  last_seen_at TIMESTAMPTZ,
  current_race_id TEXT,
  sent_events BIGINT NOT NULL DEFAULT 0 CHECK (sent_events >= 0)
);

INSERT INTO simulation_settings (singleton) VALUES (TRUE);
