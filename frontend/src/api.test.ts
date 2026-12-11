import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "./api";
import { session } from "./session";
import { refreshSession } from "./api";

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  session.clear();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const authHeaderOf = (call: Parameters<typeof fetch>) => new Headers(call[1]?.headers).get("Authorization");

describe("cliente de API — renovação de sessão", () => {
  it("envia o access token em cada requisição", async () => {
    session.set({ token: "acesso-1" });
    fetchMock.mockResolvedValueOnce(json(200, { unreadCount: 2 }));

    await expect(api.getUnreadCount()).resolves.toEqual({ unreadCount: 2 });
    expect(authHeaderOf(fetchMock.mock.calls[0])).toBe("Bearer acesso-1");
  });

  it("renova o token em silêncio quando recebe 401 e repete a requisição", async () => {
    session.set({ token: "vencido" });
    fetchMock
      .mockResolvedValueOnce(json(401, { error: "Token inválido ou expirado" }))
      .mockResolvedValueOnce(json(200, { token: "novo", expiresIn: 3600, user: {} }))
      .mockResolvedValueOnce(json(200, { unreadCount: 5 }));

    await expect(api.getUnreadCount()).resolves.toEqual({ unreadCount: 5 });

    expect(fetchMock.mock.calls[1][0]).toBe("/api/auth/refresh");
    expect(authHeaderOf(fetchMock.mock.calls[2])).toBe("Bearer novo");
    // a renovação usa o cookie de sessão e os cabeçalhos exigidos pelo servidor
    const init = fetchMock.mock.calls[1][1]!;
    expect(init.credentials).toBe("include");
    expect(init.body).toBeUndefined();
    const headers = new Headers(init.headers);
    expect(headers.get("X-CSRF-Protection")).toBe("1");
    expect(headers.get("X-Token-Mode")).toBe("cookie");
    expect(session.getAccessToken()).toBe("novo");
  });

  it("faz uma única renovação mesmo com várias requisições recebendo 401 juntas", async () => {
    session.set({ token: "vencido" });
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return json(200, { token: "novo", expiresIn: 3600, user: {} });
      }
      return new Headers(init?.headers).get("Authorization") === "Bearer novo"
        ? json(200, { unreadCount: 1 })
        : json(401, { error: "expirado" });
    });

    await Promise.all([api.getUnreadCount(), api.getUnreadCount(), api.getUnreadCount()]);

    const refreshCalls = fetchMock.mock.calls.filter((call) => String(call[0]) === "/api/auth/refresh");
    expect(refreshCalls).toHaveLength(1);
  });

  it("encerra a sessão quando a renovação falha", async () => {
    session.set({ token: "vencido" });
    const onExpired = vi.fn();
    const unsubscribe = session.onExpired(onExpired);
    fetchMock
      .mockResolvedValueOnce(json(401, { error: "Token inválido ou expirado" }))
      .mockResolvedValueOnce(json(401, { error: "Sessão expirada. Entre de novo." }));

    await expect(api.getUnreadCount()).rejects.toMatchObject({ status: 401 });

    expect(session.getAccessToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it("não tenta renovar em rotas de autenticação (401 ali é credencial errada)", async () => {
    session.set({ token: "qualquer" });
    fetchMock.mockResolvedValueOnce(json(401, { error: "Email ou senha inválidos" }));

    await expect(api.login({ email: "a@b.c", password: "errada" })).rejects.toThrow("Email ou senha inválidos");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("transforma falha de rede em um erro legível", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = await api.getDashboard().catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toMatch(/Não foi possível falar com o servidor/);
  });

  it("login e logout usam cookie, credenciais e cabeçalho CSRF", async () => {
    fetchMock
      .mockResolvedValueOnce(json(200, { token: "t", expiresIn: 3600, user: {} }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await api.login({ email: "a@b.c", password: "senha-ficticia" });
    await api.logout();

    for (const call of fetchMock.mock.calls) {
      expect(call[1]?.credentials).toBe("include");
      expect(new Headers(call[1]?.headers).get("X-CSRF-Protection")).toBe("1");
    }
    expect(String(fetchMock.mock.calls[1][0])).toBe("/api/auth/logout");
    expect(fetchMock.mock.calls[1][1]?.body).toBeUndefined();
  });

  it("refreshSession devolve false quando não há cookie válido", async () => {
    fetchMock.mockResolvedValueOnce(json(401, { error: "Sessão inválida. Entre de novo." }));
    await expect(refreshSession()).resolves.toBe(false);
    expect(session.getAccessToken()).toBeNull();
  });
});

describe("sessão no navegador", () => {
  it("nunca grava token em localStorage e apaga os legados", async () => {
    localStorage.setItem("flexia_hub_refresh_token", "antigo");
    localStorage.setItem("flexia_hub_token", "antigo");
    vi.resetModules();
    const fresh = (await import("./session")).session;
    fresh.set({ token: "acesso" });

    expect(fresh.getAccessToken()).toBe("acesso");
    expect(localStorage.getItem("flexia_hub_refresh_token")).toBeNull();
    expect(localStorage.getItem("flexia_hub_token")).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain("acesso");
  });

  it("logout em outra aba derruba a sessão desta", async () => {
    session.set({ token: "acesso" });
    const listener = vi.fn();
    const off = session.onLoggedOutElsewhere(listener);

    window.dispatchEvent(new StorageEvent("storage", { key: "flexia_hub_logout_at", newValue: "123" }));

    expect(session.getAccessToken()).toBeNull();
    expect(listener).toHaveBeenCalledOnce();
    off();
  });

  it("broadcastLogout esquece o token e deixa um aviso sem segredo", () => {
    session.set({ token: "acesso" });
    session.broadcastLogout();
    expect(session.getAccessToken()).toBeNull();
    expect(localStorage.getItem("flexia_hub_logout_at")).toMatch(/^\d+$/);
  });
});
