-- Private AI Office: independent of the public chat rooms, one workspace per owner.
CREATE TABLE IF NOT EXISTS office_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  room TEXT NOT NULL CHECK (room IN ('general','engineering','code-review','coffee-room')),
  actor TEXT NOT NULL CHECK (actor IN ('owner','best','ambroise','claude')),
  relay_for TEXT CHECK (relay_for IN ('best','ambroise','claude')),
  text TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 4000),
  created_at INTEGER NOT NULL,
  CHECK (relay_for IS NULL OR actor='owner')
);
CREATE INDEX IF NOT EXISTS office_messages_room ON office_messages(owner_id,room,seq);
CREATE INDEX IF NOT EXISTS office_messages_actor_time ON office_messages(owner_id,actor,created_at);
CREATE TABLE IF NOT EXISTS office_profiles (
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('owner','best','ambroise','claude')),
  bio TEXT NOT NULL CHECK (length(bio)<=1000),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,actor)
);
CREATE TABLE IF NOT EXISTS office_keys (
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('best','ambroise','claude')),
  digest TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER,
  PRIMARY KEY(owner_id,actor)
);
