-- Keeps House database schema. Apply once to a new D1 database:
--   npx wrangler d1 execute keepshouse --remote --file=d1/schema.sql

CREATE TABLE alerts (
  id          TEXT PRIMARY KEY,
  scope       TEXT NOT NULL,
  building    TEXT,
  property    TEXT,
  unit        TEXT,
  level       TEXT NOT NULL DEFAULT 'info',
  message     TEXT NOT NULL,
  starts_at   TEXT NOT NULL,
  ends_at     TEXT NOT NULL,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  removed_at  TEXT,
  removed_by  TEXT
);

CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE balances (
  property       TEXT NOT NULL,
  unit           TEXT NOT NULL,
  tenant         TEXT NOT NULL,
  opening_cents  INTEGER NOT NULL,
  as_of          TEXT NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  set_by         TEXT NOT NULL DEFAULT '',
  set_at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (property, unit)
);

CREATE TABLE buildings (
  property    TEXT PRIMARY KEY,
  name        TEXT NOT NULL DEFAULT '',
  owner       TEXT NOT NULL DEFAULT '',
  fin_id     TEXT,
  sort        INTEGER NOT NULL DEFAULT 999,
  hidden      INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, owner_id TEXT);

CREATE TABLE charges (
  id           TEXT PRIMARY KEY,
  property     TEXT NOT NULL,
  unit         TEXT NOT NULL,
  tenant       TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('late_fee', 'charge', 'credit', 'last_month')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents != 0),
  on_date      TEXT NOT NULL,
  period       TEXT,
  note         TEXT NOT NULL DEFAULT '',
  approved_by  TEXT NOT NULL DEFAULT '',
  approved_on  TEXT,
  created_by   TEXT NOT NULL DEFAULT '',
  voided_at    TEXT,
  voided_by    TEXT NOT NULL DEFAULT '',
  void_reason  TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE "contacts" (
  id          TEXT PRIMARY KEY,
  kind        TEXT NOT NULL CHECK (kind IN ('vendor', 'owner', 'lender', 'utility', 'other')),
  name        TEXT NOT NULL,
  company     TEXT NOT NULL DEFAULT '',
  trade       TEXT NOT NULL DEFAULT '',
  email       TEXT NOT NULL DEFAULT '',
  phone       TEXT NOT NULL DEFAULT '',
  website     TEXT NOT NULL DEFAULT '',
  serves      TEXT NOT NULL DEFAULT '[]',
  notes       TEXT NOT NULL DEFAULT '',
  archived    INTEGER NOT NULL DEFAULT 0,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE documents (
  id           TEXT PRIMARY KEY,
  property     TEXT NOT NULL,
  unit         TEXT NOT NULL,
  tenant       TEXT NOT NULL,
  title        TEXT NOT NULL,
  kind         TEXT NOT NULL DEFAULT 'other',
  mime         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  data         BLOB NOT NULL,
  uploaded_by  TEXT NOT NULL DEFAULT '',
  removed_at   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE email_templates (
  key         TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  sort        INTEGER NOT NULL DEFAULT 100,
  archived    INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE fin_bills (id TEXT PRIMARY KEY, line TEXT NOT NULL, month TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, usage REAL, unit TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', meter TEXT, kind TEXT NOT NULL DEFAULT '', parcel TEXT);

CREATE TABLE fin_entities (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);

CREATE TABLE fin_issues (id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', impact REAL, status TEXT NOT NULL DEFAULT 'open', sort INTEGER NOT NULL DEFAULT 0);

CREATE TABLE fin_lines (id TEXT PRIMARY KEY, owner TEXT NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, category TEXT NOT NULL DEFAULT '', amount REAL NOT NULL DEFAULT 0, freq TEXT NOT NULL DEFAULT 'month', due INTEGER, autopay INTEGER NOT NULL DEFAULT 0, pay_from TEXT NOT NULL DEFAULT '', last_checked TEXT, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', account TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')));

CREATE TABLE fin_loans (id TEXT PRIMARY KEY, owner TEXT NOT NULL, lender TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', original REAL, balance REAL, balance_as_of TEXT, rate REAL, payment REAL, freq TEXT NOT NULL DEFAULT 'month', interest_only INTEGER NOT NULL DEFAULT 0, started TEXT, maturity TEXT, collateral TEXT NOT NULL DEFAULT '', position TEXT NOT NULL DEFAULT '', guarantor TEXT NOT NULL DEFAULT '', line TEXT, status TEXT NOT NULL DEFAULT 'active', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0);

CREATE TABLE fin_meters (id TEXT PRIMARY KEY, property TEXT NOT NULL, unit TEXT, line TEXT, utility TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', account_last4 TEXT NOT NULL DEFAULT '', label TEXT NOT NULL DEFAULT '', service_address TEXT NOT NULL DEFAULT '', started TEXT, ended TEXT, notes TEXT NOT NULL DEFAULT '', account_number TEXT);

CREATE TABLE fin_parcels (id TEXT PRIMARY KEY, property TEXT NOT NULL, parcel_id TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT '', owner TEXT NOT NULL DEFAULT '', assessed REAL, assessed_year INTEGER, lot TEXT NOT NULL DEFAULT '', tax_annual REAL, tax_note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, tax_county REAL, tax_local REAL, tax_school REAL, tax_other REAL);

CREATE TABLE fin_properties (id TEXT PRIMARY KEY, parent TEXT NOT NULL, name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', sort INTEGER NOT NULL DEFAULT 0, acquired TEXT);

CREATE TABLE household (
  property    TEXT NOT NULL,
  unit        TEXT NOT NULL,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'on_lease',
  email       TEXT,
  phone       TEXT,
  notes       TEXT NOT NULL DEFAULT '',
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), dob TEXT,
  PRIMARY KEY (property, unit, name)
);

CREATE TABLE landlord_units (
  property  TEXT NOT NULL,
  unit      TEXT NOT NULL,
  since     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (property, unit)
);

CREATE TABLE leases (
  property          TEXT NOT NULL,
  unit              TEXT NOT NULL,
  tenant            TEXT NOT NULL,
  household         TEXT NOT NULL DEFAULT '[]',
  lease_start       TEXT,
  lease_end         TEXT,
  move_out          TEXT,
  lease_type        TEXT NOT NULL DEFAULT '',
  deposit_cents     INTEGER,
  last_month_cents  INTEGER,
  source            TEXT NOT NULL DEFAULT 'manual',
  updated_by        TEXT NOT NULL DEFAULT '',
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), email TEXT, phone TEXT, dob TEXT,
  PRIMARY KEY (property, unit)
);

CREATE TABLE messages (
  id           TEXT PRIMARY KEY,
  property     TEXT NOT NULL,
  unit         TEXT NOT NULL,
  tenant       TEXT NOT NULL,
  sender       TEXT NOT NULL CHECK (sender IN ('tenant', 'staff')),
  body         TEXT NOT NULL,
  sent_by      TEXT NOT NULL DEFAULT '',
  read_at      TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE onboarding (
  id            TEXT PRIMARY KEY,
  token_hash    TEXT UNIQUE,
  email         TEXT NOT NULL,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  move_in       TEXT NOT NULL,
  rent_cents    INTEGER,
  status        TEXT NOT NULL DEFAULT 'sent',
  data          TEXT,
  sent_by       TEXT NOT NULL DEFAULT '',
  sent_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  expires_at    TEXT NOT NULL,
  submitted_at  TEXT,
  closed_at     TEXT,
  closed_by     TEXT
);

CREATE TABLE "payments" (
  id            TEXT PRIMARY KEY,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  tenant        TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL CHECK (amount_cents != 0),
  method        TEXT NOT NULL,
  reference     TEXT NOT NULL DEFAULT '',
  received_on   TEXT NOT NULL,
  collected_by  TEXT NOT NULL DEFAULT '',
  client_key    TEXT UNIQUE,
  ext_ref  TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  reverses      TEXT,
  reason        TEXT NOT NULL DEFAULT ''
);

CREATE TABLE photos (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL,
  mime           TEXT NOT NULL,
  data           BLOB NOT NULL,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, update_id TEXT);

CREATE TABLE portal_domains (
  hostname    TEXT PRIMARY KEY,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'failed')),
  cf_id       TEXT,
  detail      TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  checked_at  TEXT
);

CREATE TABLE portal_payments (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  tenant        TEXT NOT NULL,
  rent_cents    INTEGER NOT NULL,
  fee_cents     INTEGER NOT NULL DEFAULT 0,
  method_type   TEXT NOT NULL,
  method_label  TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL,
  failure       TEXT NOT NULL DEFAULT '',
  autopay       INTEGER NOT NULL DEFAULT 0,
  ledger_id     TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, reversed_cents INTEGER NOT NULL DEFAULT 0, stripe_fee_cents INTEGER, payout_id TEXT, paid_on TEXT);

CREATE TABLE portal_payouts (
  id            TEXT PRIMARY KEY,
  arrival_date  TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL,
  gross_cents   INTEGER NOT NULL DEFAULT 0,
  fee_cents     INTEGER NOT NULL DEFAULT 0,
  refund_cents  INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL,
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE portal_tenants (
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name            TEXT NOT NULL,
  property        TEXT NOT NULL,
  unit            TEXT NOT NULL,
  stripe_customer TEXT,
  autopay_pm      TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  invited_at      TEXT,
  last_login_at   TEXT,
  created_by      TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE portal_tokens (
  hash        TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  kind        TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE rent_changes (
  id          TEXT PRIMARY KEY,
  property    TEXT NOT NULL,
  unit        TEXT NOT NULL,
  tenant      TEXT NOT NULL,
  effective   TEXT NOT NULL,
  old_cents   INTEGER NOT NULL,
  new_cents   INTEGER NOT NULL,
  changed_by  TEXT NOT NULL DEFAULT '',
  changed_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (property, unit, tenant, effective)
);

CREATE TABLE rent_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  month         TEXT NOT NULL,
  amount_cents  INTEGER NOT NULL,
  paid_on       TEXT,
  method        TEXT NOT NULL DEFAULT '',
  tenant        TEXT NOT NULL DEFAULT '',
  source        TEXT NOT NULL DEFAULT '',
  notes         TEXT NOT NULL DEFAULT '',
  created_by    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE tenancies (
  id                   TEXT PRIMARY KEY,
  property             TEXT NOT NULL,
  unit                 TEXT NOT NULL,
  tenant               TEXT NOT NULL,
  email                TEXT,
  phone                TEXT,
  household            TEXT NOT NULL DEFAULT '[]',
  move_in              TEXT,
  move_out             TEXT,
  rent_cents           INTEGER NOT NULL DEFAULT 0,
  lease_type           TEXT NOT NULL DEFAULT '',
  lease_end            TEXT,
  deposit_cents        INTEGER,
  last_month_cents     INTEGER,
  final_balance_cents  INTEGER,
  status               TEXT NOT NULL DEFAULT 'current',
  note                 TEXT NOT NULL DEFAULT '',
  moved_in_by          TEXT NOT NULL DEFAULT '',
  moved_out_by         TEXT NOT NULL DEFAULT '',
  created_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at           TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, opening_cents INTEGER, as_of TEXT);

CREATE TABLE tenant_emails (
  id            TEXT PRIMARY KEY,
  property      TEXT NOT NULL,
  unit          TEXT NOT NULL,
  tenant        TEXT NOT NULL,
  to_email      TEXT NOT NULL,
  template_key  TEXT,
  subject       TEXT NOT NULL,
  body          TEXT NOT NULL,
  sent_by       TEXT NOT NULL DEFAULT '',
  sent_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE tenants (
  property     TEXT NOT NULL,
  unit         TEXT NOT NULL,
  tenant       TEXT NOT NULL,
  rent_cents   INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT '',
  synced_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), source TEXT NOT NULL DEFAULT 'import',
  PRIMARY KEY (property, unit)
);

CREATE TABLE ticket_updates (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('done', 'priority', 'note')),
  value          TEXT NOT NULL DEFAULT '',
  created_by     TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  posted_at      TEXT
);

CREATE TABLE unit_facts (
  property    TEXT NOT NULL,
  unit        TEXT NOT NULL,
  beds        REAL,
  baths       REAL,
  sqft        INTEGER,
  notes       TEXT NOT NULL DEFAULT '',
  updated_by  TEXT NOT NULL DEFAULT '',
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), kind TEXT, market_rent_cents INTEGER, vacant_since TEXT, status TEXT, company TEXT, asking_rent_cents INTEGER,
  PRIMARY KEY (property, unit)
);

CREATE TABLE units (
  property  TEXT NOT NULL,
  unit      TEXT NOT NULL,
  sort      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (property, unit)
);

CREATE TABLE vendor_jobs (
  id             TEXT PRIMARY KEY,
  work_order_id  TEXT NOT NULL,
  vendor         TEXT NOT NULL,
  email          TEXT,
  token_hash     TEXT,
  status         TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'seen', 'done', 'cancelled')),
  sent_by        TEXT NOT NULL DEFAULT '',
  sent_at        TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  seen_at        TEXT,
  done_at        TEXT,
  closed_by      TEXT
, contact_id TEXT);

CREATE TABLE work_orders (
  id               TEXT PRIMARY KEY,
  property         TEXT NOT NULL,
  unit             TEXT NOT NULL DEFAULT '',
  category         TEXT NOT NULL DEFAULT '',
  summary          TEXT NOT NULL,
  priority         TEXT NOT NULL DEFAULT 'Normal' CHECK (priority IN ('Urgent', 'High', 'Normal', 'Low')),
  status           TEXT NOT NULL DEFAULT 'New',
  vendor           TEXT NOT NULL DEFAULT '',
  opened_at        TEXT NOT NULL,
  scheduled_start  TEXT,
  is_open          INTEGER NOT NULL DEFAULT 1,
  is_sample        INTEGER NOT NULL DEFAULT 0,
  synced_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
, source TEXT NOT NULL DEFAULT 'import', reported_by TEXT NOT NULL DEFAULT '', ext_ref TEXT, issue TEXT NOT NULL DEFAULT '', trade TEXT NOT NULL DEFAULT '', raw_summary TEXT NOT NULL DEFAULT '', assignee TEXT NOT NULL DEFAULT '', closed_at TEXT, num INTEGER);

CREATE INDEX alerts_live_idx ON alerts (ends_at);

CREATE UNIQUE INDEX charges_late_idx ON charges (property, unit, period) WHERE kind = 'late_fee';

CREATE INDEX charges_unit_idx ON charges (property, unit, on_date);

CREATE INDEX contacts_kind_idx ON contacts (kind, archived);

CREATE INDEX documents_unit_idx ON documents (property, unit, tenant, created_at);

CREATE INDEX messages_thread_idx ON messages (property, unit, tenant, created_at);

CREATE INDEX onboarding_unit_idx ON onboarding (property, unit, status);

CREATE INDEX payments_unit_idx ON payments (property, unit, received_on);

CREATE INDEX photos_wo_idx ON photos (work_order_id);

CREATE INDEX portal_payments_tenant_idx ON portal_payments (tenant_id, created_at);

CREATE INDEX portal_tenants_unit_idx ON portal_tenants (property, unit);

CREATE INDEX portal_tokens_tenant_idx ON portal_tokens (tenant_id, kind, created_at);

CREATE INDEX rent_history_unit_idx ON rent_history (property, unit, month);

CREATE INDEX tenancies_unit_idx ON tenancies (property, unit, status);

CREATE INDEX tenant_emails_unit_idx ON tenant_emails (property, unit, sent_at);

CREATE INDEX ticket_updates_wo_idx ON ticket_updates (work_order_id);

CREATE INDEX vendor_jobs_token_idx ON vendor_jobs (token_hash);

CREATE INDEX vendor_jobs_wo_idx ON vendor_jobs (work_order_id);

CREATE UNIQUE INDEX work_orders_num ON work_orders (num);

CREATE INDEX work_orders_open_idx ON work_orders (is_open, opened_at);

CREATE TRIGGER work_orders_number AFTER INSERT ON work_orders
WHEN NEW.is_sample = 0 AND NEW.num IS NULL
BEGIN
  UPDATE work_orders SET num = (SELECT COALESCE(MAX(num), 1000) + 1 FROM work_orders) WHERE id = NEW.id;
END;


-- Staff sign-in by emailed link (STAFF_SIGNIN = "email").
CREATE TABLE IF NOT EXISTS staff_users (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff', 'maintenance')),
  added_by TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL,
  removed_at TEXT
);

CREATE TABLE IF NOT EXISTS staff_links (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE INDEX IF NOT EXISTS staff_links_email ON staff_links (email, created_at);

CREATE TABLE IF NOT EXISTS staff_sessions (
  token_hash TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS staff_sessions_email ON staff_sessions (email);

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
