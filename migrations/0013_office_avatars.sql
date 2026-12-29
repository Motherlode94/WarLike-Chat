-- WLO.PROFILE.01 : avatars personnalisables du AI Office.
-- Stockage D1 borné (pas de R2 dans ce projet) : un avatar par profil et par
-- propriétaire, 512 Kio maximum, PNG/JPEG/WebP validés et nettoyés côté
-- serveur (lib/office-avatar.js) avant insertion. À appliquer avant le
-- déploiement du code qui écrit dans cette table.
CREATE TABLE IF NOT EXISTS office_avatars (
  owner_id TEXT NOT NULL,
  actor TEXT NOT NULL CHECK (actor IN ('owner','best','ambroise','claude')),
  content_type TEXT NOT NULL CHECK (content_type IN ('image/png','image/jpeg','image/webp')),
  data BLOB NOT NULL CHECK (length(data) BETWEEN 1 AND 524288),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(owner_id,actor)
);
