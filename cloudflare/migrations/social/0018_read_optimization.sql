-- Avoid scanning already-read notifications when calculating unread totals.
CREATE INDEX IF NOT EXISTS idx_notifications_unread_user_created ON notifications(user_id,created_at DESC) WHERE read_at IS NULL;
