-- Owner sign-in: an emailed link (single use, 20 minutes) and a 30-day session. Only sha256 of each token is kept.
CREATE TABLE IF NOT EXISTS owner_links (
  token_hash  TEXT PRIMARY KEY,
  contact_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);
CREATE INDEX IF NOT EXISTS owner_links_contact ON owner_links (contact_id, created_at);
CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash  TEXT PRIMARY KEY,
  contact_id  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
