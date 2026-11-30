-- Indicateur « est en train d'écrire » : une ligne par membre et par conversation, réécrite pendant la saisie.
CREATE TABLE IF NOT EXISTS chat_typing(room_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(room_id,user_id));
