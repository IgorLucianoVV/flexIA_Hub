import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { fileExists } from "../src/lib/storage";
import { MAX_ATTACHMENTS_PER_ITEM } from "../src/modules/forum/engagement";
import { resetDb, createUser, authHeader } from "./helpers";

async function setup() {
  const author = await createUser("dev");
  const other = await createUser("analista_suporte");
  const admin = await createUser("admin");
  const cat = await pool.query(`INSERT INTO forum_categories (slug, name) VALUES ('geral','Geral') RETURNING id`);
  const thread = await request(app)
    .post("/api/forum/threads")
    .set(authHeader(author))
    .send({ title: "Dúvida fictícia", body: "Como funciona?", categoryId: cat.rows[0].id });
  const reply = await request(app)
    .post(`/api/forum/threads/${thread.body.id}/replies`)
    .set(authHeader(other))
    .send({ body: "Assim." });
  return { author, other, admin, threadId: thread.body.id as string, replyId: reply.body.id as string };
}

const upload = (user: Parameters<typeof authHeader>[0], url: string, name: string, data: Buffer | string = "conteúdo fictício") =>
  request(app)
    .post(url)
    .set(authHeader(user))
    .set("Content-Type", "application/octet-stream")
    .set("X-File-Name", encodeURIComponent(name))
    .send(Buffer.from(data));

describe("Fórum: reações", () => {
  beforeEach(resetDb);
  afterAll(() => pool.end());

  it("reage uma vez por tipo, é idempotente, remove e aparece nas contagens", async () => {
    const { author, other, threadId, replyId } = await setup();
    const url = `/api/forum/threads/${threadId}/reactions/util`;

    const first = await request(app).put(url).set(authHeader(other));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ reactions: { util: 1 }, myReactions: ["util"] });
    const again = await request(app).put(url).set(authHeader(other));
    expect(again.body.reactions).toEqual({ util: 1 });
    await request(app).put(`/api/forum/threads/${threadId}/reactions/curtir`).set(authHeader(author));
    await request(app).put(`/api/forum/threads/${threadId}/replies/${replyId}/reactions/curtir`).set(authHeader(author));

    const list = await request(app).get("/api/forum/threads").set(authHeader(other));
    expect(list.body.items[0].reactions).toEqual({ util: 1, curtir: 1 });
    const detail = await request(app).get(`/api/forum/threads/${threadId}`).set(authHeader(other));
    expect(detail.body.thread.my_reactions).toEqual(["util"]);
    expect(detail.body.replies[0].reactions).toEqual({ curtir: 1 });
    expect(detail.body.replies[0].my_reactions).toEqual([]);

    const removed = await request(app).delete(url).set(authHeader(other));
    expect(removed.body).toMatchObject({ reactions: { curtir: 1 }, myReactions: [] });
    const noop = await request(app).delete(url).set(authHeader(other));
    expect(noop.status).toBe(200);

    const audit = await pool.query(`SELECT action FROM audit_log WHERE action LIKE 'forum.reaction.%' ORDER BY created_at`);
    expect(audit.rows.map((r) => r.action)).toEqual([
      "forum.reaction.added", "forum.reaction.added", "forum.reaction.added", "forum.reaction.removed",
    ]);
  });

  it("recusa tipo inválido, item inexistente e usuário sem login", async () => {
    const { other, threadId } = await setup();
    expect((await request(app).put(`/api/forum/threads/${threadId}/reactions/xingar`).set(authHeader(other))).status).toBe(400);
    expect((await request(app).put(`/api/forum/threads/nao-existe/reactions/util`).set(authHeader(other))).status).toBe(404);
    expect((await request(app).put(`/api/forum/threads/${threadId}/replies/nao-existe/reactions/util`).set(authHeader(other))).status).toBe(404);
    expect((await request(app).put(`/api/forum/threads/${threadId}/reactions/util`)).status).toBe(401);
  });
});

