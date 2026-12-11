import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { UsageBadge, usageDescription, usageLevel } from "./UsageBadge";

const base = { usage_30d: 0, views_30d: 0, downloads_30d: 0, assistant_30d: 0 };

describe("UsageBadge", () => {
  it("classifica o uso em faixas", () => {
    expect(usageLevel(undefined)).toBe("sem-dados");
    expect(usageLevel(0)).toBe("sem-dados");
    expect(usageLevel(1)).toBe("baixo");
    expect(usageLevel(5)).toBe("medio");
    expect(usageLevel(19)).toBe("medio");
    expect(usageLevel(20)).toBe("alto");
  });

  it("mostra o estado sem dados com texto alternativo", () => {
    render(<UsageBadge item={base} />);
    expect(screen.getByText(/Sem uso registrado\. Sem uso registrado nos últimos 30 dias/)).toBeInTheDocument();
  });

  it("trata campos ausentes (API antiga) como sem dados", () => {
    render(<UsageBadge item={{}} />);
    expect(screen.getByText(/Sem uso registrado nos últimos 30 dias/)).toBeInTheDocument();
  });

  it("descreve o detalhamento em texto e usa o singular", () => {
    expect(usageDescription({ usage_30d: 1, views_30d: 1, downloads_30d: 0, assistant_30d: 0 })).toBe(
      "1 uso nos últimos 30 dias: 1 abertura, 0 downloads e 0 citações pelo Assistente"
    );
    render(<UsageBadge item={{ usage_30d: 25, views_30d: 20, downloads_30d: 3, assistant_30d: 2 }} detailed />);
    expect(screen.getByText(/Muito usado\. 25 usos nos últimos 30 dias: 20 aberturas, 3 downloads e 2 citações/)).toBeInTheDocument();
    expect(screen.getByText(/20 aberturas · 3 downloads · 2 Assistente/)).toBeInTheDocument();
  });
});
