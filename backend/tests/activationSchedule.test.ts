import { describe, expect, it } from "vitest";
import {
  computeForecast,
  DependencyCycleError,
  topologicalOrder,
  wouldCreateCycle,
  type ScheduleArtifact,
  type ScheduleEdge,
} from "../src/modules/activation/schedule";

const art = (id: string, durationDays: number | null, extra: Partial<ScheduleArtifact> = {}): ScheduleArtifact => ({
  id,
  name: `Etapa ${id}`,
  status: "pendente",
  durationDays,
  dueDate: null,
  completedAt: null,
  ...extra,
});
const dep = (artifactId: string, dependsOnId: string): ScheduleEdge => ({ artifactId, dependsOnId });
const TODAY = "2026-03-01";

describe("previsão de término da ativação", () => {
  it("cadeia: somam-se as durações e o caminho crítico é a cadeia inteira", () => {
    const f = computeForecast({
      artifacts: [art("a", 3), art("b", 4), art("c", 2)],
      edges: [dep("b", "a"), dep("c", "b")],
      today: TODAY,
    });
    expect(f.forecastEnd).toBe("2026-03-10"); // 3 + 4 + 2 dias
    expect(f.criticalPath.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(f.items.find((i) => i.id === "c")).toMatchObject({ forecastStart: "2026-03-08", blocked: true });
    expect(f.items.find((i) => i.id === "a")!.blocked).toBe(false);
  });

  it("paralelo: vale o ramo mais longo, e o outro ramo fica fora do caminho crítico", () => {
    const f = computeForecast({
      artifacts: [art("a", 2), art("curto", 1), art("longo", 6), art("fim", 1)],
      edges: [dep("curto", "a"), dep("longo", "a"), dep("fim", "curto"), dep("fim", "longo")],
      today: TODAY,
    });
    expect(f.forecastEnd).toBe("2026-03-10"); // 2 + 6 + 1
    expect(f.criticalPath.map((p) => p.id)).toEqual(["a", "longo", "fim"]);
    expect(f.items.find((i) => i.id === "curto")!.critical).toBe(false);
    expect(f.items.find((i) => i.id === "fim")!.blockedBy.map((b) => b.id).sort()).toEqual(["curto", "longo"]);
  });

  it("atraso: etapa vencida e ainda aberta empurra tudo que depende dela e estoura o prazo do projeto", () => {
    const f = computeForecast({
      artifacts: [
        art("a", 5, { dueDate: "2026-02-20", status: "em_andamento" }), // venceu há 9 dias e segue aberta
        art("b", 3, { dueDate: "2026-02-25" }),
      ],
      edges: [dep("b", "a")],
      today: TODAY,
      targetDate: "2026-02-28",
    });
    expect(f.items.find((i) => i.id === "a")).toMatchObject({ forecastStart: TODAY, forecastEnd: "2026-03-06", slipDays: 14 });
    expect(f.items.find((i) => i.id === "b")).toMatchObject({ forecastEnd: "2026-03-09", slipDays: 12 });
    expect(f.forecastEnd).toBe("2026-03-09");
    expect(f.slipDays).toBe(9);
  });

  it("andamento: etapa concluída libera as dependentes e não conta como bloqueio", () => {
    const f = computeForecast({
      artifacts: [art("a", 10, { status: "concluido", completedAt: "2026-02-15" }), art("b", 2)],
      edges: [dep("b", "a")],
      today: TODAY,
    });
    const b = f.items.find((i) => i.id === "b")!;
    expect(b).toMatchObject({ blocked: false, forecastStart: TODAY, forecastEnd: "2026-03-03" });
    expect(f.items.find((i) => i.id === "a")).toMatchObject({ forecastEnd: "2026-02-15", forecastStart: null });
    expect(f.criticalPath.map((p) => p.id)).toEqual(["b"]);
  });

  it("sem dependências todas as etapas começam hoje e sem duração valem 1 dia", () => {
    const f = computeForecast({ artifacts: [art("a", 4), art("b", null)], edges: [], today: TODAY });
    expect(f.forecastEnd).toBe("2026-03-05");
    expect(f.items.find((i) => i.id === "b")!.forecastEnd).toBe("2026-03-02");
  });

  it("projeto sem artefatos não tem previsão; projeto futuro não começa antes do início", () => {
    expect(computeForecast({ artifacts: [], edges: [], today: TODAY }).forecastEnd).toBeNull();
    const f = computeForecast({ artifacts: [art("a", 2)], edges: [], today: TODAY, projectStart: "2026-04-01" });
    expect(f.forecastEnd).toBe("2026-04-03");
  });

  it("ciclo: previsão recusa grafo cíclico e a validação detecta o fechamento do laço", () => {
    expect(() =>
      computeForecast({ artifacts: [art("a", 1), art("b", 1)], edges: [dep("a", "b"), dep("b", "a")], today: TODAY })
    ).toThrow(DependencyCycleError);

    const edges = [dep("b", "a"), dep("c", "b")];
    expect(wouldCreateCycle(edges, "a", "c")).toBe(true); // a -> c fecha a -> c -> b -> a
    expect(wouldCreateCycle(edges, "a", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "c", "a")).toBe(false); // redundante, mas não circular
    expect(topologicalOrder(["c", "b", "a"], edges)).toEqual(["a", "b", "c"]);
  });
});
