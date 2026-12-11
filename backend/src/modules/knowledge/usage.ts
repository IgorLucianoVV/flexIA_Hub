import { pool } from "../../db";
import { logger } from "../../lib/logger";

export type UsageKind = "view" | "download" | "assistant";

export const USAGE_WINDOW_DAYS = 30;

/**
 * Registra um uso de item do catálogo como contagem agregada (item + dia + tipo).
 * Fire-and-forget: não bloqueia a resposta e uma falha aqui nunca derruba a requisição.
 * Não recebe nem grava usuário, IP ou texto da pergunta (privacidade).
 */
export function recordUsage(itemIds: string[], kind: UsageKind): void {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return;
  pool
    .query(
      `INSERT INTO knowledge_usage_daily (item_id, day, kind, count)
       SELECT k.id, CURRENT_DATE, $2, 1 FROM knowledge_items k WHERE k.id = ANY($1::text[])
       ON CONFLICT (item_id, day, kind) DO UPDATE SET count = knowledge_usage_daily.count + 1`,
      [ids, kind]
    )
    .catch((err) => logger.warn({ err, kind }, "Falha ao registrar uso do catálogo"));
}

/** Fragmento SQL: colunas de uso dos últimos 30 dias para `knowledge_items k`. */
export const USAGE_COLUMNS = `
  COALESCE((SELECT SUM(u.count) FROM knowledge_usage_daily u
             WHERE u.item_id = k.id AND u.day > CURRENT_DATE - ${USAGE_WINDOW_DAYS}), 0)::int AS usage_30d,
  COALESCE((SELECT SUM(u.count) FROM knowledge_usage_daily u
             WHERE u.item_id = k.id AND u.day > CURRENT_DATE - ${USAGE_WINDOW_DAYS} AND u.kind = 'view'), 0)::int AS views_30d,
  COALESCE((SELECT SUM(u.count) FROM knowledge_usage_daily u
             WHERE u.item_id = k.id AND u.day > CURRENT_DATE - ${USAGE_WINDOW_DAYS} AND u.kind = 'download'), 0)::int AS downloads_30d,
  COALESCE((SELECT SUM(u.count) FROM knowledge_usage_daily u
             WHERE u.item_id = k.id AND u.day > CURRENT_DATE - ${USAGE_WINDOW_DAYS} AND u.kind = 'assistant'), 0)::int AS assistant_30d`;
