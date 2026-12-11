import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { aiClient } from "../src/modules/assistant/aiClient";
import { resetDb, createUser, authHeader, createKnowledgeItem } from "./helpers";

const SAMPLE_TXT = Buffer.from("conteudo ficticio");

async function counts(itemId: string) {
  const { rows } = await pool.query(`SELECT kind, SUM(count)::int AS n FROM knowledge_usage_daily WHERE item_id = $1 GROUP BY kind`, [itemId]);
  return Object.fromEntries(rows.map((r) => [r.kind, r.n]));
}

describe("Catálogo: uso e popularidade", () => {
  beforeEach(resetDb);
  afterEach(() => vi.restoreAllMocks());

  it("conta visualizações do detalhe e expõe o uso nos 30 dias", async () => {
    const dev = await createUser("dev");
    const item = await createKnowledgeItem({ name: "Bot A" });
    for (let i = 0; i < 3; i++) {
      await request(app).get(`/api/knowledge/${item.id}`).set(authHeader(dev)).expect(200);
    }
    await vi.waitFor(async () => expect(await counts(item.id)).toEqual({ view: 3 }));

    const detail = await request(app).get(`/api/knowledge/${item.id}`).set(authHeader(dev));
    expect(detail.body.item).toMatchObject({ views_30d: 3, usage_30d: 3, downloads_30d: 0, assistant_30d: 0 });
  });

  it("ordena a listagem por uso com sort=usage e não conta a listagem como uso", async () => {
    const dev = await createUser("dev");
    const a = await createKnowledgeItem({ name: "A pouco usado" });
    const b = await createKnowledgeItem({ name: "B muito usado" });
    await request(app).get(`/api/knowledge/${a.id}`).set(authHeader(dev));
    await request(app).get(`/api/knowledge/${b.id}`).set(authHeader(dev));
    await request(app).get(`/api/knowledge/${b.id}`).set(authHeader(dev));
    await vi.waitFor(async () => expect((await counts(b.id)).view).toBe(2));

    const list = await request(app).get("/api/knowledge?sort=usage").set(authHeader(dev)).expect(200);
    expect(list.body.items.map((i: any) => i.name)).toEqual(["B muito usado", "A pouco usado"]);
    expect(list.body.items[0].usage_30d).toBe(2);
    expect(await counts(a.id)).toEqual({ view: 1 });
  });

  it("ignora uso fora da janela de 30 dias", async () => {
    const dev = await createUser("dev");
    const item = await createKnowledgeItem();
    await pool.query(`INSERT INTO knowledge_usage_daily (item_id, day, kind, count) VALUES ($1, CURRENT_DATE - 45, 'view', 99)`, [item.id]);
    const detail = await request(app).get(`/api/knowledge/${item.id}`).set(authHeader(dev));
    expect(detail.body.item.views_30d).toBe(0);
  });

  it("conta download de arquivo anexo", async () => {
    const dev = await createUser("dev");
    const item = await createKnowledgeItem();
    const up = await request(app)
      .post(`/api/knowledge/${item.id}/attachments/file`)
      .set(authHeader(dev))
      .set("Content-Type", "application/octet-stream")
      .set("X-File-Name", encodeURIComponent("notas.txt"))
      .send(SAMPLE_TXT);
    expect(up.status).toBe(201);
    await request(app).get(`/api/knowledge/${item.id}/attachments/${up.body.id}/file`).set(authHeader(dev)).expect(200);
    await vi.waitFor(async () => expect((await counts(item.id)).download).toBe(1));
  });

  it("conta itens do catálogo citados pelo Assistente, sem guardar quem perguntou", async () => {
    const dev = await createUser("dev");
    const item = await createKnowledgeItem();
    vi.spyOn(aiClient, "post").mockResolvedValue({
      data: {
        answer: "ok",
        sources_used: [],
        ai_configured: false,
        citations: [
          { type: "catalogo", id: item.id, label: "Item", path: `/catalogo/${item.id}` },
          { type: "catalogo", id: "inexistente", label: "X", path: "/" },
          { type: "cliente", id: item.id, label: "não é catálogo", path: "/" },
        ],
      },
    } as any);
    await request(app).post("/api/assistant/ask").set(authHeader(dev)).send({ question: "Como funciona?" }).expect(200);
    await vi.waitFor(async () => expect(await counts(item.id)).toEqual({ assistant: 1 }));

    const cols = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'knowledge_usage_daily'`);
    expect(cols.rows.map((c) => c.column_name).sort()).toEqual(["count", "day", "item_id", "kind"]);
  });
});
