import type { ArtifactDependency } from "../types";

/** Texto do atraso da previsão em relação ao prazo (negativo = folga). Nunca depende só de cor. */
export function slipLabel(slipDays: number | null | undefined): string | null {
  if (slipDays === null || slipDays === undefined) return null;
  const days = Math.abs(slipDays);
  const unit = days === 1 ? "dia" : "dias";
  if (slipDays > 0) return `${days} ${unit} depois do prazo`;
  if (slipDays < 0) return `${days} ${unit} antes do prazo`;
  return "no prazo";
}

/**
 * Escolher `dependsOnId` como dependência de `artifactId` fecha um ciclo? Sim se `dependsOnId` já
 * depende (direta ou indiretamente) de `artifactId`, ou se são o mesmo. Espelha a regra do servidor
 * para avisar antes de enviar; o servidor continua sendo quem decide.
 */
export function wouldCreateCycle(edges: ArtifactDependency[], artifactId: string, dependsOnId: string): boolean {
  if (artifactId === dependsOnId) return true;
  const deps = new Map<string, string[]>();
  for (const e of edges) deps.set(e.artifactId, [...(deps.get(e.artifactId) ?? []), e.dependsOnId]);
  const seen = new Set<string>();
  const stack = [dependsOnId];
  while (stack.length) {
    const current = stack.pop()!;
    if (current === artifactId) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    stack.push(...(deps.get(current) ?? []));
  }
  return false;
}
