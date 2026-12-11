/**
 * Regra de previsão de término da ativação (ver docs/ARQUITETURA.md, "Dependências e previsão").
 * Funções puras, sem banco: recebem artefatos e dependências e devolvem datas — por isso são
 * testadas isoladamente com cenários (cadeia, paralelo, atraso, ciclo).
 */

export interface ScheduleArtifact {
  id: string;
  name: string;
  status: string; // pendente | em_andamento | concluido | bloqueado
  durationDays: number | null;
  dueDate: string | null; // YYYY-MM-DD
  completedAt: string | null; // YYYY-MM-DD
}

/** `artifactId` só começa depois de `dependsOnId` concluir. */
export interface ScheduleEdge {
  artifactId: string;
  dependsOnId: string;
}

export interface ScheduleItem {
  id: string;
  name: string;
  status: string;
  blocked: boolean;
  /** Dependências ainda não concluídas (só preenchido em artefatos em aberto). */
  blockedBy: { id: string; name: string }[];
  forecastStart: string | null;
  forecastEnd: string;
  dueDate: string | null;
  /** Dias de atraso da previsão em relação ao prazo do artefato (negativo = folga). */
  slipDays: number | null;
  critical: boolean;
}

export interface Forecast {
  forecastEnd: string | null;
  targetDate: string | null;
  /** Dias de atraso da previsão em relação ao prazo do projeto (negativo = folga). */
  slipDays: number | null;
  criticalPath: { id: string; name: string }[];
  items: ScheduleItem[];
}

export class DependencyCycleError extends Error {
  constructor(public readonly path: string[]) {
    super("As dependências formam um ciclo");
    this.name = "DependencyCycleError";
  }
}

const DAY_MS = 86_400_000;
const toDay = (iso: string) => Math.round(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY_MS);
const fromDay = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** Duração usada quando o artefato não tem `duration_days`. */
export const DEFAULT_DURATION_DAYS = 1;

/**
 * Adicionar a aresta `artifactId -> dependsOnId` cria um ciclo? Sim se `dependsOnId` já alcança
 * `artifactId` seguindo as dependências existentes (ou se são o mesmo artefato).
 */
export function wouldCreateCycle(edges: ScheduleEdge[], artifactId: string, dependsOnId: string): boolean {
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

/** Ordem topológica (dependências antes de quem depende). Lança `DependencyCycleError` se houver ciclo. */
export function topologicalOrder(ids: string[], edges: ScheduleEdge[]): string[] {
  const known = new Set(ids);
  const pending = new Map<string, number>(ids.map((i) => [i, 0]));
  const dependents = new Map<string, string[]>();
  for (const e of edges) {
    if (!known.has(e.artifactId) || !known.has(e.dependsOnId)) continue;
    pending.set(e.artifactId, pending.get(e.artifactId)! + 1);
    dependents.set(e.dependsOnId, [...(dependents.get(e.dependsOnId) ?? []), e.artifactId]);
  }
  const queue = ids.filter((i) => pending.get(i) === 0);
  const order: string[] = [];
  while (queue.length) {
    const current = queue.shift()!;
    order.push(current);
    for (const next of dependents.get(current) ?? []) {
      pending.set(next, pending.get(next)! - 1);
      if (pending.get(next) === 0) queue.push(next);
    }
  }
  if (order.length !== ids.length) {
    throw new DependencyCycleError(ids.filter((i) => !order.includes(i)));
  }
  return order;
}

/**
 * Calcula a previsão de término.
 *
 * - Concluído: termina na data de conclusão (ou em `today`, se não houver registro).
 * - Em aberto: começa no maior entre `today`, a data de início do projeto (se futura) e o término
 *   previsto de cada dependência; termina `duração` dias depois (duração 0 = marco, termina no início).
 *   Um artefato em aberto nunca começa antes de hoje — é assim que o atraso se propaga pela cadeia.
 * - Término do projeto = maior término entre todos os artefatos. Caminho crítico = a cadeia de
 *   dependências que determinou esse término (em empate, a de menor id, para ser determinístico).
 */
export function computeForecast(input: {
  artifacts: ScheduleArtifact[];
  edges: ScheduleEdge[];
  today: string;
  projectStart?: string | null;
  targetDate?: string | null;
}): Forecast {
  const { artifacts, edges } = input;
  const today = toDay(input.today);
  const byId = new Map(artifacts.map((a) => [a.id, a]));
  const validEdges = edges.filter((e) => byId.has(e.artifactId) && byId.has(e.dependsOnId));
  const order = topologicalOrder(artifacts.map((a) => a.id), validEdges);

  const depsOf = new Map<string, string[]>();
  for (const e of validEdges) depsOf.set(e.artifactId, [...(depsOf.get(e.artifactId) ?? []), e.dependsOnId]);

  const floor = Math.max(today, input.projectStart ? toDay(input.projectStart) : today);
  const start = new Map<string, number>();
  const end = new Map<string, number>();
  const driver = new Map<string, string | null>(); // dependência que definiu o início

  for (const id of order) {
    const a = byId.get(id)!;
    if (a.status === "concluido") {
      end.set(id, a.completedAt ? toDay(a.completedAt) : today);
      continue;
    }
    let begin = floor;
    let by: string | null = null;
    for (const dep of [...(depsOf.get(id) ?? [])].sort()) {
      const depEnd = end.get(dep)!;
      if (depEnd > begin) {
        begin = depEnd;
        by = dep;
      }
    }
    start.set(id, begin);
    end.set(id, begin + (a.durationDays ?? DEFAULT_DURATION_DAYS));
    driver.set(id, by);
  }

  // Caminho crítico: parte do artefato em aberto que termina por último e volta pelos "drivers".
  const open = artifacts.filter((a) => a.status !== "concluido");
  const finishers = [...open].sort((x, y) => end.get(y.id)! - end.get(x.id)! || x.id.localeCompare(y.id));
  const critical: string[] = [];
  for (let cursor: string | null | undefined = finishers[0]?.id; cursor; cursor = driver.get(cursor)) {
    critical.unshift(cursor);
  }
  const criticalSet = new Set(critical);

  const items: ScheduleItem[] = order.map((id) => {
    const a = byId.get(id)!;
    const isOpen = a.status !== "concluido";
    const blockedBy = isOpen
      ? (depsOf.get(id) ?? [])
          .filter((dep) => byId.get(dep)!.status !== "concluido")
          .map((dep) => ({ id: dep, name: byId.get(dep)!.name }))
      : [];
    const forecastEnd = fromDay(end.get(id)!);
    return {
      id,
      name: a.name,
      status: a.status,
      blocked: blockedBy.length > 0,
      blockedBy,
      forecastStart: isOpen ? fromDay(start.get(id)!) : null,
      forecastEnd,
      dueDate: a.dueDate,
      slipDays: isOpen && a.dueDate ? end.get(id)! - toDay(a.dueDate) : null,
      critical: criticalSet.has(id),
    };
  });

  const lastEnd = artifacts.length ? Math.max(...artifacts.map((a) => end.get(a.id)!)) : null;
  const targetDate = input.targetDate ? input.targetDate.slice(0, 10) : null;
  return {
    forecastEnd: lastEnd === null ? null : fromDay(lastEnd),
    targetDate,
    slipDays: lastEnd !== null && targetDate ? lastEnd - toDay(targetDate) : null,
    criticalPath: critical.map((id) => ({ id, name: byId.get(id)!.name })),
    items,
  };
}
