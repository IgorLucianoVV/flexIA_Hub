import type { ForumReactionCounts, ForumReactionType } from "../types";

/** Mesmos limites do servidor (backend: MAX_ATTACHMENTS_PER_ITEM, MAX_UPLOAD_MB padrão, ACCEPTED_EXTENSIONS). O servidor continua validando. */
export const MAX_ATTACHMENTS_PER_ITEM = 5;
export const MAX_UPLOAD_MB = 25;
export const ACCEPTED_EXTENSIONS = [
  "pdf", "png", "jpg", "jpeg", "gif", "webp", "svg", "txt", "md", "csv", "json", "yaml", "yml",
  "xml", "log", "sql", "py", "js", "ts", "drawio", "docx", "xlsx", "pptx", "zip",
];
export const ACCEPT_ATTR = ACCEPTED_EXTENSIONS.map((e) => `.${e}`).join(",");

export const REACTIONS: { type: ForumReactionType; label: string; done: string }[] = [
  { type: "curtir", label: "Curtir", done: "Você curtiu" },
  { type: "util", label: "Útil", done: "Você marcou como útil" },
];

export interface ReactionState {
  counts: ForumReactionCounts;
  mine: ForumReactionType[];
}

/** Aplica (ou desfaz) uma reação localmente, para a atualização otimista. Nunca deixa a contagem negativa. */
export function applyReaction(state: ReactionState, type: ForumReactionType, on: boolean): ReactionState {
  const has = state.mine.includes(type);
  if (on === has) return state;
  const current = state.counts[type] ?? 0;
  return {
    counts: { ...state.counts, [type]: Math.max(0, current + (on ? 1 : -1)) },
    mine: on ? [...state.mine, type] : state.mine.filter((t) => t !== type),
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0).replace(".", ",")} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

/** Valida um arquivo antes de enviar. Devolve a mensagem de erro, ou null se estiver tudo certo. */
export function validateAttachment(file: { name: string; size: number }, alreadyAttached: number): string | null {
  if (alreadyAttached >= MAX_ATTACHMENTS_PER_ITEM) {
    return `Limite de ${MAX_ATTACHMENTS_PER_ITEM} anexos por item atingido.`;
  }
  const dot = file.name.lastIndexOf(".");
  const ext = dot >= 0 ? file.name.slice(dot + 1).toLowerCase() : "";
  if (!ACCEPTED_EXTENSIONS.includes(ext)) {
    return `"${file.name}": tipo de arquivo não aceito. Use, por exemplo: pdf, png, txt, docx, xlsx ou zip.`;
  }
  if (file.size === 0) return `"${file.name}": o arquivo está vazio.`;
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `"${file.name}" tem ${formatBytes(file.size)}; o máximo é ${MAX_UPLOAD_MB} MB.`;
  }
  return null;
}
