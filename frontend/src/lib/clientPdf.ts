import type { jsPDF } from "jspdf";
import type { Client360 } from "../types";
import { formatDay } from "./format";

const SEVERITY_LABELS: Record<string, string> = { baixa: "Baixa", media: "Média", alta: "Alta", critica: "Crítica" };
const STATUS_LABELS: Record<string, string> = { ativo: "Ativo", inativo: "Inativo", onboarding: "Onboarding" };

const MARGIN = 15; // mm
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - MARGIN * 2;
const LINE = 5; // mm entre linhas de 10pt

/** Nome de arquivo seguro: "cliente-360-<nome>-AAAA-MM-DD.pdf". */
export function clientPdfFileName(name: string, now: Date): string {
  const slug =
    name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "cliente";
  return `cliente-360-${slug}-${now.toISOString().slice(0, 10)}.pdf`;
}

function formatGeneratedAt(now: Date): string {
  return now.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

/**
 * Monta o PDF (A4, retrato) da visão 360 de um cliente: resumo, health score com a composição,
 * alertas abertos e documentos. Contatos ainda não fazem parte do PDF.
 * A biblioteca é carregada sob demanda para não pesar no carregamento inicial do Hub.
 */
export async function buildClientPdf(data: Client360, now: Date = new Date()): Promise<jsPDF> {
  const { jsPDF: JsPdf } = await import("jspdf");
  const doc = new JsPdf({ unit: "mm", format: "a4", orientation: "portrait", compress: false });
  const { client, alerts, documents } = data;
  const openAlerts = alerts.filter((a) => !a.resolved);
  let y = MARGIN;

  doc.setProperties({ title: `Cliente 360 - ${client.name}`, subject: "Visão 360 do cliente" });

  const ensure = (height: number) => {
    if (y + height > PAGE_H - MARGIN - 8) {
      doc.addPage();
      y = MARGIN;
    }
  };

  const text = (value: string, opts: { size?: number; bold?: boolean; color?: number; indent?: number } = {}) => {
    const { size = 10, bold = false, color = 30, indent = 0 } = opts;
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(color);
    const lineHeight = size * 0.5;
    const lines: string[] = doc.splitTextToSize(value, CONTENT_W - indent);
    for (const line of lines) {
      ensure(lineHeight);
      y += lineHeight;
      doc.text(line, MARGIN + indent, y);
    }
    y += lineHeight > LINE ? 1 : 0;
  };

  const section = (title: string) => {
    ensure(18);
    y += 5;
    text(title, { size: 12, bold: true });
    doc.setDrawColor(200);
    doc.line(MARGIN, y + 1, PAGE_W - MARGIN, y + 1);
    y += 3;
  };

  // Cabeçalho
  text("Cliente 360", { size: 9, color: 110 });
  text(client.name, { size: 18, bold: true });
  text(`Gerado em ${formatGeneratedAt(now)}`, { size: 9, color: 110 });

  // Resumo
  section("Resumo");
  const summary: [string, string][] = [
    ["Status", STATUS_LABELS[client.status] ?? client.status],
    ["Segmento", client.segment ?? "Não informado"],
    ["CSM responsável", client.csm_owner ?? "—"],
    ["Health score", client.health_score != null ? `${client.health_score} / 100` : "Ainda não calculado"],
    ["Alertas abertos", String(openAlerts.length)],
    ["Projetos de ativação", String(data.activationProjects.length)],
  ];
  for (const [label, value] of summary) text(`${label}: ${value}`);
  if (client.health_score != null && client.health_score < 70) text("Atenção: cliente em risco.", { bold: true });

  // Health score
  section("Health score: composição");
  const breakdown = client.health_breakdown;
  if (!breakdown) {
    text("Ainda não calculado.", { color: 110 });
  } else {
    text(`O score parte de ${breakdown.base} e cada sinal desconta pontos, até um teto.`, { size: 9, color: 110 });
    for (const c of breakdown.components) {
      text(`${c.label}: ${c.count} ocorrência(s), -${c.penalty} pt (teto ${c.maxPenalty})`, { indent: 3 });
    }
    const total = breakdown.components.reduce((sum, c) => sum + c.penalty, 0);
    text(`Total descontado: -${total} pt. Calculado em ${formatDay(breakdown.calculatedAt)}.`, { bold: true });
  }

  // Alertas
  section(`Alertas abertos (${openAlerts.length})`);
  if (openAlerts.length === 0) text("Nenhum alerta aberto.", { color: 110 });
  for (const a of openAlerts) {
    const severity = SEVERITY_LABELS[a.severity] ?? a.severity;
    text(`[${severity}] ${a.message}`, { indent: 3 });
    text(`${a.source ? `${a.source} · ` : ""}aberto em ${formatDay(a.created_at)}`, { size: 8, color: 110, indent: 6 });
  }

  // Documentos
  section(`Documentos (${documents.length})`);
  if (documents.length === 0) text("Nenhum documento anexado.", { color: 110 });
  for (const d of documents) {
    text(d.title, { indent: 3, bold: true });
    const meta = [d.category, d.source, `atualizado em ${formatDay(d.updated_at)}`].filter(Boolean).join(" · ");
    text(meta, { size: 8, color: 110, indent: 6 });
    if (d.url) text(d.url, { size: 8, color: 80, indent: 6 });
  }

  // Rodapé com paginação
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(130);
    doc.text(`FlexIA Hub · Cliente 360 · ${client.name}`, MARGIN, PAGE_H - 8);
    doc.text(`Página ${p} de ${pages}`, PAGE_W - MARGIN, PAGE_H - 8, { align: "right" });
  }

  return doc;
}

export async function exportClientPdf(data: Client360, now: Date = new Date()): Promise<void> {
  const doc = await buildClientPdf(data, now);
  doc.save(clientPdfFileName(data.client.name, now));
}
