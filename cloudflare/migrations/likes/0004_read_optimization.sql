-- Cover per-page like counts and the current user's liked state.
CREATE INDEX IF NOT EXISTS idx_post_reactions_post_reaction_user ON post_reactions(post_id,reaction,user_id);
