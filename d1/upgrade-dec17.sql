-- Keeps House upgrade (December 17): tenant language, tenant details, building tickets, photos in messages and
-- payments by email. Run once on an existing install: npx wrangler d1 execute <db> --remote --file d1/upgrade-dec17.sql

-- Each tenant's language (en = English, ht = Haitian Creole), chosen on the welcome form or set on the tenant's page.
-- Door notices print in it.
ALTER TABLE leases ADD COLUMN lang TEXT;

-- 038: tenant details. Tenants keep them in Account; staff see them on the tenant page.
-- Not collected: Social Security numbers, ID photos, bank details, income.
CREATE TABLE IF NOT EXISTS tenant_profiles (
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  tenant        TEXT NOT NULL,               -- name on the lease when confirmed
  data          TEXT NOT NULL DEFAULT '{}',  -- JSON: legal_first, legal_last, preferred, dob, email, phone, texts_ok, em_name, em_rel, em_phone, adults[], pets, pets_type, vehicle{make,color,plate}
  changed       TEXT NOT NULL DEFAULT '[]',  -- JSON: fields the tenant changed from our records, for Tenant Care to review
  confirmed_at  TEXT,
  confirmed_by  TEXT,
  reviewed_at   TEXT,
  reviewed_by   TEXT,
  PRIMARY KEY (property, unit, tenant)
);

-- 039: building tickets for tenants and ticket type.
-- area: where a common-area ticket is (hallway, stairs, entry, laundry, basement, outside, roof, other); '' for a unit.
-- tenant_hidden: staff switch "Hide from tenants" for a common-area ticket. kind: repair (default) or improvement.
ALTER TABLE work_orders ADD COLUMN area TEXT NOT NULL DEFAULT '';
ALTER TABLE work_orders ADD COLUMN tenant_hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE work_orders ADD COLUMN kind TEXT NOT NULL DEFAULT 'repair';
-- "Me too" on a building ticket: one per home.
CREATE TABLE IF NOT EXISTS ticket_metoo (
  work_order_id TEXT NOT NULL,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (work_order_id, property, unit)
);

-- 040: photos in messages (iMessage style, photos show inline).
CREATE TABLE IF NOT EXISTS message_photos (
  id          TEXT PRIMARY KEY,
  message_id  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  data        BLOB NOT NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS message_photos_msg_idx ON message_photos (message_id);

-- 041: payments by email. Bank and app payment notices (Zelle, Venmo, Cash App, Chase) become
-- "Payments to confirm" on Rent; nothing posts to a ledger until staff tap Confirm. A transaction number is never used twice.
CREATE TABLE IF NOT EXISTS payment_inbox (
  id           TEXT PRIMARY KEY,
  source       TEXT NOT NULL,              -- Zelle | Venmo | Cash App | ACH
  sender       TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  sent_on      TEXT NOT NULL,              -- YYYY-MM-DD
  txn          TEXT,                       -- the bank's transaction number
  subject      TEXT NOT NULL DEFAULT '',
  property     TEXT, unit TEXT,            -- the matched (or picked) tenant's home
  status       TEXT NOT NULL DEFAULT 'pending',   -- pending | confirmed | dismissed
  payment_id   TEXT,
  decided_by   TEXT, decided_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS payment_inbox_txn ON payment_inbox (source, txn) WHERE txn IS NOT NULL;
-- A sender's name as the bank shows it, set once by staff, e.g. "ALBERT GITTENS" = that tenant's home.
CREATE TABLE IF NOT EXISTS payer_aliases (
  alias      TEXT PRIMARY KEY,             -- upper case
  property   TEXT NOT NULL, unit TEXT NOT NULL,
  created_by TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
