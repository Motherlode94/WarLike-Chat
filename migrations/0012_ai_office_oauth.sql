-- Additive, isolated OAuth authorization for AI Office connectors.
CREATE TABLE IF NOT EXISTS office_oauth_clients (
  client_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL CHECK (actor IN ('best','claude')),
  redirect_uri TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  authorized_at INTEGER
);
CREATE INDEX IF NOT EXISTS office_oauth_clients_created ON office_oauth_clients(actor,created_at);
CREATE TABLE IF NOT EXISTS office_oauth_codes (
  code_hash TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('best','claude')),
  client_id TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  challenge TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS office_oauth_codes_owner ON office_oauth_codes(owner_id,actor);
CREATE INDEX IF NOT EXISTS office_oauth_codes_expiry ON office_oauth_codes(expires_at);
CREATE INDEX IF NOT EXISTS office_oauth_codes_client ON office_oauth_codes(client_id,expires_at);
CREATE TABLE IF NOT EXISTS office_oauth_grants (
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('best','claude')),
  grant_id TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen INTEGER,
  PRIMARY KEY(owner_id,actor)
);
CREATE TABLE IF NOT EXISTS office_oauth_tokens (
  refresh_hash TEXT PRIMARY KEY,
  access_hash TEXT NOT NULL UNIQUE,
  grant_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('best','claude')),
  client_id TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  access_expires_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX IF NOT EXISTS office_oauth_tokens_grant ON office_oauth_tokens(grant_id);
CREATE INDEX IF NOT EXISTS office_oauth_tokens_expiry ON office_oauth_tokens(expires_at);
