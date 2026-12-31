-- Reading a page acknowledges exactly its returned messages, never unseen rows.
ALTER TABLE career_messages ADD COLUMN IF NOT EXISTS recipient_read_at TIMESTAMPTZ;
UPDATE career_messages m
SET recipient_read_at = CASE WHEN m.sender_side='employer' THEN t.candidate_last_read_at ELSE t.team_last_read_at END
FROM career_message_threads t
WHERE m.thread_id=t.id AND m.recipient_read_at IS NULL
AND m.created_at <= CASE WHEN m.sender_side='employer' THEN t.candidate_last_read_at ELSE t.team_last_read_at END;
