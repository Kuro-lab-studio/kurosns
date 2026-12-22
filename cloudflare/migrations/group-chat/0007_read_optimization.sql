-- Keep group unread counts and incremental read-receipt scans on active messages only.
CREATE INDEX IF NOT EXISTS idx_group_messages_active_group_created_sender ON group_messages(group_id,created_at,sender_id) WHERE deleted_at IS NULL;
