import { useRef, useState } from "react";
import { api } from "../../api";
import { ACCEPT_ATTR, formatBytes, MAX_ATTACHMENTS_PER_ITEM, MAX_UPLOAD_MB, validateAttachment } from "../../lib/forumEngagement";
import type { ForumAttachment } from "../../types";
import { IconDownload, IconPaperclip, IconTrash, IconUpload } from "../icons";

interface Props {
  threadId: string;
  replyId: string | null;
  attachments?: ForumAttachment[];
  /** Autor do item ou admin: pode anexar e remover. */
  canManage: boolean;
  onChanged: () => void;
}

/** Anexos de um tópico ou resposta: baixar (todos), anexar e remover (autor ou admin). */
export function ForumAttachments({ threadId, replyId, attachments = [], canManage, onChanged }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (attachments.length === 0 && !canManage) return null;
  const full = attachments.length >= MAX_ATTACHMENTS_PER_ITEM;

  async function send(files: File[]) {
    const problems: string[] = [];
    let attached = attachments.length;
    let sent = 0;
    for (const file of files) {
      const problem = validateAttachment(file, attached);
      if (problem) {
        problems.push(problem);
        continue;
      }
      setUploading(file.name);
      try {
        await api.uploadForumAttachment(threadId, replyId, file);
        attached += 1;
        sent += 1;
      } catch (err: any) {
        problems.push(`"${file.name}": ${err.message}`);
      }
    }
    setUploading(null);
    setErrors(problems);
    if (sent > 0) onChanged();
  }

  async function download(a: ForumAttachment) {
    setBusyId(a.id);
    setErrors([]);
    try {
      const blob = await api.getForumAttachmentFile(threadId, a.id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = a.file_name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err: any) {
      setErrors([`Não foi possível baixar "${a.file_name}". ${err.message}`]);
    } finally {
      setBusyId(null);
    }
  }

  async function remove(a: ForumAttachment) {
    if (!window.confirm(`Remover o anexo "${a.file_name}"?`)) return;
    setBusyId(a.id);
    setErrors([]);
    try {
      await api.deleteForumAttachment(threadId, a.id);
      onChanged();
    } catch (err: any) {
      setErrors([`Não foi possível remover "${a.file_name}". ${err.message}`]);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="mt-3" aria-label="Anexos">
      {attachments.length > 0 && (
        <ul className="space-y-1.5">
          {attachments.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs">
              <span className="flex items-center gap-2 min-w-0">
                <IconPaperclip className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                <span className="truncate font-medium text-gray-700">{a.file_name}</span>
                <span className="shrink-0 text-gray-400">{formatBytes(a.size_bytes)}</span>
              </span>
              <span className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => download(a)}
                  disabled={busyId === a.id}
                  aria-label={`Baixar ${a.file_name}`}
                  className="inline-flex items-center gap-1 text-gray-600 hover:text-indigo-600 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
                >
                  <IconDownload className="h-3.5 w-3.5" /> Baixar
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => remove(a)}
                    disabled={busyId === a.id}
                    aria-label={`Remover ${a.file_name}`}
                    className="inline-flex items-center gap-1 text-gray-600 hover:text-rose-600 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 rounded"
                  >
                    <IconTrash className="h-3.5 w-3.5" /> Remover
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <div className="mt-2">
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept={ACCEPT_ATTR}
            aria-label="Escolher arquivos para anexar"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void send(files);
            }}
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={!!uploading || full}
            className="inline-flex items-center gap-1.5 text-xs text-gray-600 hover:text-indigo-600 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded"
          >
            <IconUpload className="h-3.5 w-3.5" />
            {uploading ? `Enviando ${uploading}…` : "Anexar arquivo"}
          </button>
          <span className="ml-2 text-[11px] text-gray-400">
            {full ? `Limite de ${MAX_ATTACHMENTS_PER_ITEM} anexos atingido` : `até ${MAX_ATTACHMENTS_PER_ITEM} arquivos de ${MAX_UPLOAD_MB} MB`}
          </span>
        </div>
      )}

      {errors.length > 0 && (
        <ul role="alert" className="mt-1.5 space-y-0.5 text-xs text-rose-600">
          {errors.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}
    </section>
  );
}
