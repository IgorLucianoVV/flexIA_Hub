import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientContacts, validateContact } from "./ClientContacts";
import { api } from "../api";
import type { ClientContact } from "../types";

vi.mock("../api", () => ({
  api: {
    getClientContacts: vi.fn(),
    createClientContact: vi.fn(),
    updateClientContact: vi.fn(),
    deleteClientContact: vi.fn(),
  },
}));

const mocked = vi.mocked(api);

const contact = (over: Partial<ClientContact>): ClientContact => ({
  id: "c1",
  client_id: "cl1",
  name: "Marcos Teste",
  job_title: "Diretor",
  email: "marcos.teste@exemplo.invalid",
  phone: "+55 11 5550-0101",
  role: "decisor",
  is_primary: true,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  ...over,
});

const page = (items: ClientContact[], total = items.length) => ({ items, total, limit: 20, offset: 0 });
const valid = { name: "Ana", jobTitle: "", email: "", phone: "", role: "outro" as const, isPrimary: false };

beforeEach(() => vi.resetAllMocks());

describe("validateContact", () => {
  it("exige nome e aceita o restante vazio", () => {
    expect(validateContact({ ...valid, name: "  " }).name).toBeTruthy();
    expect(validateContact(valid)).toEqual({});
  });
  it("rejeita email e telefone inválidos", () => {
    expect(validateContact({ ...valid, email: "sem-arroba" }).email).toBeTruthy();
    expect(validateContact({ ...valid, phone: "abc" }).phone).toBeTruthy();
    expect(validateContact({ ...valid, email: "a@b.co", phone: "+55 11 5550-0101" })).toEqual({});
  });
});

describe("ClientContacts", () => {
  it("mostra o estado de carregamento e depois a lista, com o principal marcado", async () => {
    mocked.getClientContacts.mockResolvedValue(page([contact({}), contact({ id: "c2", name: "Paula Exemplo", is_primary: false, role: "tecnico" })]));
    render(<ClientContacts clientId="cl1" canEdit />);
    expect(screen.getByRole("status")).toHaveTextContent("Carregando contatos");
    expect(await screen.findByText("Marcos Teste")).toBeInTheDocument();
    expect(screen.getByText("Principal")).toBeInTheDocument();
    expect(screen.getByText("Técnico")).toBeInTheDocument();
  });

  it("mostra o estado vazio", async () => {
    mocked.getClientContacts.mockResolvedValue(page([]));
    render(<ClientContacts clientId="cl1" canEdit />);
    expect(await screen.findByText(/Nenhum contato cadastrado/)).toBeInTheDocument();
  });

  it("mostra erro e permite tentar de novo", async () => {
    mocked.getClientContacts.mockRejectedValueOnce(new Error("Falha de rede")).mockResolvedValueOnce(page([contact({})]));
    render(<ClientContacts clientId="cl1" canEdit />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Falha de rede");
    await userEvent.click(screen.getByText("Tentar de novo"));
    expect(await screen.findByText("Marcos Teste")).toBeInTheDocument();
  });

  it("esconde as ações de edição para quem só pode ler", async () => {
    mocked.getClientContacts.mockResolvedValue(page([contact({})]));
    render(<ClientContacts clientId="cl1" canEdit={false} />);
    await screen.findByText("Marcos Teste");
    expect(screen.queryByText("+ Adicionar contato")).not.toBeInTheDocument();
    expect(screen.queryByText("Editar")).not.toBeInTheDocument();
  });

  it("valida o formulário antes de enviar e cria o contato", async () => {
    mocked.getClientContacts.mockResolvedValue(page([]));
    mocked.createClientContact.mockResolvedValue(contact({}));
    render(<ClientContacts clientId="cl1" canEdit />);
    await screen.findByText(/Nenhum contato/);
    await userEvent.click(screen.getByText("+ Adicionar contato"));
    const dialog = screen.getByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Adicionar" }));
    expect(within(dialog).getByText("Informe o nome do contato.")).toBeInTheDocument();
    expect(mocked.createClientContact).not.toHaveBeenCalled();

    await userEvent.type(within(dialog).getByLabelText(/^Nome/), "Ana Exemplo");
    await userEvent.type(within(dialog).getByLabelText(/^Email/), "invalido");
    await userEvent.click(within(dialog).getByRole("button", { name: "Adicionar" }));
    expect(within(dialog).getByText(/email válido/)).toBeInTheDocument();

    await userEvent.clear(within(dialog).getByLabelText(/^Email/));
    await userEvent.click(within(dialog).getByLabelText("Contato principal"));
    await userEvent.click(within(dialog).getByRole("button", { name: "Adicionar" }));
    await waitFor(() =>
      expect(mocked.createClientContact).toHaveBeenCalledWith("cl1", {
        name: "Ana Exemplo",
        jobTitle: null,
        email: null,
        phone: null,
        role: "outro",
        isPrimary: true,
      })
    );
  });

  it("torna um contato principal", async () => {
    mocked.getClientContacts.mockResolvedValue(page([contact({}), contact({ id: "c2", name: "Paula Exemplo", is_primary: false })]));
    mocked.updateClientContact.mockResolvedValue(contact({ id: "c2", is_primary: true }));
    render(<ClientContacts clientId="cl1" canEdit />);
    await screen.findByText("Paula Exemplo");
    await userEvent.click(screen.getByRole("button", { name: "Tornar Paula Exemplo o contato principal" }));
    await waitFor(() => expect(mocked.updateClientContact).toHaveBeenCalledWith("cl1", "c2", { isPrimary: true }));
  });

  it("pede confirmação antes de remover", async () => {
    mocked.getClientContacts.mockResolvedValue(page([contact({})]));
    mocked.deleteClientContact.mockResolvedValue(undefined);
    render(<ClientContacts clientId="cl1" canEdit />);
    await screen.findByText("Marcos Teste");
    await userEvent.click(screen.getByRole("button", { name: "Remover Marcos Teste" }));
    expect(mocked.deleteClientContact).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Sim, remover"));
    await waitFor(() => expect(mocked.deleteClientContact).toHaveBeenCalledWith("cl1", "c1"));
  });

  it("mostra o erro da API ao salvar", async () => {
    mocked.getClientContacts.mockResolvedValue(page([contact({})]));
    mocked.updateClientContact.mockRejectedValue(new Error("Contato não encontrado"));
    render(<ClientContacts clientId="cl1" canEdit />);
    await screen.findByText("Marcos Teste");
    await userEvent.click(screen.getByRole("button", { name: "Editar Marcos Teste" }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Contato não encontrado")).toBeInTheDocument();
  });
});
