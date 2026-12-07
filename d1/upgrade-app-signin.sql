-- iPhone app sign-in: a 6-digit code by email (10 minutes, one use, 5 tries), traded for a bearer token.
-- who = "tenant:<portal tenant id>" or "staff:<email>". Only a hash of each code is kept.
CREATE TABLE IF NOT EXISTS app_codes (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  who         TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  tries       INTEGER NOT NULL DEFAULT 0,
  used_at     TEXT
);
CREATE INDEX IF NOT EXISTS app_codes_who ON app_codes (who, created_at);
