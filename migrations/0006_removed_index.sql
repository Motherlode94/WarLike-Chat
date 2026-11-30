-- Rend peu coûteuse la synchronisation des messages retirés par la modération (GET /api/messages?since=…).
CREATE INDEX IF NOT EXISTS idx_chat_messages_removed ON chat_messages(room_id,deleted_at) WHERE deleted_at IS NOT NULL;
