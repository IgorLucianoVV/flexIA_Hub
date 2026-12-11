import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AxiosInstance } from "axios";
import { AxiosError } from "axios";

// Sem rede e sem banco: o cliente HTTP e o pool são substituídos por dados fictícios.
const query = vi.fn();
vi.mock("../src/db", () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));

import { fetchGitlabProjects, describeGitlabError } from "../src/modules/integrations/gitlab/api";
import { syncGitlabCatalog } from "../src/modules/integrations/gitlab/client";
import { config } from "../src/config";

const FAKE_TOKEN = "glpat-fake-token-0000";
const project = (id: number) => ({
  id,
  name: `agente-${id}`,
  description: null,
  web_url: `https://gitlab.exemplo.test/grupo/agente-${id}`,
  path_with_namespace: `grupo/agente-${id}`,
  topics: [],
  namespace: { full_path: "grupo" },
});
const ok = (data: unknown, next = "") => ({ data, headers: { "x-next-page": next }, status: 200 });
const fail = (status?: number, headers: Record<string, string> = {}, code?: string) => {
  const err = new AxiosError("falhou", code, undefined, undefined, status ? ({ status, headers, data: {} } as any) : undefined);
  return err;
};
const opts = { maxPages: 5, maxRetries: 2, retryBaseMs: 10, sleep: vi.fn(async () => {}) };
const fakeHttp = (get: ReturnType<typeof vi.fn>) => ({ get }) as unknown as AxiosInstance;

beforeEach(() => {
  query.mockReset();
  opts.sleep.mockClear();
});

describe("fetchGitlabProjects", () => {
  it("segue a paginação por X-Next-Page", async () => {
    const get = vi.fn().mockResolvedValueOnce(ok([project(1)], "2")).mockResolvedValueOnce(ok([project(2)], ""));
    const result = await fetchGitlabProjects(fakeHttp(get), { ...opts, group: "grupo" });
    expect(result.map((p) => p.id)).toEqual([1, 2]);
    expect(get).toHaveBeenNthCalledWith(1, "/groups/grupo/projects", expect.objectContaining({ params: expect.objectContaining({ page: 1 }) }));
    expect(get).toHaveBeenNthCalledWith(2, "/groups/grupo/projects", expect.objectContaining({ params: expect.objectContaining({ page: 2 }) }));
  });

  it("faz retry com backoff em 5xx e respeita Retry-After no 429", async () => {
    const get = vi.fn().mockRejectedValueOnce(fail(503)).mockRejectedValueOnce(fail(429, { "retry-after": "2" })).mockResolvedValueOnce(ok([project(1)]));
    const result = await fetchGitlabProjects(fakeHttp(get), opts);
    expect(result).toHaveLength(1);
    expect(opts.sleep.mock.calls.map((c) => c[0])).toEqual([10, 2000]);
  });

  it("não repete em 401 e devolve 502 sem vazar o token", async () => {
    const get = vi.fn().mockRejectedValue(fail(401));
    await expect(fetchGitlabProjects(fakeHttp(get), opts, FAKE_TOKEN)).rejects.toMatchObject({ status: 502, message: expect.stringContaining("401") });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("desiste após esgotar as tentativas", async () => {
    const get = vi.fn().mockRejectedValue(fail(undefined, {}, "ECONNRESET"));
    await expect(fetchGitlabProjects(fakeHttp(get), opts)).rejects.toMatchObject({ status: 502 });
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("limita o número de páginas", async () => {
    const get = vi.fn().mockResolvedValue(ok([project(1)], "2"));
    await expect(fetchGitlabProjects(fakeHttp(get), { ...opts, maxPages: 2 })).rejects.toMatchObject({ status: 502 });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("rejeita resposta que não é lista (URL errada)", async () => {
    const get = vi.fn().mockResolvedValue(ok("<html>login</html>"));
    await expect(fetchGitlabProjects(fakeHttp(get), opts)).rejects.toMatchObject({ status: 502 });
  });
});

describe("describeGitlabError", () => {
  it("remove o token da mensagem", () => {
    expect(describeGitlabError(new Error("x"), FAKE_TOKEN)).not.toContain(FAKE_TOKEN);
    expect(describeGitlabError(fail(403), FAKE_TOKEN)).toContain("read_api");
  });
});

describe("syncGitlabCatalog", () => {
  it("sem credenciais degrada com mensagem clara e não chama a rede", async () => {
    const saved = { ...config.gitlab };
    Object.assign(config.gitlab, { url: "", token: "" });
    try {
      const get = vi.fn();
      const result = await syncGitlabCatalog({ http: fakeHttp(get) });
      expect(result).toMatchObject({ synced: false, reason: expect.stringContaining("GITLAB_TOKEN") });
      expect(get).not.toHaveBeenCalled();
    } finally {
      Object.assign(config.gitlab, saved);
    }
  });

  it("cria e atualiza itens do catálogo com dados mockados", async () => {
    const saved = { ...config.gitlab };
    Object.assign(config.gitlab, { url: "https://gitlab.exemplo.test", token: FAKE_TOKEN, group: "grupo" });
    try {
      query.mockImplementation(async (sql: string, params: unknown[]) =>
        sql.startsWith("SELECT") ? { rows: params[0] === "1" ? [{ id: "uuid-1" }] : [] } : { rows: [] }
      );
      const get = vi.fn().mockResolvedValue(ok([project(1), project(2)]));
      const result = await syncGitlabCatalog({ http: fakeHttp(get), sleep: async () => {} });
      expect(result).toEqual({ synced: true, projectsFound: 2, created: 1, updated: 1 });
    } finally {
      Object.assign(config.gitlab, saved);
    }
  });
});
