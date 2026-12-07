-- Maintenance role (repairs only). SQLite can't change a CHECK in place, so the team table is rebuilt with the same rows.
-- Sign-in sessions and links refer to people by email, so they carry on untouched.
CREATE TABLE staff_users_new (
  email TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner', 'staff', 'maintenance')),
  added_by TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL,
  removed_at TEXT
);
INSERT INTO staff_users_new (email, name, role, added_by, added_at, removed_at)
  SELECT email, name, role, added_by, added_at, removed_at FROM staff_users;
DROP TABLE staff_users;
ALTER TABLE staff_users_new RENAME TO staff_users;
