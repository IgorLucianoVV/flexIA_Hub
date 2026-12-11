import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { api } from "../../api";
import { ReactionBar } from "./ReactionBar";
import { ForumAttachments } from "./ForumAttachments";

vi.mock("../../api", () => ({
  api: {
    setForumReaction: vi.fn(),
    uploadForumAttachment: vi.fn(),
    getForumAttachmentFile: vi.fn(),
    deleteForumAttachment: vi.fn(),
  },
}));
const mocked = vi.mocked(api);

beforeEach(() => vi.resetAllMocks());

describe("ReactionBar", () => {
  it("atualiza a contagem na hora e confirma com o valor do servidor", async () => {
    let resolve!: (v: any) => void;
    mocked.setForumReaction.mockReturnValue(new Promise((r) => (resolve = r)));
    render(<ReactionBar threadId="t1" replyId={null} counts={{ curtir: 2 }} mine={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Curtir: 2" }));
    // otimista: já mostra 3 e marcado, antes da resposta da API
    expect(screen.getByRole("button", { name: "Você curtiu: 3" })).toHaveAttribute("aria-pressed", "true");
    resolve({ reactions: { curtir: 3 }, myReactions: ["curtir"] });
    await waitFor(() => expect(mocked.setForumReaction).toHaveBeenCalledWith("t1", null, "curtir", true));
  });

  it("desfaz a reação", async () => {
    mocked.setForumReaction.mockResolvedValue({ reactions: {}, myReactions: [] });
    render(<ReactionBar threadId="t1" replyId="r1" counts={{ util: 1 }} mine={["util"]} />);
    await userEvent.click(screen.getByRole("button", { name: "Você marcou como útil: 1" }));
    await waitFor(() => expect(mocked.setForumReaction).toHaveBeenCalledWith("t1", "r1", "util", false));
    expect(await screen.findByRole("button", { name: "Útil" })).toHaveAttribute("aria-pressed", "false");
  });

  it("volta ao estado anterior e avisa quando a API falha", async () => {
    mocked.setForumReaction.mockRejectedValue(new Error("Erro 500"));
    render(<ReactionBar threadId="t1" replyId={null} counts={{ curtir: 2 }} mine={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Curtir: 2" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Não foi possível registrar a reação/);
    expect(screen.getByRole("button", { name: "Curtir: 2" })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("ForumAttachments", () => {
  const file = { id: "a1", file_name: "log.txt", mime_type: "text/plain", size_bytes: 2048, created_at: "2026-01-01T00:00:00Z" };

  it("não mostra nada sem anexos para quem não pode anexar", () => {
    const { container } = render(<ForumAttachments threadId="t1" replyId={null} canManage={false} onChanged={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("quem não é autor só vê o botão de baixar", () => {
    render(<ForumAttachments threadId="t1" replyId={null} attachments={[file]} canManage={false} onChanged={() => {}} />);
    expect(screen.getByRole("button", { name: "Baixar log.txt" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remover/ })).toBeNull();
    expect(screen.queryByText("Anexar arquivo")).toBeNull();
  });

  it("recusa no cliente tipo inválido e arquivo grande, sem chamar a API", async () => {
    const { container } = render(<ForumAttachments threadId="t1" replyId={null} canManage onChanged={() => {}} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const big = new File(["x"], "grande.zip");
    Object.defineProperty(big, "size", { value: 26 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [new File(["x"], "programa.exe"), big] } });
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/programa\.exe.*não aceito/);
    expect(alert).toHaveTextContent(/grande\.zip.*máximo é 25 MB/);
    expect(mocked.uploadForumAttachment).not.toHaveBeenCalled();
  });

  it("envia arquivo válido e avisa a tela para recarregar", async () => {
    mocked.uploadForumAttachment.mockResolvedValue(file as any);
    const onChanged = vi.fn();
    const { container } = render(<ForumAttachments threadId="t1" replyId="r1" canManage onChanged={onChanged} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["oi"], "log.txt")] } });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocked.uploadForumAttachment).toHaveBeenCalledWith("t1", "r1", expect.any(File));
  });

  it("mostra o erro do servidor quando o envio falha", async () => {
    mocked.uploadForumAttachment.mockRejectedValue(new Error("Limite de 5 anexos por item atingido"));
    const onChanged = vi.fn();
    const { container } = render(<ForumAttachments threadId="t1" replyId={null} canManage onChanged={onChanged} />);
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["oi"], "log.txt")] } });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Limite de 5 anexos/);
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("bloqueia anexar quando já há 5", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...file, id: `a${i}`, file_name: `f${i}.txt` }));
    render(<ForumAttachments threadId="t1" replyId={null} attachments={five} canManage onChanged={() => {}} />);
    expect(screen.getByRole("button", { name: /Anexar arquivo/ })).toBeDisabled();
  });

  it("remove depois de confirmar", async () => {
    mocked.deleteForumAttachment.mockResolvedValue(undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const onChanged = vi.fn();
    render(<ForumAttachments threadId="t1" replyId={null} attachments={[file]} canManage onChanged={onChanged} />);
    await userEvent.click(screen.getByRole("button", { name: "Remover log.txt" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocked.deleteForumAttachment).toHaveBeenCalledWith("t1", "a1");
  });

  it("mostra erro quando o download falha", async () => {
    mocked.getForumAttachmentFile.mockRejectedValue(new Error("Erro 404"));
    render(<ForumAttachments threadId="t1" replyId={null} attachments={[file]} canManage={false} onChanged={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Baixar log.txt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Não foi possível baixar "log.txt"/);
  });
});
