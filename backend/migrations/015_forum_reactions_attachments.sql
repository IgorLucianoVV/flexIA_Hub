-- 015 — Fórum: reações e anexos (GFL-7).
--
-- Reações: uma por pessoa, por item (tópico OU resposta) e por tipo. O tipo é uma lista fechada
-- (`curtir`, `util`) para a contagem não virar um mural de emojis; ampliar é só trocar o CHECK.
-- Anexos: os bytes ficam em disco (UPLOADS_DIR, mesmo mecanismo do Catálogo); aqui ficam os
-- metadados. `thread_id` é sempre preenchido (facilita apagar o tópico e checar permissão);
-- `reply_id` só quando o anexo pertence a uma resposta.
-- Ambas as tabelas somem em cascata com o tópico/resposta; o código apaga os arquivos do disco.

CREATE TABLE IF NOT EXISTS forum_reactions (
  id         TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  thread_id  TEXT REFERENCES forum_threads(id) ON DELETE CASCADE,
  reply_id   TEXT REFERENCES forum_replies(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('curtir', 'util')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((thread_id IS NOT NULL) <> (reply_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_forum_reactions_thread ON forum_reactions(thread_id, user_id, type) WHERE thread_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_forum_reactions_reply ON forum_reactions(reply_id, user_id, type) WHERE reply_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS forum_attachments (
  id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  thread_id   TEXT NOT NULL REFERENCES forum_threads(id) ON DELETE CASCADE,
  reply_id    TEXT REFERENCES forum_replies(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  mime_type   TEXT NOT NULL,
  size_bytes  BIGINT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_forum_attachments_thread ON forum_attachments(thread_id);
CREATE INDEX IF NOT EXISTS idx_forum_attachments_reply ON forum_attachments(reply_id);
-- Reverter: DROP TABLE forum_attachments; DROP TABLE forum_reactions; (apague também os arquivos órfãos em UPLOADS_DIR).
