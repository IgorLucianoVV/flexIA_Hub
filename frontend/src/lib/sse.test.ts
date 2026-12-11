import { describe, expect, it } from "vitest";
import { createSseParser } from "./sse";

describe("createSseParser", () => {
  it("devolve só eventos completos, mesmo cortados no meio", () => {
    const parse = createSseParser();
    expect(parse('event: token\ndata: {"text":"Ol')).toEqual([]);
    expect(parse('á"}\n\nevent: done\ndata: {"ok":true}\n\n')).toEqual([
      { event: "token", data: { text: "Olá" } },
      { event: "done", data: { ok: true } },
    ]);
  });

  it("aceita CRLF, ignora comentários e blocos malformados", () => {
    const parse = createSseParser();
    expect(parse(': keep-alive\n\nevent: token\r\ndata: {quebrado\r\n\r\nevent: token\r\ndata: {"text":"x"}\r\n\r\n')).toEqual([
      { event: "token", data: { text: "x" } },
    ]);
  });
});
