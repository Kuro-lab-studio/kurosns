-- Tracks KURO SNS user-uploaded Cloudinary files for their 30-day retention window.
-- Shared sticker packs live under kurosns/stickers and are deliberately excluded.
CREATE TABLE IF NOT EXISTS kurosns_media_retention_queue (
  asset_key TEXT PRIMARY KEY,
  public_id TEXT NOT NULL,
  resource_type TEXT NOT NULL CHECK(resource_type IN ('image','video','raw')),
  created_at INTEGER NOT NULL,
  due_at INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'upload',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE INDEX IF NOT EXISTS idx_kurosns_media_retention_due
  ON kurosns_media_retention_queue(due_at, resource_type);
