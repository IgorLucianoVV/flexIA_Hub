import { describe, expect, it } from "vitest";
import type { Client360 } from "../types";
import { buildClientPdf, clientPdfFileName } from "./clientPdf";

// Dados fictícios.
function fixture(overrides: Partial<Client360> = {}): Client360 {
  return {
    client: {
      id: "c1",
      name: "Empresa Exemplo Ltda",
      segment: "Varejo",
      status: "ativo",
      csm_owner: "Maria Teste",
      health_score: 62,
      health_breakdown: {
        base: 100,
        calculatedAt: "2026-12-01T10:00:00Z",
        components: [
          { key: "alertas", label: "Alertas abertos", count: 2, penalty: 20, maxPenalty: 30 },
          { key: "tarefas", label: "Tarefas atrasadas", count: 3, penalty: 18, maxPenalty: 25 },
        ],
      },
    },
    clickupTasks: [],
    clickupTasksTotal: 0,
    documents: [
      { id: "d1", title: "Manual de integração", source: "Drive", url: "https://exemplo.test/manual", category: "Técnico", updated_at: "2026-11-20" },
    ],
    alerts: [
      { id: "a1", severity: "alta", message: "Fluxo de URA sem resposta", source: "Monitoramento", resolved: false, created_at: "2026-12-02" },
      { id: "a2", severity: "baixa", message: "Alerta ja resolvido", resolved: true, created_at: "2026-11-01" },
    ],
    metrics: [],
    activationProjects: [],
    healthHistory: [],
    ...overrides,
  };
}

const NOW = new Date("2026-12-11T12:00:00Z");

describe("buildClientPdf", () => {
  it("gera um PDF A4 com título, data, composição, alertas abertos e documentos", async () => {
    const doc = await buildClientPdf(fixture(), NOW);
    const size = doc.internal.pageSize;
    expect(Math.round(size.getWidth())).toBe(210);
    expect(Math.round(size.getHeight())).toBe(297);

    const raw = doc.output();
    expect(raw.startsWith("%PDF-")).toBe(true);
    for (const expected of ["Empresa Exemplo Ltda", "Gerado em", "Alertas abertos", "Tarefas atrasadas", "Fluxo de URA sem resposta", "Manual de integra"]) {
      expect(raw).toContain(expected);
    }
    expect(raw).not.toContain("ja resolvido");
    expect(raw).not.toContain("Contatos");
  });

  it("trata cliente sem score, alertas nem documentos", async () => {
    const base = fixture();
    const doc = await buildClientPdf(
      fixture({ client: { ...base.client, health_score: null, health_breakdown: null }, alerts: [], documents: [] }),
      NOW,
    );
    const raw = doc.output();
    expect(raw).toContain("Nenhum alerta aberto.");
    expect(raw).toContain("Nenhum documento anexado.");
    expect(raw).toContain("Ainda n");
  });

  it("quebra em várias páginas quando há muitos documentos", async () => {
    const documents = Array.from({ length: 80 }, (_, i) => ({
      id: `d${i}`, title: `Documento fictício ${i}`, source: "Drive", category: "Geral", updated_at: "2026-11-20",
    }));
    const doc = await buildClientPdf(fixture({ documents }), NOW);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.output()).toContain("de " + doc.getNumberOfPages());
  });
});

describe("clientPdfFileName", () => {
  it("remove acentos e símbolos", () => {
    expect(clientPdfFileName("Açaí & Cia. S/A", NOW)).toBe("cliente-360-acai-cia-s-a-2026-12-11.pdf");
  });
});
