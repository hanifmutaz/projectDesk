-- Up Migration
CREATE TABLE app_settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE accounts (
  id serial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('admin', 'user')),
  pin_hash text NOT NULL,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id text PRIMARY KEY,
  account_id integer NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_account_idx ON sessions (account_id);

-- Nomor tiket tidak pernah dipakai ulang walaupun tiket dihapus.
CREATE TABLE ticket_seq (
  prefix text PRIMARY KEY,
  last integer NOT NULL
);

-- Tanggal disimpan sebagai teks YYYY-MM-DD (tanggal kalender, bebas pergeseran timezone).
CREATE TABLE tickets (
  code text PRIMARY KEY,
  seq bigserial NOT NULL,  -- urutan tampil: terbaru di atas (sama seperti prototype)
  project text NOT NULL,
  title text NOT NULL,
  type text NOT NULL,
  requester text NOT NULL,
  source text NOT NULL,
  status text NOT NULL,
  priority text NOT NULL DEFAULT '',
  due text,
  suggested_due text,
  created text NOT NULL,
  description text NOT NULL,
  resolved_at text,
  closed_at text,
  verified_by text,
  version integer NOT NULL DEFAULT 1,
  inserted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_requester_idx ON tickets (requester);

-- Riwayat & komentar: append-only (aplikasi tidak pernah UPDATE baris ini).
CREATE TABLE ticket_events (
  id bigserial PRIMARY KEY,
  ticket_code text NOT NULL REFERENCES tickets(code) ON DELETE CASCADE,
  actor text NOT NULL,
  body text NOT NULL,
  system boolean NOT NULL DEFAULT false,
  time_label text,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ticket_events_ticket_idx ON ticket_events (ticket_code, id);

CREATE TABLE ticket_images (
  ticket_code text PRIMARY KEY REFERENCES tickets(code) ON DELETE CASCADE,
  mime text NOT NULL,
  data_b64 text NOT NULL
);

-- Salinan penuh sebelum operasi destruktif (hapus semua, import, data contoh).
CREATE TABLE archives (
  id bigserial PRIMARY KEY,
  reason text NOT NULL,
  actor text NOT NULL,
  snapshot jsonb NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor text NOT NULL,
  action text NOT NULL,
  detail jsonb,
  at timestamptz NOT NULL DEFAULT now()
);

-- Down Migration
DROP TABLE audit_log;
DROP TABLE archives;
DROP TABLE ticket_images;
DROP TABLE ticket_events;
DROP TABLE tickets;
DROP TABLE ticket_seq;
DROP TABLE sessions;
DROP TABLE accounts;
DROP TABLE app_settings;
