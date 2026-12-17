-- Support global age/deleted-at scans and message-pin lookups for retention.
CREATE INDEX IF NOT EXISTS idx_community_messages_retention_created ON community_messages(created_at,id);
CREATE INDEX IF NOT EXISTS idx_community_messages_retention_deleted ON community_messages(deleted_at,id);
CREATE INDEX IF NOT EXISTS idx_community_pins_message ON community_pins(message_id);
