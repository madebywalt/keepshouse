-- For installs set up before door notices: run once with
-- npx wrangler d1 execute keepshouse --remote --file=d1/upgrade-door-notices.sql

-- Door notices: a code per unit, printed on the notice slid under the tenant's door (only its hash is kept).
CREATE TABLE IF NOT EXISTS door_codes (
  code_hash   TEXT PRIMARY KEY,
  property    TEXT NOT NULL,
  unit        TEXT NOT NULL,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  tries       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS door_codes_unit ON door_codes (property, unit);
-- A tenant used a door code with an email that isn't on file for the unit: staff approve it on the Rent portal page.
CREATE TABLE IF NOT EXISTS join_requests (
  id          TEXT PRIMARY KEY,
  property    TEXT NOT NULL,
  unit        TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TEXT NOT NULL,
  decided_by  TEXT,
  decided_at  TEXT
);
