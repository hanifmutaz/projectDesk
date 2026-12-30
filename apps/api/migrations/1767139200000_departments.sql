-- Up Migration
-- Section/departemen per user dan per tiket. Data lama masuk ke departemen "Umum"
-- (bisa diganti nama lewat Pengaturan → Departemen; perubahan nama ikut ke tiket & akun).
ALTER TABLE accounts ADD COLUMN department text NOT NULL DEFAULT '';
ALTER TABLE tickets ADD COLUMN department text NOT NULL DEFAULT '';
UPDATE accounts SET department = 'Umum' WHERE role = 'user';
UPDATE tickets SET department = 'Umum';
CREATE INDEX tickets_department_idx ON tickets (department);

-- Down Migration
DROP INDEX tickets_department_idx;
ALTER TABLE tickets DROP COLUMN department;
ALTER TABLE accounts DROP COLUMN department;
