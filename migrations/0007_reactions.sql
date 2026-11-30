-- Réactions aux messages : une ligne par membre et par émoji.
CREATE TABLE IF NOT EXISTS chat_reactions(message_id TEXT NOT NULL REFERENCES chat_messages(id), user_id TEXT NOT NULL, emoji TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(message_id,user_id,emoji));
