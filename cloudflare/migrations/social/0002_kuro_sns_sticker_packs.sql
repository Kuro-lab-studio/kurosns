-- KURO SNS custom sticker packs. SNS social D1 is the source of truth.
CREATE TABLE IF NOT EXISTS kuro_sns_sticker_packs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  stickers_json TEXT NOT NULL,
  is_published INTEGER NOT NULL DEFAULT 0 CHECK (is_published IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS kuro_sns_sticker_packs_public_sort_idx
  ON kuro_sns_sticker_packs(is_published, sort_order, updated_at DESC);
CREATE INDEX IF NOT EXISTS kuro_sns_sticker_packs_created_by_idx
  ON kuro_sns_sticker_packs(created_by, created_at DESC);
