CREATE TABLE event_revision (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

INSERT INTO event_revision (singleton, revision) SELECT TRUE, count(*) FROM events;
