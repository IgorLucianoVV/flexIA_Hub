import { describe, expect, it } from "vitest";
import { applyReaction, formatBytes, MAX_ATTACHMENTS_PER_ITEM, MAX_UPLOAD_MB, validateAttachment } from "./forumEngagement";

describe("applyReaction", () => {
  it("soma ao reagir e marca como minha", () => {
    expect(applyReaction({ counts: { curtir: 2 }, mine: [] }, "curtir", true)).toEqual({ counts: { curtir: 3 }, mine: ["curtir"] });
  });
  it("subtrai ao desfazer e nunca fica negativa", () => {
    expect(applyReaction({ counts: { util: 1 }, mine: ["util"] }, "util", false)).toEqual({ counts: { util: 0 }, mine: [] });
    expect(applyReaction({ counts: {}, mine: ["util"] }, "util", false).counts.util).toBe(0);
  });
  it("não muda nada se já estiver no estado pedido", () => {
    const s = { counts: { curtir: 1 }, mine: ["curtir" as const] };
    expect(applyReaction(s, "curtir", true)).toBe(s);
  });
});

describe("validateAttachment", () => {
  it("aceita arquivo válido", () => {
    expect(validateAttachment({ name: "Manual.PDF", size: 1000 }, 0)).toBeNull();
  });
  it("recusa tipo não aceito, vazio e sem extensão", () => {
    expect(validateAttachment({ name: "virus.exe", size: 10 }, 0)).toMatch(/tipo de arquivo não aceito/);
    expect(validateAttachment({ name: "semextensao", size: 10 }, 0)).toMatch(/não aceito/);
    expect(validateAttachment({ name: "a.txt", size: 0 }, 0)).toMatch(/vazio/);
  });
  it("recusa arquivo acima do limite de tamanho", () => {
    expect(validateAttachment({ name: "a.zip", size: MAX_UPLOAD_MB * 1024 * 1024 + 1 }, 0)).toMatch(/máximo é 25 MB/);
    expect(validateAttachment({ name: "a.zip", size: MAX_UPLOAD_MB * 1024 * 1024 }, 0)).toBeNull();
  });
  it("recusa quando o item já tem o máximo de anexos", () => {
    expect(validateAttachment({ name: "a.txt", size: 1 }, MAX_ATTACHMENTS_PER_ITEM)).toMatch(/Limite/);
  });
});

describe("formatBytes", () => {
  it("formata em B, KB e MB", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(2048)).toBe("2,0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5,0 MB");
  });
});