describe("Fórum: anexos", () => {
  beforeEach(resetDb);

  it("autor anexa, qualquer logado baixa com cabeçalhos seguros, admin remove e o arquivo some do disco", async () => {
    const { author, other, admin, threadId } = await setup();
    const up = await upload(author, `/api/forum/threads/${threadId}/attachments`, "../../Relatório.txt");
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ file_name: "Relatório.txt", reply_id: null, uploaded_by_name: author.name });

    const key = (await pool.query(`SELECT storage_key FROM forum_attachments WHERE id = $1`, [up.body.id])).rows[0].storage_key;
    expect(await fileExists(key)).toBe(true);

    const file = await request(app).get(`/api/forum/threads/${threadId}/attachments/${up.body.id}/file?download`).set(authHeader(other));
    expect(file.status).toBe(200);
    expect(file.headers["content-disposition"]).toMatch(/^attachment; filename\*=UTF-8''Relat%C3%B3rio\.txt/);
    expect(file.headers["content-security-policy"]).toContain("sandbox");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");

    const detail = await request(app).get(`/api/forum/threads/${threadId}`).set(authHeader(other));
    expect(detail.body.thread.attachments).toHaveLength(1);
    expect(detail.body.thread.attachment_count).toBe(1);

    const del = await request(app).delete(`/api/forum/threads/${threadId}/attachments/${up.body.id}`).set(authHeader(admin));
    expect(del.status).toBe(204);
    expect(await fileExists(key)).toBe(false);
    const audit = await pool.query(`SELECT action FROM audit_log WHERE action LIKE 'forum.attachment.%' ORDER BY created_at`);
    expect(audit.rows.map((r) => r.action)).toEqual(["forum.attachment.added", "forum.attachment.removed"]);
  });

  it("só o autor do item (ou admin) anexa e remove", async () => {
    const { author, other, admin, threadId, replyId } = await setup();
    const threadUrl = `/api/forum/threads/${threadId}/attachments`;
    const replyUrl = `/api/forum/threads/${threadId}/replies/${replyId}/attachments`;

    expect((await upload(other, threadUrl, "a.txt")).status).toBe(403); // não é autor do tópico
    expect((await upload(author, replyUrl, "a.txt")).status).toBe(403); // não é autor da resposta
    const mine = await upload(other, replyUrl, "a.txt");
    expect(mine.status).toBe(201);
    expect(mine.body.reply_id).toBe(replyId);
    expect((await upload(admin, replyUrl, "b.txt")).status).toBe(201);

    const del = (u: typeof author) => request(app).delete(`/api/forum/threads/${threadId}/attachments/${mine.body.id}`).set(authHeader(u));
    expect((await del(author)).status).toBe(403);
    expect((await del(other)).status).toBe(204);
    expect((await del(other)).status).toBe(404);

    const detail = await request(app).get(`/api/forum/threads/${threadId}`).set(authHeader(author));
    expect(detail.body.replies[0].attachments).toHaveLength(1);
    expect(detail.body.thread.attachments).toHaveLength(0);
  });

  it("valida tipo, nome, arquivo vazio, tamanho e limite por item", async () => {
    const { author, threadId } = await setup();
    const url = `/api/forum/threads/${threadId}/attachments`;

    const exe = await upload(author, url, "virus.exe");
    expect(exe.status).toBe(400);
    expect(exe.body.error).toMatch(/Tipo de arquivo não aceito/);
    expect((await upload(author, url, "vazio.txt", "")).status).toBe(400);
    const noName = await request(app).post(url).set(authHeader(author)).set("Content-Type", "application/octet-stream").send(Buffer.from("x"));
    expect(noName.status).toBe(400);

    const tooBig = await upload(author, url, "grande.txt", Buffer.alloc(26 * 1024 * 1024, 1));
    expect(tooBig.status).toBe(413);

    for (let i = 0; i < MAX_ATTACHMENTS_PER_ITEM; i++) {
      expect((await upload(author, url, `f${i}.txt`)).status).toBe(201);
    }
    const over = await upload(author, url, "extra.txt");
    expect(over.status).toBe(409);
    const count = await pool.query(`SELECT COUNT(*)::int AS n FROM forum_attachments`);
    expect(count.rows[0].n).toBe(MAX_ATTACHMENTS_PER_ITEM);
  });

  it("apagar a resposta ou o tópico apaga os arquivos do disco", async () => {
    const { author, other, threadId, replyId } = await setup();
    const t = await upload(author, `/api/forum/threads/${threadId}/attachments`, "t.txt");
    const r = await upload(other, `/api/forum/threads/${threadId}/replies/${replyId}/attachments`, "r.txt");
    const keys = (await pool.query(`SELECT id, storage_key FROM forum_attachments`)).rows;
    const keyOf = (id: string) => keys.find((k) => k.id === id).storage_key;

    await request(app).delete(`/api/forum/threads/${threadId}/replies/${replyId}`).set(authHeader(other));
    expect(await fileExists(keyOf(r.body.id))).toBe(false);
    expect(await fileExists(keyOf(t.body.id))).toBe(true);

    await request(app).delete(`/api/forum/threads/${threadId}`).set(authHeader(author));
    expect(await fileExists(keyOf(t.body.id))).toBe(false);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM forum_attachments`)).rows[0].n).toBe(0);
  });
});
