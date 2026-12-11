import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ForecastSummary } from "./ForecastSummary";
import { DependencyModal } from "./DependencyModal";
import { api } from "../../api";
import { slipLabel, wouldCreateCycle } from "../../lib/schedule";
import type { ActivationProject, ProjectForecast } from "../../types";

const art = (id: string, name: string, status = "pendente") => ({ id, name, status });
const project = {
  id: "p1",
  name: "Projeto Fictício",
  phases: [{ id: "f1", name: "Fase 1", order: 0, status: "pendente", progressPct: 0, artifacts: [art("a", "Contrato"), art("b", "Configuração"), art("c", "Treinamento")] }],
} as unknown as ActivationProject;

const forecast = (over: Partial<ProjectForecast> = {}): ProjectForecast => ({
  projectId: "p1",
  forecastEnd: "2026-12-30",
  targetDate: "2026-12-20",
  slipDays: 10,
  criticalPath: [{ id: "a", name: "Contrato" }, { id: "b", name: "Configuração" }],
  items: [],
  blocked: [],
  ...over,
});

describe("schedule helpers", () => {
  it("descreve atraso, folga e prazo em texto", () => {
    expect(slipLabel(1)).toBe("1 dia depois do prazo");
    expect(slipLabel(-3)).toBe("3 dias antes do prazo");
    expect(slipLabel(0)).toBe("no prazo");
    expect(slipLabel(null)).toBeNull();
  });

  it("detecta ciclo direto, indireto e a própria etapa", () => {
    const edges = [{ artifactId: "b", dependsOnId: "a" }, { artifactId: "c", dependsOnId: "b" }];
    expect(wouldCreateCycle(edges, "a", "c")).toBe(true);
    expect(wouldCreateCycle(edges, "a", "a")).toBe(true);
    expect(wouldCreateCycle(edges, "c", "a")).toBe(false);
  });
});

describe("ForecastSummary", () => {
  it("mostra a previsão, o atraso sobre o prazo e as etapas bloqueadas", () => {
    render(<ForecastSummary forecast={forecast({ blocked: [{ id: "b" } as any] })} />);
    expect(screen.getByText(/Previsão de término: 30\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/10 dias depois do prazo/)).toBeInTheDocument();
    expect(screen.getByText("1 etapa bloqueada esperando outras etapas")).toBeInTheDocument();
    expect(screen.getByText(/Caminho crítico: Contrato → Configuração/)).toBeInTheDocument();
  });

  it("avisa quando não há previsão e não renderiza nada enquanto não carrega", () => {
    const { container, rerender } = render(<ForecastSummary forecast={undefined} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<ForecastSummary forecast={forecast({ forecastEnd: null })} />);
    expect(screen.getByText(/ainda não tem etapas/)).toBeInTheDocument();
  });
});

describe("DependencyModal", () => {
  const edges = [{ artifactId: "b", dependsOnId: "a" }];
  beforeEach(() => vi.restoreAllMocks());

  it("avisa com clareza ao escolher uma dependência que fecha um ciclo, sem chamar a API", async () => {
    const save = vi.spyOn(api, "setArtifactDependencies").mockResolvedValue({ artifactId: "a", dependsOn: [] });
    render(<DependencyModal project={project} artifactId="a" edges={edges} onClose={() => {}} onSaved={() => {}} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Configuração/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(/criaria um ciclo/);
    expect(screen.getByRole("checkbox", { name: /Configuração/ })).not.toBeChecked();
    expect(save).not.toHaveBeenCalled();
  });

  it("salva as dependências marcadas e fecha", async () => {
    const save = vi.spyOn(api, "setArtifactDependencies").mockResolvedValue({ artifactId: "c", dependsOn: ["a"] });
    const onSaved = vi.fn();
    render(<DependencyModal project={project} artifactId="c" edges={[]} onClose={() => {}} onSaved={onSaved} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Contrato/ }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar dependências" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(save).toHaveBeenCalledWith("c", ["a"]);
  });

  it("mostra o erro do servidor (ex.: ciclo detectado por outra edição)", async () => {
    vi.spyOn(api, "setArtifactDependencies").mockRejectedValue(new Error("Dependência circular: o artefato escolhido já depende deste"));
    render(<DependencyModal project={project} artifactId="c" edges={[]} onClose={() => {}} onSaved={() => {}} />);
    await userEvent.click(screen.getByRole("checkbox", { name: /Contrato/ }));
    await userEvent.click(screen.getByRole("button", { name: "Salvar dependências" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Dependência circular/);
  });
});
