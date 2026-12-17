-- Support global age/deleted-at scans and message-pin lookups for retention.
CREATE INDEX IF NOT EXISTS idx_group_messages_retention_created ON group_messages(created_at,id);
CREATE INDEX IF NOT EXISTS idx_group_messages_retention_deleted ON group_messages(deleted_at,id);
CREATE INDEX IF NOT EXISTS idx_group_pins_message ON group_pins(message_id);
