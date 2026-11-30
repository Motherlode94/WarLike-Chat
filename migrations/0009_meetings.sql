-- Réunions à plusieurs (maillage WebRTC) : présence des participants et signaux d'établissement en attente.
CREATE TABLE IF NOT EXISTS chat_meeting_peers(meeting_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY(meeting_id,user_id));
CREATE TABLE IF NOT EXISTS chat_meeting_signals(id INTEGER PRIMARY KEY AUTOINCREMENT, meeting_id TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, kind TEXT NOT NULL, sdp TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_chat_meeting_signals ON chat_meeting_signals(meeting_id,recipient,id);
