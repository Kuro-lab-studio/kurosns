-- Support saved-thread checks during the bounded post retention sweep.
CREATE INDEX IF NOT EXISTS idx_post_bookmarks_post_retention ON post_bookmarks(post_id);
