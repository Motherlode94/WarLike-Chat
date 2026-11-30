-- Modification de ses propres messages : date de la dernière modification, pour l'afficher et la propager aux membres connectés.
CREATE TABLE IF NOT EXISTS chat_edits(message_id TEXT PRIMARY KEY REFERENCES chat_messages(id), room_id TEXT NOT NULL, edited_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_chat_edits_room ON chat_edits(room_id,edited_at);
