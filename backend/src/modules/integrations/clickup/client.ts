import type { AxiosInstance } from "axios";
import { config } from "../../../config";
import { pool } from "../../../db";
import { HttpError } from "../../../lib/errors";
import { logger } from "../../../lib/logger";
import { recalculateClientHealth } from "../../clients/healthScore";
import { createClickupHttp, describeClickupError, fetchClickupTasks, isAuthError, ClickupTask } from "./api";

/**
 * Integração real com o ClickUp para a Visão 360 do Cliente.
 *
 * Requer CLICKUP_API_TOKEN no .env (e CLICKUP_TEAM_ID para mapeamentos por tag/campo) (gerar em ClickUp > Settings > Apps > API Token).
 *
 * A associação task -> cliente é resolvida via `client_clickup_mappings`:
 *   - mapping_type = 'custom_field' -> mapping_value é o nome do campo customizado "Cliente"
 *     e o valor da task precisa bater com o nome do cliente
 *   - mapping_type = 'tag'          -> mapping_value é o nome da tag associada ao cliente
 *   - mapping_type = 'list'         -> mapping_value é o list_id do ClickUp dedicado ao cliente
 */
export async function syncClickupTasksForAllClients(deps: { http?: AxiosInstance; sleep?: (ms: number) => Promise<void> } = {}) {
  const { apiToken: CLICKUP_API_TOKEN, teamId, timeoutMs, maxPages, maxRetries } = config.clickup;
  if (!CLICKUP_API_TOKEN) {
    return {
      synced: false as const,
      reason:
        "CLICKUP_API_TOKEN não configurado no backend/.env. Gere um Personal API Token em " +
        "ClickUp > Settings > Apps e preencha o .env para ativar a sincronização real.",
    };
  }

  const api = deps.http ?? createClickupHttp(CLICKUP_API_TOKEN, timeoutMs);
  const fetchOpts = { maxPages, maxRetries, retryBaseMs: 1000, sleep: deps.sleep, token: CLICKUP_API_TOKEN };

  const { rows: mappings } = await pool.query(
    `SELECT m.*, c.name AS client_name FROM client_clickup_mappings m JOIN clients c ON c.id = m.client_id`
  );

  let totalSynced = 0;
  const errors: string[] = [];

  for (const mapping of mappings) {
    try {
      let tasks: ClickupTask[] = [];

      if (mapping.mapping_type === "list") {
        tasks = await fetchClickupTasks(api, `/list/${encodeURIComponent(mapping.mapping_value)}/task`, { include_closed: true }, fetchOpts);
      } else if (mapping.mapping_type === "tag" || mapping.mapping_type === "custom_field") {
        if (!teamId) {
          errors.push(`Cliente ${mapping.client_name}: CLICKUP_TEAM_ID não configurado — necessário para mapeamento por ${mapping.mapping_type}.`);
          continue;
        }
        const path = `/team/${encodeURIComponent(teamId)}/task`;
        if (mapping.mapping_type === "tag") {
          tasks = await fetchClickupTasks(api, path, { tags: [mapping.mapping_value], include_closed: true }, fetchOpts);
        } else {
          const all = await fetchClickupTasks(api, path, { include_closed: true }, fetchOpts);
          tasks = all.filter((t) =>
            (t.custom_fields ?? []).some((f) => f.name === mapping.mapping_value && f.value === mapping.client_name)
          );
        }
      }

      for (const task of tasks) {
        await pool.query(
          `INSERT INTO clickup_task_cache
             (clickup_task_id, name, status, list_name, assignee, due_date, url, priority, client_id, synced_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
           ON CONFLICT (clickup_task_id) DO UPDATE SET
             name = EXCLUDED.name, status = EXCLUDED.status, list_name = EXCLUDED.list_name,
             assignee = EXCLUDED.assignee, due_date = EXCLUDED.due_date, url = EXCLUDED.url,
             priority = EXCLUDED.priority, synced_at = now()`,
          [
            task.id,
            task.name,
            task.status?.status ?? "unknown",
            task.list?.name ?? null,
            task.assignees?.[0]?.username ?? null,
            task.due_date ? new Date(Number(task.due_date)) : null,
            task.url ?? null,
            task.priority?.priority ?? null,
            mapping.client_id,
          ]
        );
        totalSynced++;
      }
    } catch (err) {
      // Credencial inválida vale para todos os mapeamentos: aborta com 502 em vez de repetir o erro N vezes.
      if (isAuthError(err)) {
        throw new HttpError(502, `Não foi possível consultar o ClickUp: ${describeClickupError(err, CLICKUP_API_TOKEN)}`);
      }
      const reason = describeClickupError(err, CLICKUP_API_TOKEN);
      logger.warn({ clientId: mapping.client_id }, `ClickUp: falha no mapeamento — ${reason}`);
      errors.push(`Cliente ${mapping.client_name}: ${reason}`);
    }
  }

  // As tasks e prazos mudaram — recalcula o health score e os alertas automáticos
  // de cada cliente que teve tasks sincronizadas, em vez de esperar alguém abrir a Visão 360.
  const clientIds = [...new Set(mappings.map((m) => m.client_id))];
  for (const clientId of clientIds) {
    await recalculateClientHealth(clientId);
  }

  return { synced: true as const, mappingsProcessed: mappings.length, tasksSynced: totalSynced, errors };
}
