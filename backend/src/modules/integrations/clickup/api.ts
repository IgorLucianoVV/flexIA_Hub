import axios, { AxiosInstance, isAxiosError } from "axios";
import { HttpError } from "../../../lib/errors";

export interface ClickupTask {
  id: string;
  name: string;
  status?: { status?: string };
  list?: { name?: string };
  assignees?: { username?: string }[];
  due_date?: string | null;
  url?: string;
  priority?: { priority?: string } | null;
  custom_fields?: { name?: string; value?: unknown }[];
}

export interface FetchOptions {
  maxPages: number;
  maxRetries: number;
  /** Base do backoff exponencial (ms). */
  retryBaseMs: number;
  sleep?: (ms: number) => Promise<void>;
  token?: string;
}

export const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createClickupHttp(token: string, timeoutMs: number): AxiosInstance {
  return axios.create({
    baseURL: "https://api.clickup.com/api/v2",
    headers: { Authorization: token },
    timeout: timeoutMs,
  });
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_BACKOFF_MS = 30_000;

/** Respeita Retry-After (s) ou X-RateLimit-Reset (epoch em s) do ClickUp; senão backoff exponencial. */
function retryDelayMs(headers: Record<string, unknown> | undefined, attempt: number, baseMs: number): number {
  const retryAfter = Number(headers?.["retry-after"]);
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(retryAfter * 1000, MAX_BACKOFF_MS);
  const reset = Number(headers?.["x-ratelimit-reset"]);
  if (Number.isFinite(reset) && reset > 0) {
    return Math.min(Math.max(reset * 1000 - Date.now(), 0), MAX_BACKOFF_MS);
  }
  return Math.min(baseMs * 2 ** attempt, MAX_BACKOFF_MS);
}

/** Mensagem segura: nunca inclui token, cabeçalhos nem corpo bruto. */
export function describeClickupError(err: unknown, token?: string): string {
  let message: string;
  if (isAxiosError(err)) {
    const status = err.response?.status;
    if (status === 401) message = "token inválido ou revogado (HTTP 401) — confira CLICKUP_API_TOKEN";
    else if (status === 403) message = "token sem acesso a este recurso (HTTP 403)";
    else if (status === 404) message = "lista/workspace não encontrado — confira CLICKUP_TEAM_ID e o list_id do mapeamento (HTTP 404)";
    else if (status === 429) message = "limite de requisições do ClickUp excedido (HTTP 429)";
    else if (status) message = `o ClickUp respondeu HTTP ${status}`;
    else if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") message = "tempo esgotado ao consultar o ClickUp";
    else message = `falha de rede (${err.code ?? "desconhecida"})`;
  } else if (err instanceof HttpError) {
    message = err.message;
  } else {
    message = "erro inesperado";
  }
  return token ? message.split(token).join("***") : message;
}

/** Erros que não adianta repetir nem seguir adiante para outros mapeamentos (credencial ruim). */
export function isAuthError(err: unknown): boolean {
  return isAxiosError(err) && (err.response?.status === 401 || err.response?.status === 403);
}

async function getWithRetry<T>(http: AxiosInstance, path: string, params: Record<string, unknown>, opts: FetchOptions) {
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 0; ; attempt++) {
    try {
      return await http.get<T>(path, { params });
    } catch (err) {
      const status = isAxiosError(err) ? err.response?.status : undefined;
      const transient = isAxiosError(err) && (status ? RETRYABLE_STATUS.has(status) : err.code !== "ERR_CANCELED");
      if (!transient || attempt >= opts.maxRetries) throw err;
      await sleep(retryDelayMs(isAxiosError(err) ? (err.response?.headers as Record<string, unknown>) : undefined, attempt, opts.retryBaseMs));
    }
  }
}

/** Busca todas as tasks de um endpoint paginado (page 0-based; `last_page` ou página vazia encerram). */
export async function fetchClickupTasks(
  http: AxiosInstance,
  path: string,
  params: Record<string, unknown>,
  opts: FetchOptions
): Promise<ClickupTask[]> {
  const tasks: ClickupTask[] = [];
  for (let page = 0; ; page++) {
    if (page >= opts.maxPages) {
      throw new HttpError(502, `ClickUp: limite de ${opts.maxPages} páginas atingido; aumente CLICKUP_MAX_PAGES ou restrinja o mapeamento.`);
    }
    const { data } = await getWithRetry<{ tasks?: ClickupTask[]; last_page?: boolean }>(http, path, { ...params, page }, opts);
    if (!data || !Array.isArray(data.tasks)) {
      throw new HttpError(502, "ClickUp: resposta inesperada (confira CLICKUP_API_TOKEN e o mapeamento).");
    }
    tasks.push(...data.tasks);
    if (data.last_page === true || data.tasks.length === 0) return tasks;
  }
}
