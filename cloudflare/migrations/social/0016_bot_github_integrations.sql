-- GitHub webhooks attached to an individual KURO SNS Bot.
-- Each Bot can connect multiple repositories and route them to an installed community channel.
CREATE TABLE IF NOT EXISTS bot_integrations (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('github')),
  name TEXT NOT NULL DEFAULT '',
  repository_full_name TEXT NOT NULL,
  community_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_event_at INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  UNIQUE(bot_id,provider,repository_full_name)
);
CREATE INDEX IF NOT EXISTS idx_bot_integrations_bot_provider ON bot_integrations(bot_id,provider,active,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_integrations_repository ON bot_integrations(repository_full_name,provider,active);

CREATE TABLE IF NOT EXISTS bot_integration_deliveries (
  id TEXT PRIMARY KEY,
  integration_id TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing','delivered','ignored','failed')),
  received_at INTEGER NOT NULL,
  delivered_at INTEGER,
  error TEXT NOT NULL DEFAULT '',
  UNIQUE(integration_id,delivery_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_integration_deliveries_received ON bot_integration_deliveries(integration_id,received_at DESC);
