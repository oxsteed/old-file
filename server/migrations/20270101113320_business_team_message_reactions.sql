-- Authoritative business-only team messages. No mirrored customer or guest IDs.
CREATE TABLE business_message_reactions (
 message_id UUID NOT NULL REFERENCES business_messages(id) ON DELETE CASCADE,
 user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reaction SMALLINT NOT NULL CHECK(reaction BETWEEN 1 AND 6),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(message_id,user_id,reaction)
);
