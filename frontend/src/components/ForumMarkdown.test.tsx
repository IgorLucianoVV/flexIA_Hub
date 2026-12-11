import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ForumMarkdown } from "./ForumMarkdown";
import { MarkdownEditor } from "./MarkdownEditor";
import { useState } from "react";

describe("ForumMarkdown", () => {
  it("renderiza negrito, lista e código", () => {
    const { container } = render(<ForumMarkdown content={"**oi**\n\n- a\n- b\n\n`x`"} />);
    expect(screen.getByText("oi").tagName).toBe("STRONG");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(container.querySelector("code")?.textContent).toBe("x");
  });

  it("não interpreta HTML cru nem executa script", () => {
    const { container } = render(
      <ForumMarkdown content={'<script>alert(1)</script><img src=x onerror="alert(1)"><b onclick="x()">t</b>'} />
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("[onerror],[onclick]")).toBeNull();
  });

  it("descarta imagens em Markdown", () => {
    const { container } = render(<ForumMarkdown content="![x](https://exemplo.com/p.png)" />);
    expect(container.querySelector("img")).toBeNull();
  });

  it("links http(s) abrem em nova aba com rel seguro", () => {
    render(<ForumMarkdown content="[site](https://exemplo.com)" />);
    const a = screen.getByRole("link", { name: "site" });
    expect(a).toHaveAttribute("href", "https://exemplo.com");
    expect(a).toHaveAttribute("target", "_blank");
    const rel = a.getAttribute("rel") ?? "";
    for (const t of ["noopener", "noreferrer", "nofollow", "ugc"]) expect(rel).toContain(t);
  });

  it.each(["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html;base64,AAAA", "vbscript:x", " javascript:alert(1)"])(
    "bloqueia o protocolo perigoso %s",
    (url) => {
      const { container } = render(<ForumMarkdown content={`[clique](${url.trim().replace(/ /g, "%20")})`} />);
      const href = container.querySelector("a")?.getAttribute("href") ?? "";
      expect(href).not.toMatch(/^\s*(javascript|data|vbscript):/i);
    }
  );

  it("mantém quebras de linha de conteúdo antigo em texto puro", () => {
    const { container } = render(<ForumMarkdown content={"linha 1\nlinha 2"} />);
    const p = container.querySelector("p")!;
    expect(p.textContent).toBe("linha 1\nlinha 2");
    expect(p.className).toContain("whitespace-pre-line");
  });
});

describe("MarkdownEditor", () => {
  function Host() {
    const [v, setV] = useState("");
    return <MarkdownEditor label="Mensagem" value={v} onChange={setV} />;
  }

  it("alterna entre escrever e pré-visualizar", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.type(screen.getByLabelText("Mensagem"), "**forte**");
    await user.click(screen.getByRole("tab", { name: "Pré-visualizar" }));
    expect(screen.getByText("forte").tagName).toBe("STRONG");
    await user.click(screen.getByRole("tab", { name: "Escrever" }));
    expect(screen.getByLabelText("Mensagem")).toHaveValue("**forte**");
  });
});
