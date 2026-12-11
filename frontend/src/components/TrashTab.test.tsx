import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TrashTab } from "./TrashTab";
import { api } from "../api";

vi.mock("../api", () => ({ api: { getTrash: vi.fn(), restoreFromTrash: vi.fn() } }));
const getTrash = vi.mocked(api.getTrash);
const restore = vi.mocked(api.restoreFromTrash);

const entry = (over: object = {}) => ({
  type: "cliente" as const,
  id: "c1",
  title: "Cliente Fictício",
  deleted_at: new Date().toISOString(),
  deleted_by: "u1",
  deleted_by_name: "Admin Teste",
  ...over,
});

describe("TrashTab (lixeira)", () => {
  beforeEach(() => {
    getTrash.mockReset();
    restore.mockReset();
  });

  it("mostra o estado vazio", async () => {
    getTrash.mockResolvedValue({ items: [], total: 0, limit: 20, offset: 0 });
    render(<TrashTab />);
    expect(await screen.findByText(/lixeira está vazia/)).toBeInTheDocument();
  });

  it("filtra por tipo", async () => {
    getTrash.mockResolvedValue({ items: [entry()], total: 1, limit: 20, offset: 0 });
    render(<TrashTab />);
    await screen.findByText("Cliente Fictício");
    await userEvent.click(screen.getByRole("button", { name: "Catálogo" }));
    await waitFor(() => expect(getTrash).toHaveBeenLastCalledWith({ type: "catalogo", limit: 20, offset: 0 }));
  });

  it("restaura, remove da lista e avisa", async () => {
    getTrash.mockResolvedValue({ items: [entry()], total: 1, limit: 20, offset: 0 });
    restore.mockResolvedValue({ type: "cliente", id: "c1", title: "Cliente Fictício", restored: true });
    render(<TrashTab />);
    await userEvent.click(await screen.findByRole("button", { name: "Restaurar Cliente Fictício" }));
    expect(restore).toHaveBeenCalledWith("cliente", "c1");
    expect(await screen.findByRole("status")).toHaveTextContent("foi restaurado");
    expect(screen.queryByText(/apagado por/)).not.toBeInTheDocument();
  });

  it("mostra o erro quando o pai continua apagado (409)", async () => {
    getTrash.mockResolvedValue({ items: [entry({ type: "resposta", id: "r1", title: "Resposta X" })], total: 1, limit: 20, offset: 0 });
    restore.mockRejectedValue(new Error("Restaure o tópico antes"));
    render(<TrashTab />);
    await userEvent.click(await screen.findByRole("button", { name: "Restaurar Resposta X" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Restaure o tópico antes");
    expect(screen.getByText("Resposta X")).toBeInTheDocument();
  });

  it("carrega mais itens (paginação)", async () => {
    getTrash
      .mockResolvedValueOnce({ items: [entry()], total: 2, limit: 20, offset: 0 })
      .mockResolvedValueOnce({ items: [entry({ id: "c2", title: "Outro Cliente" })], total: 2, limit: 20, offset: 1 });
    render(<TrashTab />);
    await userEvent.click(await screen.findByRole("button", { name: "Carregar mais" }));
    expect(await screen.findByText("Outro Cliente")).toBeInTheDocument();
    expect(getTrash).toHaveBeenLastCalledWith({ type: undefined, limit: 20, offset: 1 });
  });
});
