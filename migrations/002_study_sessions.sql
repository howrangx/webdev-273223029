-- Scheduled meetings of a study group for slice 2.

CREATE TABLE study_sessions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  group_id bigint NOT NULL REFERENCES study_groups (id) ON DELETE CASCADE,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  place text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX study_sessions_group_id_starts_at_idx ON study_sessions (group_id, starts_at);
