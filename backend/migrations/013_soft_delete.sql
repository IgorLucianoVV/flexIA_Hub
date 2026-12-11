-- 013 — Soft delete (exclusão recuperável). Decisão e estratégia: docs/ADR-001-soft-delete.md.
--
-- Seis entidades ganham `deleted_at` (NULL = existe) e `deleted_by` (quem apagou). As consultas
-- da aplicação e do ai-service passam a ignorar linhas com `deleted_at` preenchido; a lixeira
-- (GET /api/admin/trash) lista e restaura. Colunas nulas e sem default: aplicar é só metadado
-- no PostgreSQL, sem reescrever as tabelas.
--
-- Reverter (manual, só se nenhuma linha estiver na lixeira ou se a perda for aceitável):
--   DROP INDEX IF EXISTS idx_clients_deleted_at, idx_knowledge_items_deleted_at, idx_forum_threads_deleted_at,
--     idx_forum_replies_deleted_at, idx_activation_projects_deleted_at, idx_client_documents_deleted_at;
--   ALTER TABLE clients, knowledge_items, ... DROP COLUMN deleted_at, DROP COLUMN deleted_by;  -- por tabela

ALTER TABLE clients             ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE clients             ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE knowledge_items     ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE knowledge_items     ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE forum_threads       ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE forum_threads       ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE forum_replies       ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE forum_replies       ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE activation_projects ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE activation_projects ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE client_documents    ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE client_documents    ADD COLUMN IF NOT EXISTS deleted_by TEXT REFERENCES users(id) ON DELETE SET NULL;

-- Índices parciais: só indexam o que está na lixeira (poucas linhas), então a listagem da
-- lixeira é barata e as listagens normais não pagam nada por eles.
CREATE INDEX IF NOT EXISTS idx_clients_deleted_at             ON clients(deleted_at)             WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_knowledge_items_deleted_at     ON knowledge_items(deleted_at)     WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_forum_threads_deleted_at       ON forum_threads(deleted_at)       WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_forum_replies_deleted_at       ON forum_replies(deleted_at)       WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_activation_projects_deleted_at ON activation_projects(deleted_at) WHERE deleted_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_documents_deleted_at    ON client_documents(deleted_at)    WHERE deleted_at IS NOT NULL;
