import axios, { AxiosInstance, isAxiosError } from "axios";
import { HttpError } from "../../../lib/errors";

export interface GitlabProject {
  id: number;
  name: string;
  description?: string | null;
  web_url: string;
  path_with_namespace: string;
  topics?: string[];
  tag_list?: string[];
  namespace?: { full_path?: string };
}

export interface GitlabHttpOptions {
  url: string;
  token: string;
  timeoutMs: number;
}

export interface FetchOptions {
  group?: string;
  maxPages: number;
  maxRetries: number;
  /** Base do backoff exponencial (ms). */
  retryBaseMs: number;
  sleep?: (ms: number) => Promise<void>;
}

export const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createGitlabHttp({ url, token, timeoutMs }: GitlabHttpOptions): AxiosInstance {
  return axios.create({
    baseURL: `${url.replace(/\/+$/, "")}/api/v4`,
    headers: { "PRIVATE-TOKEN": token },
    timeout: timeoutMs,
  });
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const MAX_BACKOFF_MS = 30_000;

function retryDelayMs(retryAfter: unknown, attempt: number, baseMs: number): number {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
  return Math.min(baseMs * 2 ** attempt, MAX_BACKOFF_MS);
}

/** Mensagem segura para o cliente da API: nunca inclui token, URL com credenciais nem corpo bruto. */
export function describeGitlabError(err: unknown, token?: string): string {
  let message: string;
  if (isAxiosError(err)) {
    const status = err.response?.status;
    if (status === 401) message = "token inválido ou expirado (HTTP 401)";
    else if (status === 403) message = "token sem permissão — são necessários os escopos read_api/read_repository (HTTP 403)";
    else if (status === 404) message = "grupo ou recurso não encontrado — confira GITLAB_GROUP e o acesso do token (HTTP 404)";
    else if (status === 429) message = "limite de requisições do GitLab excedido (HTTP 429)";
    else if (status) message = `o GitLab respondeu HTTP ${status}`;
    else if (err.code === "ECONNABORTED" || err.code === "ETIMEDOUT") message = "tempo esgotado ao consultar o GitLab";
    else message = `falha de rede (${err.code ?? "desconhecida"}) — confira GITLAB_URL`;
  } else {
    message = "erro inesperado";
  }
  return token ? message.split(token).join("***") : message;
}

/** Busca todos os projetos (paginação por X-Next-Page) com retry/backoff em 429, 5xx e falhas de rede. */
export async function fetchGitlabProjects(http: AxiosInstance, opts: FetchOptions, token?: string): Promise<GitlabProject[]> {
  const sleep = opts.sleep ?? defaultSleep;
  const path = opts.group ? `/groups/${encodeURIComponent(opts.group)}/projects` : `/projects`;
  const projects: GitlabProject[] = [];
  let page: number | null = 1;
  let pages = 0;

  while (page !== null) {
    if (pages >= opts.maxPages) {
      throw new HttpError(502, `GitLab: limite de ${opts.maxPages} páginas atingido; aumente GITLAB_MAX_PAGES ou restrinja o grupo.`);
    }
    let response;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await http.get<GitlabProject[]>(path, {
          params: { per_page: 100, page, include_subgroups: true, membership: true },
        });
        break;
      } catch (err) {
        const status = isAxiosError(err) ? err.response?.status : undefined;
        const transient = isAxiosError(err) && (status ? RETRYABLE_STATUS.has(status) : err.code !== "ERR_CANCELED");
        if (!transient || attempt >= opts.maxRetries) {
          throw new HttpError(502, `Não foi possível consultar o GitLab: ${describeGitlabError(err, token)}`);
        }
        await sleep(retryDelayMs(isAxiosError(err) ? err.response?.headers?.["retry-after"] : undefined, attempt, opts.retryBaseMs));
      }
    }
    if (!Array.isArray(response.data)) {
      throw new HttpError(502, "Não foi possível consultar o GitLab: resposta inesperada (confira GITLAB_URL).");
    }
    projects.push(...response.data);
    pages++;
    const next = Number(response.headers?.["x-next-page"]);
    page = Number.isInteger(next) && next > 0 ? next : null;
  }
  return projects;
}
