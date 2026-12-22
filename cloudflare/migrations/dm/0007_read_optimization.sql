-- Keep unread counts and incremental read-receipt scans on active messages only.
CREATE INDEX IF NOT EXISTS idx_direct_messages_active_conversation_created_sender ON direct_messages(conversation_id,created_at,sender_id) WHERE deleted_at IS NULL;
