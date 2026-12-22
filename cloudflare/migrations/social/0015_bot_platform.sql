-- KURO SNS external Bot platform.
-- Bot ownership is linked to Supabase Auth UUIDs; Bot identities are synthetic UUIDs
-- stored only in community message author_id + payload metadata (not public.profiles).
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  bot_user_id TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon_url TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'utility',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending','approved','rejected','suspended','deleted')),
  submitted_at INTEGER,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  review_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bots_owner_updated ON bots(owner_user_id,status,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_bots_directory ON bots(visibility,status,created_at DESC);

CREATE TABLE IF NOT EXISTS bot_tokens (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bot_tokens_bot_created ON bot_tokens(bot_id,created_at DESC);

CREATE TABLE IF NOT EXISTS bot_installations (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL,
  community_id TEXT NOT NULL,
  installed_by TEXT NOT NULL,
  permissions_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','removed')),
  installed_at INTEGER NOT NULL,
  revoked_at INTEGER,
  UNIQUE(bot_id,community_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_installations_community ON bot_installations(community_id,status,installed_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_installations_bot ON bot_installations(bot_id,status);

CREATE TABLE IF NOT EXISTS bot_commands (
  bot_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(bot_id,name)
);
CREATE INDEX IF NOT EXISTS idx_bot_commands_enabled ON bot_commands(name,enabled,bot_id);

CREATE TABLE IF NOT EXISTS bot_webhooks (
  bot_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  secret_ciphertext TEXT NOT NULL,
  secret_iv TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_delivery_at INTEGER,
  last_status_code INTEGER,
  last_error TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS bot_api_rate_limits (
  bot_id TEXT NOT NULL,
  bucket TEXT NOT NULL DEFAULT 'default',
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(bot_id,bucket)
);
CREATE INDEX IF NOT EXISTS idx_bot_api_rate_limits_window ON bot_api_rate_limits(window_start);
