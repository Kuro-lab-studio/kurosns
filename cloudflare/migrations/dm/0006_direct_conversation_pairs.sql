-- Prevent concurrent requests from creating duplicate one-to-one DM conversations.
CREATE TABLE IF NOT EXISTS direct_conversation_pairs(
  pair_key TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Preserve existing conversations. When historical duplicates exist, point new
-- requests at the most recently active direct conversation for that pair.
INSERT OR IGNORE INTO direct_conversation_pairs(pair_key,conversation_id,created_at)
SELECT
  p1.user_id||':'||p2.user_id,
  c.id,
  c.created_at
FROM direct_conversations c
JOIN direct_participants p1 ON p1.conversation_id=c.id
JOIN direct_participants p2 ON p2.conversation_id=c.id AND p1.user_id<p2.user_id
WHERE c.kind='direct'
  AND (SELECT COUNT(*) FROM direct_participants pc WHERE pc.conversation_id=c.id)=2
ORDER BY c.updated_at DESC,c.created_at DESC,c.id DESC;
