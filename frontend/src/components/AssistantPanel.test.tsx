import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AssistantPanel } from "./AssistantPanel";
import { api, ApiError, type AssistantStreamHandlers } from "../api";
import type { AssistantResponse } from "../types";

vi.mock("../api", async (importOriginal) => {
  const real = await importOriginal<typeof import("../api")>();
  return {
    ...real,
    api: {
      getAssistantStatus: vi.fn(),
      getAssistantHistory: vi.fn(),
      askAssistantStream: vi.fn(),
      askAssistant: vi.fn(),
      sendAssistantFeedback: vi.fn(),
      clearAssistantHistory: vi.fn(),
      reindexAssistant: vi.fn(),
    },
  };
});

const stream = vi.mocked(api.askAssistantStream);
const complete = vi.mocked(api.askAssistant);

const FINAL: AssistantResponse = {
  answer: "Dois clientes em risco.",
  sources_used: ["clientes"],
  citations: [{ type: "cliente", id: "1", label: "Cliente Fictício", path: "/clientes/1" }],
  ai_configured: true,
  interactionId: "i-1",
};

function setup() {
  render(
    <MemoryRouter>
      <AssistantPanel open onClose={() => undefined} />
    </MemoryRouter>
  );
  return userEvent.setup();
}

async function ask(user: ReturnType<typeof userEvent.setup>, text = "Quais clientes estão em risco?") {
  await user.type(screen.getByPlaceholderText(/Pergunte algo/), text);
  await user.click(screen.getByRole("button", { name: "Enviar" }));
}

beforeEach(() => {
  vi.mocked(api.getAssistantStatus).mockResolvedValue({ ok: true, configured: true });
  vi.mocked(api.getAssistantHistory).mockResolvedValue([]);
  stream.mockReset();
  complete.mockReset();
  vi.mocked(api.sendAssistantFeedback).mockReset();
});

describe("AssistantPanel — resposta em streaming", () => {
  it("mostra o texto conforme chega e só exibe fontes e avaliação ao final", async () => {
    let handlers!: AssistantStreamHandlers;
    let finish!: (r: AssistantResponse) => void;
    stream.mockImplementation((_q, h) => {
      handlers = h;
      return new Promise((resolve) => (finish = resolve));
    });
    const user = setup();
    await ask(user);

    expect(await screen.findByText("Pensando…")).toBeInTheDocument();
    handlers.onToken("Dois ");
    expect(await screen.findByText(/Dois/)).toBeInTheDocument();
    handlers.onToken("clientes em risco.");
    expect(await screen.findByText("Dois clientes em risco.")).toBeInTheDocument();
    expect(screen.queryByText("Essa resposta ajudou?")).not.toBeInTheDocument();
    expect(screen.queryByText(/Cliente Fictício/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Parar/ })).toBeInTheDocument();

    finish(FINAL);
    expect(await screen.findByText("Essa resposta ajudou?")).toBeInTheDocument();
    expect(screen.getByText(/Cliente: Cliente Fictício/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Parar/ })).not.toBeInTheDocument();
  });

  it("permite parar: mantém o texto parcial e avisa que foi interrompida", async () => {
    stream.mockImplementation(
      (_q, h) =>
        new Promise((_resolve, reject) => {
          h.onToken("Começo da resposta");
          h.signal?.addEventListener("abort", () => reject(new DOMException("abortado", "AbortError")));
        })
    );
    const user = setup();
    await ask(user);

    await user.click(await screen.findByRole("button", { name: /Parar/ }));

    expect(await screen.findByText(/Resposta interrompida por você/)).toBeInTheDocument();
    expect(screen.getByText("Começo da resposta")).toBeInTheDocument();
    expect(screen.queryByText("Essa resposta ajudou?")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Enviar" })).toBeInTheDocument();
  });

  it("reconecta uma vez quando a conexão cai antes de qualquer texto", async () => {
    stream.mockRejectedValueOnce(new ApiError(0, "A conexão caiu durante a resposta."));
    stream.mockResolvedValueOnce(FINAL);
    const user = setup();
    await ask(user);

    expect(await screen.findByText("Essa resposta ajudou?")).toBeInTheDocument();
    expect(stream).toHaveBeenCalledTimes(2);
    expect(complete).not.toHaveBeenCalled();
  });

  it("usa o endpoint sem streaming quando o servidor não oferece o stream", async () => {
    stream.mockRejectedValueOnce(new ApiError(404, "Não encontrado"));
    complete.mockResolvedValueOnce(FINAL);
    const user = setup();
    await ask(user);

    expect(await screen.findByText("Dois clientes em risco.")).toBeInTheDocument();
    expect(complete).toHaveBeenCalledWith("Quais clientes estão em risco?");
    expect(await screen.findByText("Essa resposta ajudou?")).toBeInTheDocument();
  });

  it("mostra erro com 'Tentar de novo' quando o stream cai no meio e deixa refazer", async () => {
    stream.mockImplementationOnce(async (_q, h) => {
      h.onToken("Parte da resp");
      throw new ApiError(0, "A conexão caiu durante a resposta.");
    });
    stream.mockResolvedValueOnce(FINAL);
    const user = setup();
    await ask(user);

    expect(await screen.findByRole("alert")).toHaveTextContent("A conexão caiu durante a resposta.");
    expect(screen.getByText("Parte da resp")).toBeInTheDocument();
    expect(complete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.getByText("Dois clientes em risco.")).toBeInTheDocument());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Parte da resp")).not.toBeInTheDocument();
  });

  it("mostra a mensagem do servidor quando a pergunta é recusada", async () => {
    stream.mockRejectedValueOnce(new ApiError(503, "O serviço de IA não está disponível."));
    const user = setup();
    await ask(user);

    expect(await screen.findByRole("alert")).toHaveTextContent("O serviço de IA não está disponível.");
    expect(complete).not.toHaveBeenCalled();
  });

  it("permite avaliar a resposta depois que ela termina", async () => {
    stream.mockResolvedValueOnce(FINAL);
    vi.mocked(api.sendAssistantFeedback).mockResolvedValue({ id: "i-1", feedback: 1 });
    const user = setup();
    await ask(user);

    await user.click(await screen.findByRole("button", { name: "Resposta ajudou" }));
    expect(api.sendAssistantFeedback).toHaveBeenCalledWith("i-1", 1);
  });
});
