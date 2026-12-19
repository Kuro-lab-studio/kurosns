-- Durable author notices for moderator-enforced content removal.
-- Worker also creates this table on demand during a deployment transition.
CREATE TABLE IF NOT EXISTS moderation_notification_outbox (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL UNIQUE,
  recipient_id TEXT NOT NULL,
  actor_id TEXT,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  reason_text TEXT NOT NULL,
  reason_detail TEXT NOT NULL DEFAULT '',
  moderator_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'prepared',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  delivery_state TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  sent_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_moderation_notification_outbox_state
  ON moderation_notification_outbox(state, created_at);
