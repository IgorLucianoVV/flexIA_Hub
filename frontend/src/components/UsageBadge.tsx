import type { KnowledgeItem } from "../types";

type UsageData = Pick<KnowledgeItem, "usage_30d" | "views_30d" | "downloads_30d" | "assistant_30d">;

export type UsageLevel = "sem-dados" | "baixo" | "medio" | "alto";

/** Faixas de uso nos últimos 30 dias (consultas somadas: aberturas, downloads e citações do Assistente). */
export function usageLevel(total: number | undefined | null): UsageLevel {
  if (!total || total <= 0) return "sem-dados";
  if (total < 5) return "baixo";
  if (total < 20) return "medio";
  return "alto";
}

const LEVELS: Record<UsageLevel, { label: string; bars: number; style: string }> = {
  "sem-dados": { label: "Sem uso registrado", bars: 0, style: "bg-gray-50 text-gray-500 ring-gray-300/50" },
  baixo: { label: "Pouco usado", bars: 1, style: "bg-sky-50 text-sky-800 ring-sky-500/30" },
  medio: { label: "Usado", bars: 2, style: "bg-sky-100 text-sky-900 ring-sky-600/30" },
  alto: { label: "Muito usado", bars: 3, style: "bg-sky-200 text-sky-950 ring-sky-700/40" },
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Texto completo lido por leitores de tela e exibido na dica do mouse. */
export function usageDescription(u: UsageData): string {
  const total = u.usage_30d ?? 0;
  if (total <= 0) return "Sem uso registrado nos últimos 30 dias";
  return (
    `${plural(total, "uso", "usos")} nos últimos 30 dias: ` +
    `${plural(u.views_30d ?? 0, "abertura", "aberturas")}, ` +
    `${plural(u.downloads_30d ?? 0, "download", "downloads")} e ` +
    `${plural(u.assistant_30d ?? 0, "citação pelo Assistente", "citações pelo Assistente")}`
  );
}

/** Indicador de uso do item nos últimos 30 dias. O nível aparece em texto e em barras
 * (nunca só na cor), e o detalhamento fica no texto alternativo. */
export function UsageBadge({ item, detailed = false }: { item: UsageData; detailed?: boolean }) {
  const total = item.usage_30d ?? 0;
  const level = LEVELS[usageLevel(total)];
  const description = usageDescription(item);
  return (
    <span
      title={description}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${level.style}`}
    >
      <span aria-hidden="true" className="inline-flex items-end gap-px h-3">
        {[1, 2, 3].map((i) => (
          <span
            key={i}
            className={`w-0.5 rounded-sm ${i <= level.bars ? "bg-current" : "bg-current opacity-25"}`}
            style={{ height: `${i * 4}px` }}
          />
        ))}
      </span>
      <span aria-hidden="true">
        {level.label}
        {total > 0 ? ` · ${total}` : ""}
      </span>
      <span className="sr-only">{`${level.label}. ${description}`}</span>
      {detailed && total > 0 && (
        <span aria-hidden="true" className="font-normal opacity-80">
          ({item.views_30d ?? 0} aberturas · {item.downloads_30d ?? 0} downloads · {item.assistant_30d ?? 0} Assistente)
        </span>
      )}
    </span>
  );
}
