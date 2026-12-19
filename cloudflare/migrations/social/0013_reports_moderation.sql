-- Add moderation metadata without rewriting or deleting existing reports.
ALTER TABLE reports ADD COLUMN details TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN reviewed_by TEXT;
ALTER TABLE reports ADD COLUMN reviewed_at INTEGER;
ALTER TABLE reports ADD COLUMN resolution_note TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_reports_reporter_created
  ON reports(reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_target
  ON reports(target_type, target_id, created_at DESC);
