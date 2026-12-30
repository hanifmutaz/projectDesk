-- Up Migration
-- Jejak asal tiket integrasi. Sengaja tanpa FK ke tickets supaya selamat saat tiket dihapus lalu diimport lagi.
CREATE TABLE integration_links (
  code text PRIMARY KEY,
  origin_integration integer NOT NULL REFERENCES integrations(id) ON DELETE RESTRICT,
  ext_user_id text NOT NULL,
  context jsonb,
  requester text NOT NULL
);
INSERT INTO integration_links (code, origin_integration, ext_user_id, context, requester)
  SELECT code, origin_integration, ext_user_id, context, requester FROM tickets WHERE origin_integration IS NOT NULL;

-- Down Migration
DROP TABLE integration_links;
