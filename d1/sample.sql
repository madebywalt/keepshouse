-- Made-up sample data: three buildings, twelve spaces, a few tenants, vendors and tickets.
--   npm run sample     (or: npx wrangler d1 execute keepshouse --remote --file=d1/sample.sql)
-- Every name, address, email and phone number here is invented.
INSERT OR IGNORE INTO buildings (property, name, sort) VALUES
  ('14 Alder Row', '', 1), ('8 Maple Ct', 'Maple Court', 2), ('220 Finch St', '', 3);
INSERT OR IGNORE INTO units (property, unit, sort) VALUES
  ('14 Alder Row', 'Unit 1', 1), ('14 Alder Row', 'Unit 2', 2), ('14 Alder Row', 'Unit 3', 3), ('14 Alder Row', 'Unit 4', 4),
  ('8 Maple Ct', 'Suite 1', 1), ('8 Maple Ct', 'Unit 1', 2), ('8 Maple Ct', 'Unit 2', 3), ('8 Maple Ct', 'Unit 3', 4), ('8 Maple Ct', 'Unit 4', 5),
  ('220 Finch St', 'Unit 1', 1), ('220 Finch St', 'Unit 2', 2), ('220 Finch St', 'Unit 3', 3);
INSERT OR IGNORE INTO tenants (property, unit, tenant, rent_cents, status, source) VALUES
  ('14 Alder Row', 'Unit 1', 'Nora Bell', 115000, 'Current', 'sample'),
  ('14 Alder Row', 'Unit 2', 'Theo Park', 109500, 'Current', 'sample'),
  ('14 Alder Row', 'Unit 3', 'Ada Moss', 98000, 'Current', 'sample'),
  ('8 Maple Ct', 'Suite 1', 'Finch & Co. Coffee', 180000, 'Current', 'sample'),
  ('8 Maple Ct', 'Unit 1', 'Ivy Chen', 124000, 'Current', 'sample'),
  ('8 Maple Ct', 'Unit 2', 'Leo Grant', 115000, 'Current', 'sample'),
  ('8 Maple Ct', 'Unit 3', 'Maya Ruiz', 131000, 'Current', 'sample'),
  ('8 Maple Ct', 'Unit 4', 'Sam Okafor', 109500, 'Notice', 'sample'),
  ('220 Finch St', 'Unit 1', 'Ruth Adler', 89000, 'Current', 'sample'),
  ('220 Finch St', 'Unit 2', 'Omar Haddad', 94500, 'Current', 'sample'),
  ('220 Finch St', 'Unit 3', 'June Ward', 102000, 'Current', 'sample');
INSERT OR IGNORE INTO contacts (id, kind, name, trade, email, phone) VALUES
  ('CT-SAMPLE1', 'vendor', 'Ridge Plumbing', 'Plumber', 'jobs@example.com', '5555550142'),
  ('CT-SAMPLE2', 'vendor', 'Bright Electric', 'Electrician', 'hi@example.com', '5555550177');
INSERT OR IGNORE INTO work_orders (id, num, property, unit, summary, priority, status, vendor, opened_at, is_sample, source) VALUES
  ('D-SAMPLE-1042', 1042, '8 Maple Ct', 'Unit 2', 'Kitchen faucet drips', 'Normal', 'Assigned', 'Ridge Plumbing', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days'), 1, 'sample'),
  ('D-SAMPLE-1041', 1041, '14 Alder Row', 'Unit 3', 'Bathroom fan is loud', 'Low', 'New', '', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-4 days'), 1, 'sample'),
  ('D-SAMPLE-1039', 1039, '220 Finch St', '', 'Front walk light out', 'Urgent', 'Assigned', 'Bright Electric', strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-6 days'), 1, 'sample');
