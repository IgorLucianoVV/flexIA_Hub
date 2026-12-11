import type { ProjectForecast } from "../../types";
import { formatDay } from "../../lib/format";
import { slipLabel } from "../../lib/schedule";
import { IconAlert } from "../icons";

/** Resumo da previsão de término do projeto: data prevista, comparação com o prazo e etapas bloqueadas. */
export function ForecastSummary({ forecast }: { forecast: ProjectForecast | null | undefined }) {
  if (!forecast) return null;
  if (!forecast.forecastEnd) {
    return <p className="text-xs text-gray-500">Previsão de término indisponível: o projeto ainda não tem etapas.</p>;
  }
  const late = (forecast.slipDays ?? 0) > 0;
  const comparison = slipLabel(forecast.slipDays);
  return (
    <div className="text-xs space-y-1" aria-label="Previsão de término">
      <p className="text-gray-700">
        <span className="font-semibold">Previsão de término: {formatDay(forecast.forecastEnd)}</span>
        {comparison && (
          <span className={late ? "text-rose-700 font-medium" : "text-gray-500"}>
            {" · "}
            {late && <IconAlert className="inline h-3.5 w-3.5 -mt-0.5 mr-1" />}
            {comparison}
            {forecast.targetDate ? ` (${formatDay(forecast.targetDate)})` : ""}
          </span>
        )}
        {!forecast.targetDate && <span className="text-gray-500"> · projeto sem prazo definido</span>}
      </p>
      {forecast.blocked.length > 0 && (
        <p className="text-amber-800">
          {forecast.blocked.length} {forecast.blocked.length === 1 ? "etapa bloqueada" : "etapas bloqueadas"} esperando outras etapas
        </p>
      )}
      {forecast.criticalPath.length > 1 && (
        <p className="text-gray-500">Caminho crítico: {forecast.criticalPath.map((c) => c.name).join(" → ")}</p>
      )}
    </div>
  );
}
