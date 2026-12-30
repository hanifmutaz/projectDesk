-- Up Migration
-- 1 baris = 1 app + 1 section. Key disimpan sebagai hash SHA-256 (key asli hanya tampil sekali saat dibuat).
CREATE TABLE integrations (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  key_hash text NOT NULL UNIQUE,
  project_code text NOT NULL,
  department text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

-- Integrasi tidak dihapus, cukup dinonaktifkan (RESTRICT) supaya asal tiket tidak pernah hilang.
ALTER TABLE tickets
  ADD COLUMN origin_integration integer REFERENCES integrations(id) ON DELETE RESTRICT,
  ADD COLUMN ext_user_id text,
  ADD COLUMN context jsonb;

CREATE INDEX tickets_ext_user_idx ON tickets (origin_integration, ext_user_id)
  WHERE origin_integration IS NOT NULL;

-- Down Migration
DROP INDEX IF EXISTS tickets_ext_user_idx;
ALTER TABLE tickets DROP COLUMN context, DROP COLUMN ext_user_id, DROP COLUMN origin_integration;
DROP TABLE integrations;
