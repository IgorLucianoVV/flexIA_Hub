import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "./api";
import { AuthProvider, useAuth } from "./AuthContext";
import { createQueryClient, queryClient } from "./queryClient";
import { keys, useDashboard, useForumThread } from "./queries";
import { session } from "./session";
import type { DashboardSummary, User } from "./types";

const userA = { id: "a", name: "Ana Teste", email: "ana@example.com", role: "admin" } as User;
const userB = { id: "b", name: "Beto Teste", email: "beto@example.com", role: "analista_suporte" } as User;

const summary = (total: number) => ({ clients: { total } }) as unknown as DashboardSummary;

afterEach(() => {
  vi.restoreAllMocks();
  queryClient.clear();
});

function DashboardProbe({ tag }: { tag: string }) {
  const { data } = useDashboard();
  return <p data-testid={tag}>{data ? `clientes:${data.clients.total}` : "vazio"}</p>;
}

describe("cache de dados do servidor", () => {
  it("deduplica: dois componentes pedindo o mesmo recurso fazem uma única chamada", async () => {
    const spy = vi.spyOn(api, "getDashboard").mockResolvedValue(summary(3));
    const client = createQueryClient();
    render(
      <QueryClientProvider client={client}>
        <DashboardProbe tag="um" />
        <DashboardProbe tag="dois" />
      </QueryClientProvider>
    );
    await screen.findByText("clientes:3", { selector: '[data-testid="um"]' });
    await screen.findByText("clientes:3", { selector: '[data-testid="dois"]' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("mostra o dado do cache na hora ao voltar à tela e revalida em segundo plano", async () => {
    const spy = vi.spyOn(api, "getDashboard").mockResolvedValueOnce(summary(3)).mockResolvedValueOnce(summary(4));
    const client = createQueryClient();
    const ui = (
      <QueryClientProvider client={client}>
        <DashboardProbe tag="p" />
      </QueryClientProvider>
    );
    const first = render(ui);
    await screen.findByText("clientes:3");
    first.unmount();

    render(ui);
    // Cache primeiro (sem "Carregando"), depois o valor novo.
    expect(screen.getByTestId("p")).toHaveTextContent("clientes:3");
    await screen.findByText("clientes:4");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("revalida quando a aba volta ao foco", async () => {
    const spy = vi.spyOn(api, "getDashboard").mockResolvedValueOnce(summary(3)).mockResolvedValue(summary(5));
    render(
      <QueryClientProvider client={createQueryClient()}>
        <DashboardProbe tag="p" />
      </QueryClientProvider>
    );
    await screen.findByText("clientes:3");
    act(() => {
      window.dispatchEvent(new Event("visibilitychange"));
    });
    await screen.findByText("clientes:5");
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("invalida o recurso após uma mutação e busca de novo", async () => {
    const thread = (replies: number) => ({ thread: { id: "t1" }, replies: Array(replies).fill({}) }) as never;
    const spy = vi.spyOn(api, "getForumThread").mockResolvedValueOnce(thread(1)).mockResolvedValue(thread(2));
    vi.spyOn(api, "replyForumThread").mockResolvedValue({} as never);

    function Probe() {
      const qc = useQueryClient();
      const { data } = useForumThread("t1");
      return (
        <>
          <p>respostas:{data?.replies.length ?? "-"}</p>
          <button
            onClick={async () => {
              await api.replyForumThread("t1", "oi");
              await qc.invalidateQueries({ queryKey: keys.forum });
            }}
          >
            responder
          </button>
        </>
      );
    }
    render(
      <QueryClientProvider client={createQueryClient()}>
        <Probe />
      </QueryClientProvider>
    );
    await screen.findByText("respostas:1");
    await userEvent.click(screen.getByText("responder"));
    await screen.findByText("respostas:2");
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("cache e sessão", () => {
  function Harness() {
    const { user, login, logout } = useAuth();
    return (
      <>
        <p>usuário:{user?.name ?? "nenhum"}</p>
        {user && <DashboardProbe tag="painel" />}
        <button onClick={logout}>sair</button>
        <button onClick={() => login({ token: "t-b", refreshToken: "r-b" }, userB)}>entrar como Beto</button>
      </>
    );
  }

  beforeEach(() => {
    session.set({ token: "t-a", refreshToken: "r-a" });
    vi.spyOn(api, "me").mockResolvedValue(userA);
    vi.spyOn(api, "logout").mockResolvedValue(undefined);
  });

  it("limpa o cache no logout e não mostra dado do usuário anterior para o próximo", async () => {
    const spy = vi
      .spyOn(api, "getDashboard")
      .mockResolvedValueOnce(summary(111)) // dado da Ana
      .mockResolvedValue(summary(222)); // dado do Beto
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Harness />
        </AuthProvider>
      </QueryClientProvider>
    );
    await screen.findByText("clientes:111");
    expect(queryClient.getQueryData(keys.dashboard)).toBeDefined();

    await userEvent.click(screen.getByText("sair"));
    await screen.findByText("usuário:nenhum");
    await waitFor(() => expect(queryClient.getQueryData(keys.dashboard)).toBeUndefined());
    expect(screen.queryByText("clientes:111")).toBeNull();

    await userEvent.click(screen.getByText("entrar como Beto"));
    await screen.findByText("clientes:222");
    expect(screen.queryByText("clientes:111")).toBeNull();
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("limpa o cache quando a sessão expira e não pode ser renovada", async () => {
    vi.spyOn(api, "getDashboard").mockResolvedValue(summary(111));
    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <Harness />
        </AuthProvider>
      </QueryClientProvider>
    );
    await screen.findByText("clientes:111");
    act(() => session.notifyExpired());
    await screen.findByText("usuário:nenhum");
    await waitFor(() => expect(queryClient.getQueryData(keys.dashboard)).toBeUndefined());
  });
});
