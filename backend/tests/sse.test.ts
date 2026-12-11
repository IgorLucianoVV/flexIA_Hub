import { describe, it, expect } from "vitest";
import { createSseParser, formatSse } from "../src/lib/sse";

describe("Parser de SSE", () => {
  it("devolve eventos completos e junta os que chegam partidos entre chunks", () => {
    const parse = createSseParser();
    expect(parse('event: token\ndata: {"text":"Olá')).toEqual([]);
    expect(parse(' mundo"}\n\nevent: done\ndata: {"ok":true}\n\n')).toEqual([
      { event: "token", data: { text: "Olá mundo" } },
      { event: "done", data: { ok: true } },
    ]);
  });

  it("aceita CRLF, ignora comentários e blocos malformados", () => {
    const parse = createSseParser();
    const out = parse(': keep-alive\n\nevent: token\r\ndata: {"text":"a"}\r\n\r\nevent: token\ndata: {quebrado\n\n');
    expect(out).toEqual([{ event: "token", data: { text: "a" } }]);
  });

  it("formatSse faz o caminho inverso", () => {
    const parse = createSseParser();
    expect(parse(formatSse("meta", { a: "ç" }))).toEqual([{ event: "meta", data: { a: "ç" } }]);
  });
});
