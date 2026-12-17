-- Support cleanup of polls attached to expired posts.
CREATE INDEX IF NOT EXISTS idx_polls_post_retention ON polls(post_id,id);
