-- 014 — Email: preferências de notificação por usuário e fila de envio (outbox).

CREATE TABLE IF NOT EXISTS user_notification_preferences (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Chave geral: desliga todos os emails de notificação (o de redefinição de senha é
  -- transacional e nunca é bloqueado).
  email_enabled  BOOLEAN NOT NULL DEFAULT true,
  -- Tipos de evento (ex.: forum.reply.created) que a pessoa não quer receber por email.
  muted_types    TEXT[] NOT NULL DEFAULT '{}',
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id              TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  to_email        TEXT NOT NULL,
  template        TEXT NOT NULL,
  subject         TEXT,
  text_body       TEXT,            -- zerado depois do envio/falha definitiva (pode conter link com token)
  html_body       TEXT,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_error      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_email_outbox_pending ON email_outbox(next_attempt_at) WHERE status = 'pending';
