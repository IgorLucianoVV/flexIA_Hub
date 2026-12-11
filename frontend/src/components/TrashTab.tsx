import { useCallback, useEffect, useState } from "react";
import { api } from "../api";
import type { TrashEntry, TrashType } from "../types";
import { formatDateTime, timeAgo } from "../lib/format";

const TYPES: { value: TrashType | ""; label: string }[] = [
  { value: "", label: "Tudo" },
  { value: "cliente", label: "Clientes" },
  { value: "catalogo", label: "Catálogo" },
  { value: "topico", label: "Tópicos do fórum" },
  { value: "resposta", label: "Respostas do fórum" },
  { value: "ativacao", label: "Projetos de ativação" },
  { value: "documento", label: "Documentos de clientes" },
];
const TYPE_LABEL: Record<TrashType, string> = {
  cliente: "Cliente",
  catalogo: "Catálogo",
  topico: "Tópico",
  resposta: "Resposta",
  ativacao: "Projeto de ativação",
  documento: "Documento",
};
const PAGE = 20;

/** Lixeira (só admin): lista o que foi apagado e permite restaurar. */
export function TrashTab() {
  const [type, setType] = useState<TrashType | "">("");
  const [items, setItems] = useState<TrashEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    return api
      .getTrash({ type: type || undefined, limit: PAGE, offset: 0 })
      .then((res) => {
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [type]);

  useEffect(() => {
    setNotice(null);
    load();
  }, [load]);

  async function loadMore() {
    setError(null);
    try {
      const res = await api.getTrash({ type: type || undefined, limit: PAGE, offset: items.length });
      setItems((prev) => [...prev, ...res.items]);
      setTotal(res.total);
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function restore(entry: TrashEntry) {
    setBusyId(entry.id);
    setError(null);
    setNotice(null);
    try {
      const res = await api.restoreFromTrash(entry.type, entry.id);
      setItems((prev) => prev.filter((i) => !(i.type === entry.type && i.id === entry.id)));
      setTotal((t) => Math.max(0, t - 1));
      setNotice(`"${res.title}" foi restaurado.`);
    } catch (err: any) {
      // 409: o item pertence a algo que continua apagado (ex.: resposta de um tópico na lixeira).
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        Itens apagados ficam aqui sem prazo para sumir. Ao restaurar um cliente ou tópico, o que foi apagado junto com ele também volta.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por tipo">
        {TYPES.map((t) => (
          <button
            key={t.value}
            onClick={() => setType(t.value)}
            aria-pressed={type === t.value}
            className={`px-3 py-1.5 text-xs font-medium rounded-full border ${
              type === t.value ? "bg-gray-900 text-white border-gray-900" : "bg-white text-gray-600 border-gray-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-2.5">{notice}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-4 py-2.5">{error}</p>
      )}

      <div className="bg-white rounded-xl border border-gray-200">
        {loading ? (
          <p className="px-5 py-6 text-sm text-gray-400">Carregando…</p>
        ) : items.length === 0 ? (
          <p className="px-5 py-6 text-sm text-gray-400">A lixeira está vazia{type ? " para este tipo" : ""}.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {items.map((i) => (
              <li key={`${i.type}-${i.id}`} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium break-words">{i.title}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {TYPE_LABEL[i.type]} · apagado por {i.deleted_by_name ?? "pessoa removida"} ·{" "}
                    <time dateTime={i.deleted_at} title={formatDateTime(i.deleted_at)}>{timeAgo(i.deleted_at)}</time>
                  </p>
                </div>
                <button
                  onClick={() => restore(i)}
                  disabled={busyId === i.id}
                  aria-label={`Restaurar ${i.title}`}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-indigo-200 text-indigo-700 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50"
                >
                  {busyId === i.id ? "Restaurando…" : "Restaurar"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="flex items-center justify-between text-xs text-gray-500">
        <span>{items.length} de {total} itens</span>
        {items.length < total && (
          <button onClick={loadMore} className="text-indigo-600 font-medium hover:underline">Carregar mais</button>
        )}
      </div>
    </div>
  );
}
