import { useEffect, useRef, useState } from "react";
import { api } from "../../api";
import { applyReaction, REACTIONS, type ReactionState } from "../../lib/forumEngagement";
import type { ForumReactionCounts, ForumReactionType } from "../../types";
import { IconThumbUp } from "../icons";

interface Props {
  threadId: string;
  /** null = reações do próprio tópico. */
  replyId: string | null;
  counts?: ForumReactionCounts;
  mine?: ForumReactionType[];
}

/** Botões de reação com atualização otimista: a tela muda na hora e volta atrás, com aviso, se a API falhar. */
export function ReactionBar({ threadId, replyId, counts, mine }: Props) {
  const [state, setState] = useState<ReactionState>({ counts: counts ?? {}, mine: mine ?? [] });
  const [error, setError] = useState<string | null>(null);
  const pending = useRef(new Set<ForumReactionType>());
  const [, force] = useState(0);

  // Recarregar o tópico traz dados novos do servidor; acompanha, exceto durante uma reação em andamento.
  useEffect(() => {
    if (pending.current.size === 0) setState({ counts: counts ?? {}, mine: mine ?? [] });
  }, [counts, mine]);

  async function toggle(type: ForumReactionType) {
    if (pending.current.has(type)) return;
    const before = state;
    const on = !before.mine.includes(type);
    setError(null);
    pending.current.add(type);
    force((n) => n + 1);
    setState(applyReaction(before, type, on));
    try {
      const result = await api.setForumReaction(threadId, replyId, type, on);
      setState({ counts: result.reactions, mine: result.myReactions });
    } catch (err: any) {
      setState((now) => applyReaction(now, type, !on));
      setError(`Não foi possível ${on ? "registrar" : "desfazer"} a reação. ${err.message ?? ""}`.trim());
    } finally {
      pending.current.delete(type);
      force((n) => n + 1);
    }
  }

  return (
    <div className="mt-3">
      <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Reações">
        {REACTIONS.map(({ type, label, done }) => {
          const active = state.mine.includes(type);
          const count = state.counts[type] ?? 0;
          return (
            <button
              key={type}
              type="button"
              onClick={() => toggle(type)}
              aria-pressed={active}
              aria-label={`${active ? done : label}${count ? `: ${count}` : ""}`}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                active
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : "border-gray-200 text-gray-600 hover:bg-gray-50"
              }`}
            >
              <IconThumbUp className="h-3.5 w-3.5" />
              <span aria-hidden="true">{label}</span>
              {count > 0 && <span aria-hidden="true" className="tabular-nums">{count}</span>}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-xs text-rose-600 mt-1.5">{error}</p>
      )}
    </div>
  );
}
