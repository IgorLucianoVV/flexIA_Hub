/**
 * Parser incremental de Server-Sent Events. Recebe pedaços de texto em qualquer corte
 * (um evento pode chegar partido entre dois chunks de rede) e devolve só os eventos
 * completos. Suporta apenas o que o ai-service emite: `event:` e `data:` (uma linha JSON).
 */
export interface SseEvent {
  event: string;
  data: unknown;
}

export function createSseParser(): (chunk: string) => SseEvent[] {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n/g, "\n");
    const events: SseEvent[] = [];
    let boundary: number;
    while ((boundary = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      let event = "message";
      const dataLines: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).replace(/^ /, ""));
      }
      if (dataLines.length === 0) continue; // comentário/keep-alive
      try {
        events.push({ event, data: JSON.parse(dataLines.join("\n")) });
      } catch {
        // bloco malformado: ignora em vez de derrubar a conversa inteira
      }
    }
    return events;
  };
}

export function formatSse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}
