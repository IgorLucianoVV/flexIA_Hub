-- 016 — Contatos do cliente (Cliente 360, GFL-9).
--
-- Quem é a pessoa do lado do cliente: nome, cargo, email, telefone, papel na relação e
-- se é o contato principal. No máximo UM contato principal por cliente (índice parcial único).
--
-- Reversão (rodar à mão; o runner só aplica para a frente):
--   DROP TABLE IF EXISTS client_contacts;

CREATE TABLE IF NOT EXISTS client_contacts (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  client_id  TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  job_title  TEXT,
  email      TEXT,
  phone      TEXT,
  role       TEXT NOT NULL DEFAULT 'outro'
             CHECK (role IN ('decisor','tecnico','financeiro','operacional','outro')),
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_contacts_client ON client_contacts(client_id, name);
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_contacts_primary ON client_contacts(client_id) WHERE is_primary;
