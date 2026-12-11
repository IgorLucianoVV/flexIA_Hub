-- 018 — Dependências entre artefatos da ativação e duração estimada.
--
-- `activation_artifact_dependencies`: a linha (artifact_id, depends_on_id) diz que o artefato só pode
-- começar depois que `depends_on_id` for concluído. Os dois artefatos precisam ser do mesmo projeto
-- e o grafo não pode ter ciclos — ambos validados na API (uma constraint de banco não expressa isso).
-- `duration_days`: duração estimada em dias corridos; base da previsão de término (ver ARQUITETURA.md).
--
-- Reversão (não automática, como as demais migrações):
--   DROP TABLE activation_artifact_dependencies;
--   ALTER TABLE activation_artifacts DROP COLUMN duration_days;

ALTER TABLE activation_artifacts ADD COLUMN IF NOT EXISTS duration_days INTEGER
  CHECK (duration_days IS NULL OR (duration_days >= 0 AND duration_days <= 3650));

CREATE TABLE IF NOT EXISTS activation_artifact_dependencies (
  artifact_id   TEXT NOT NULL REFERENCES activation_artifacts(id) ON DELETE CASCADE,
  depends_on_id TEXT NOT NULL REFERENCES activation_artifacts(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (artifact_id, depends_on_id),
  CHECK (artifact_id <> depends_on_id)
);

CREATE INDEX IF NOT EXISTS idx_activation_deps_depends_on ON activation_artifact_dependencies(depends_on_id);
