CREATE TABLE IF NOT EXISTS community_notification_preferences (
  user_id TEXT NOT NULL,
  community_id TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, community_id)
);

CREATE INDEX IF NOT EXISTS idx_community_notification_preferences_community
  ON community_notification_preferences(community_id, user_id);
