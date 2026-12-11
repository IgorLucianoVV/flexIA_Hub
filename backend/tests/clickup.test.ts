import { describe, it, expect, vi, beforeEach } from "vitest";
import type { AxiosInstance } from "axios";
import { AxiosError } from "axios";

// Sem rede e sem banco: cliente HTTP, pool e health score são substituídos por dados fictícios.
const query = vi.fn();
vi.mock("../src/db", () => ({ pool: { query: (...a: unknown[]) => query(...a) } }));
const recalc = vi.fn(async () => {});
vi.mock("../src/modules/clients/healthScore", () => ({ recalculateClientHealth: (...a: unknown[]) => recalc(...a) }));

import { fetchClickupTasks, describeClickupError } from "../src/modules/integrations/clickup/api";
import { syncClickupTasksForAllClients } from "../src/modules/integrations/clickup/client";
import { config } from "../src/config";

const FAKE_TOKEN = "pk_fake_token_0000";
const task = (id: string, extra: object = {}) => ({
  id,
  name: `Task fictícia ${id}`,
  status: { status: "open" },
  list: { name: "Lista X" },
  assignees: [{ username: "fulano" }],
  due_date: "1700000000000",
  url: `https://app.clickup.test/t/${id}`,
  priority: { priority: "high" },
  ...extra,
});
const ok = (tasks: unknown[], last = false) => ({ data: { tasks, last_page: last }, headers: {}, status: 200 });
const fail = (status?: number, headers: Record<string, string> = {}, code?: string) =>
  new AxiosError("falhou", code, undefined, undefined, status ? ({ status, headers, data: {} } as any) : undefined);
const opts = { maxPages: 5, maxRetries: 2, retryBaseMs: 10, sleep: vi.fn(async () => {}) };
const fakeHttp = (get: ReturnType<typeof vi.fn>) => ({ get }) as unknown as AxiosInstance;

beforeEach(() => {
  query.mockReset();
  recalc.mockClear();
  opts.sleep.mockClear();
});

describe("fetchClickupTasks", () => {
  it("pagina (page 0-based) até last_page", async () => {
    const get = vi.fn().mockResolvedValueOnce(ok([task("1")])).mockResolvedValueOnce(ok([task("2")], true));
    const result = await fetchClickupTasks(fakeHttp(get), "/team/1/task", { include_closed: true }, opts);
    expect(result.map((t) => t.id)).toEqual(["1", "2"]);
    expect(get).toHaveBeenNthCalledWith(1, "/team/1/task", { params: { include_closed: true, page: 0 } });
    expect(get).toHaveBeenNthCalledWith(2, "/team/1/task", { params: { include_closed: true, page: 1 } });
  });

  it("encerra em página vazia mesmo sem last_page", async () => {
    const get = vi.fn().mockResolvedValueOnce(ok([task("1")])).mockResolvedValueOnce(ok([]));
    expect(await fetchClickupTasks(fakeHttp(get), "/x", {}, opts)).toHaveLength(1);
  });

  it("faz retry em 429 respeitando Retry-After e em 5xx com backoff", async () => {
    const get = vi.fn().mockRejectedValueOnce(fail(429, { "retry-after": "2" })).mockRejectedValueOnce(fail(503)).mockResolvedValueOnce(ok([task("1")], true));
    expect(await fetchClickupTasks(fakeHttp(get), "/x", {}, opts)).toHaveLength(1);
    expect(opts.sleep.mock.calls.map((c) => c[0])).toEqual([2000, 20]);
  });

  it("usa X-RateLimit-Reset quando não há Retry-After", async () => {
    const reset = String(Math.ceil(Date.now() / 1000) + 3);
    const get = vi.fn().mockRejectedValueOnce(fail(429, { "x-ratelimit-reset": reset })).mockResolvedValueOnce(ok([], true));
    await fetchClickupTasks(fakeHttp(get), "/x", {}, opts);
    const waited = opts.sleep.mock.calls[0][0] as number;
    expect(waited).toBeGreaterThan(1000);
    expect(waited).toBeLessThanOrEqual(4000);
  });

  it("não repete em 401 e desiste após esgotar tentativas", async () => {
    const g1 = vi.fn().mockRejectedValue(fail(401));
    await expect(fetchClickupTasks(fakeHttp(g1), "/x", {}, opts)).rejects.toBeTruthy();
    expect(g1).toHaveBeenCalledTimes(1);
    const g2 = vi.fn().mockRejectedValue(fail(undefined, {}, "ECONNRESET"));
    await expect(fetchClickupTasks(fakeHttp(g2), "/x", {}, opts)).rejects.toBeTruthy();
    expect(g2).toHaveBeenCalledTimes(3);
  });

  it("limita páginas e rejeita resposta inesperada", async () => {
    const g1 = vi.fn().mockResolvedValue(ok([task("1")]));
    await expect(fetchClickupTasks(fakeHttp(g1), "/x", {}, { ...opts, maxPages: 2 })).rejects.toMatchObject({ status: 502 });
    expect(g1).toHaveBeenCalledTimes(2);
    const g2 = vi.fn().mockResolvedValue({ data: "<html/>", headers: {} });
    await expect(fetchClickupTasks(fakeHttp(g2), "/x", {}, opts)).rejects.toMatchObject({ status: 502 });
  });
});

