-- Public-profile metadata for synthetic Bot users.
-- Bot accounts stay isolated from Supabase human profiles; handles are immutable.
ALTER TABLE bots ADD COLUMN handle TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN banner_url TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN website_url TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN social_links_json TEXT NOT NULL DEFAULT '{}';

UPDATE bots
SET handle='bot_' || lower(substr(replace(id,'-',''),1,16))
WHERE handle='';

CREATE UNIQUE INDEX IF NOT EXISTS idx_bots_handle
ON bots(handle)
WHERE handle<>'';
