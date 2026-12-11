-- 017 — Uso do Catálogo: contagem agregada por item, dia e tipo de uso.
--
-- Privacidade: guarda SOMENTE contadores (item + dia + tipo). Não há user_id, IP, pergunta nem
-- qualquer identificador de quem consultou — não é possível reconstruir "quem viu o quê".
-- Tipos: view (abriu o detalhe), download (baixou/abriu um arquivo anexo), assistant (o Assistente
-- de IA citou o item numa resposta).

CREATE TABLE IF NOT EXISTS knowledge_usage_daily (
  item_id TEXT NOT NULL REFERENCES knowledge_items(id) ON DELETE CASCADE,
  day     DATE NOT NULL,
  kind    TEXT NOT NULL CHECK (kind IN ('view', 'download', 'assistant')),
  count   INT  NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, day, kind)
);

CREATE INDEX IF NOT EXISTS idx_knowledge_usage_day ON knowledge_usage_daily(day);

-- Reversão (down):
--   DROP TABLE IF EXISTS knowledge_usage_daily;
