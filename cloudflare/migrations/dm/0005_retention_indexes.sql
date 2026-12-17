-- Support global age/deleted-at scans and message-pin lookups for retention.
CREATE INDEX IF NOT EXISTS idx_direct_messages_retention_created ON direct_messages(created_at,id);
CREATE INDEX IF NOT EXISTS idx_direct_messages_retention_deleted ON direct_messages(deleted_at,id);
CREATE INDEX IF NOT EXISTS idx_direct_pins_message ON direct_pins(message_id);
