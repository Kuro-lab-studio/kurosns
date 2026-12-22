-- Speed up per-page repost aggregates and user repost-state lookups.
CREATE INDEX IF NOT EXISTS idx_post_reposts_post_user ON post_reposts(post_id,user_id);
