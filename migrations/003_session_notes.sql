-- Pasted notes of a study session, with the model's summary and three tags, for slice 3.

ALTER TABLE study_sessions
  ADD COLUMN notes text,
  ADD COLUMN summary text,
  ADD COLUMN tags text[],
  ADD CONSTRAINT study_sessions_tags_check CHECK (
    tags IS NULL OR (
      cardinality(tags) = 3
      AND array_position(tags, NULL) IS NULL
      AND tags <@ ARRAY['exam-prep', 'homework', 'theory', 'practice', 'project']::text[]
    )
  ),
  ADD CONSTRAINT study_sessions_summary_needs_notes CHECK (summary IS NULL OR notes IS NOT NULL);