describe("describeClickupError", () => {
  it("remove o token e traduz status", () => {
    expect(describeClickupError(new Error(`erro ${FAKE_TOKEN}`), FAKE_TOKEN)).not.toContain(FAKE_TOKEN);
    expect(describeClickupError(fail(401))).toContain("CLICKUP_API_TOKEN");
    expect(describeClickupError(fail(undefined, {}, "ECONNABORTED"))).toContain("tempo esgotado");
  });
});

describe("syncClickupTasksForAllClients", () => {
  const withConfig = async (patch: Partial<typeof config.clickup>, fn: () => Promise<void>) => {
    const saved = { ...config.clickup };
    Object.assign(config.clickup, patch);
    try {
      await fn();
    } finally {
      Object.assign(config.clickup, saved);
    }
  };
  const mapping = (type: string, value: string, name = "Cliente Fictício") => ({ client_id: "c1", client_name: name, mapping_type: type, mapping_value: value });

  it("sem token degrada com mensagem clara e não chama a rede", async () => {
    await withConfig({ apiToken: "" }, async () => {
      const get = vi.fn();
      const result = await syncClickupTasksForAllClients({ http: fakeHttp(get) });
      expect(result).toMatchObject({ synced: false, reason: expect.stringContaining("CLICKUP_API_TOKEN") });
      expect(get).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    });
  });

  it("sincroniza por lista e por tag (paginado) e recalcula o health", async () => {
    await withConfig({ apiToken: FAKE_TOKEN, teamId: "999" }, async () => {
      query.mockImplementation(async (sql: string) =>
        sql.includes("client_clickup_mappings") ? { rows: [mapping("list", "L1"), mapping("tag", "cliente-x")] } : { rows: [] }
      );
      const get = vi.fn(async (path: string, c: any) => {
        if (path === "/list/L1/task") return ok([task("1")], true);
        return c.params.page === 0 ? ok([task("2")]) : ok([task("3")], true);
      });
      const result = await syncClickupTasksForAllClients({ http: fakeHttp(get as any), sleep: async () => {} });
      expect(result).toEqual({ synced: true, mappingsProcessed: 2, tasksSynced: 3, errors: [] });
      expect(get).toHaveBeenCalledWith("/team/999/task", { params: { tags: ["cliente-x"], include_closed: true, page: 0 } });
      expect(recalc).toHaveBeenCalledTimes(1);
    });
  });

  it("filtra por campo customizado", async () => {
    await withConfig({ apiToken: FAKE_TOKEN, teamId: "999" }, async () => {
      query.mockImplementation(async (sql: string) => (sql.includes("client_clickup_mappings") ? { rows: [mapping("custom_field", "Cliente")] } : { rows: [] }));
      const get = vi.fn().mockResolvedValue(
        ok([task("1", { custom_fields: [{ name: "Cliente", value: "Cliente Fictício" }] }), task("2", { custom_fields: [{ name: "Cliente", value: "Outro" }] })], true)
      );
      const result = await syncClickupTasksForAllClients({ http: fakeHttp(get) });
      expect(result).toMatchObject({ synced: true, tasksSynced: 1 });
    });
  });

  it("sem CLICKUP_TEAM_ID, mapeamento por tag vira erro claro sem derrubar o sync", async () => {
    await withConfig({ apiToken: FAKE_TOKEN, teamId: "" }, async () => {
      query.mockImplementation(async (sql: string) => (sql.includes("client_clickup_mappings") ? { rows: [mapping("tag", "x")] } : { rows: [] }));
      const get = vi.fn();
      const result: any = await syncClickupTasksForAllClients({ http: fakeHttp(get) });
      expect(result.errors[0]).toContain("CLICKUP_TEAM_ID");
      expect(get).not.toHaveBeenCalled();
    });
  });

  it("falha de um mapeamento não vaza token e não impede os demais; 401 aborta com 502", async () => {
    await withConfig({ apiToken: FAKE_TOKEN, teamId: "999" }, async () => {
      query.mockImplementation(async (sql: string) =>
        sql.includes("client_clickup_mappings") ? { rows: [mapping("list", "BAD", "A"), mapping("list", "OK", "B")] } : { rows: [] }
      );
      const get = vi.fn(async (path: string) => {
        if (path.includes("BAD")) throw fail(404);
        return ok([task("1")], true);
      });
      const result: any = await syncClickupTasksForAllClients({ http: fakeHttp(get as any), sleep: async () => {} });
      expect(result.tasksSynced).toBe(1);
      expect(result.errors).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain(FAKE_TOKEN);

      const unauth = vi.fn().mockRejectedValue(fail(401));
      await expect(syncClickupTasksForAllClients({ http: fakeHttp(unauth) })).rejects.toMatchObject({ status: 502, message: expect.stringContaining("401") });
    });
  });
});
