import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { authHeader, createCategory, createClient, createKnowledgeItem, createUser, resetDb, TestUser } from "./helpers";

// Soft delete (ADR-001): apagado some de listagens, detalhe, busca e painel; a lixeira (admin)
// lista e restaura; a auditoria registra as duas ações.
describe("Soft delete e lixeira", () => {
  let admin: TestUser;
  beforeEach(async () => {
    await resetDb();
    admin = await createUser("admin");
  });
  afterAll(async () => {
    await pool.end();
  });

  const auditActions = async (entityId: string) =>
    (await pool.query(`SELECT action FROM audit_log WHERE entity_id = $1 ORDER BY created_at`, [entityId])).rows.map(
      (r) => r.action
    );

  describe("clientes", () => {
    it("some das listagens, do detalhe, da busca e do painel e volta ao restaurar (com projeto e documento)", async () => {
      const client = await createClient({ name: "Zeta Telecom" });
      const project = (
        await pool.query(`INSERT INTO activation_projects (name, client_id) VALUES ('Ativação Zeta', $1) RETURNING id`, [client.id])
      ).rows[0];
      const doc = (
        await pool.query(`INSERT INTO client_documents (title, source, client_id) VALUES ('Contrato Zeta', 'manual', $1) RETURNING id`, [client.id])
      ).rows[0];

      const del = await request(app).delete(`/api/clients/${client.id}`).set(authHeader(admin));
      expect(del.status).toBe(204);

      expect((await request(app).get("/api/clients").set(authHeader(admin))).body.total).toBe(0);
      expect((await request(app).get(`/api/clients/${client.id}`).set(authHeader(admin))).status).toBe(404);
      expect((await request(app).get(`/api/clients/${client.id}/360`).set(authHeader(admin))).status).toBe(404);
      expect((await request(app).get(`/api/clients/${client.id}/clickup-tasks`).set(authHeader(admin))).status).toBe(404);
      const search = await request(app).get("/api/search?q=zeta").set(authHeader(admin));
      expect(search.body.results).toEqual([]);
      expect((await request(app).get("/api/activation/projects").set(authHeader(admin))).body.total).toBe(0);
      const dash = await request(app).get("/api/dashboard/summary").set(authHeader(admin));
      expect(dash.body.clients.total).toBe(0);
      expect(dash.body.activation.total).toBe(0);

      // Na lixeira aparece só a raiz (o cliente), não o projeto e o documento apagados junto.
      const trash = await request(app).get("/api/admin/trash").set(authHeader(admin));
      expect(trash.status).toBe(200);
      expect(trash.body.items).toHaveLength(1);
      expect(trash.body.items[0]).toMatchObject({ type: "cliente", id: client.id, title: "Zeta Telecom", deleted_by_name: admin.name });

      const restored = await request(app).post(`/api/admin/trash/cliente/${client.id}/restore`).set(authHeader(admin));
      expect(restored.status).toBe(200);

      expect((await request(app).get("/api/clients").set(authHeader(admin))).body.total).toBe(1);
      const search2 = await request(app).get("/api/search?q=zeta").set(authHeader(admin));
      expect(search2.body.results.map((r: any) => r.type).sort()).toEqual(["ativacao", "cliente", "documento"]);
      expect((await request(app).get("/api/activation/projects").set(authHeader(admin))).body.items[0].id).toBe(project.id);
      expect((await request(app).get("/api/admin/trash").set(authHeader(admin))).body.total).toBe(0);
      expect(doc.id).toBeTruthy();

      expect(await auditActions(client.id)).toEqual(["client.deleted", "client.restored"]);
    });

    it("documento apagado antes do cliente continua apagado depois de restaurar o cliente", async () => {
      const client = await createClient({ name: "Cliente Docs" });
      const doc = (
        await pool.query(`INSERT INTO client_documents (title, source, client_id) VALUES ('Doc antigo', 'manual', $1) RETURNING id`, [client.id])
      ).rows[0];

      expect((await request(app).delete(`/api/clients/${client.id}/documents/${doc.id}`).set(authHeader(admin))).status).toBe(204);
      expect((await request(app).get(`/api/clients/${client.id}/360`).set(authHeader(admin))).body.documents).toHaveLength(0);

      await request(app).delete(`/api/clients/${client.id}`).set(authHeader(admin));
      await request(app).post(`/api/admin/trash/cliente/${client.id}/restore`).set(authHeader(admin));
      expect((await request(app).get(`/api/clients/${client.id}/360`).set(authHeader(admin))).body.documents).toHaveLength(0);

      // O documento segue na lixeira como raiz própria e só restaura com o cliente vivo.
      const trash = await request(app).get("/api/admin/trash?type=documento").set(authHeader(admin));
      expect(trash.body.items.map((i: any) => i.id)).toEqual([doc.id]);
      expect((await request(app).post(`/api/admin/trash/documento/${doc.id}/restore`).set(authHeader(admin))).status).toBe(200);
      expect((await request(app).get(`/api/clients/${client.id}/360`).set(authHeader(admin))).body.documents).toHaveLength(1);
    });

    it("não restaura documento enquanto o cliente está apagado (409)", async () => {
      const client = await createClient();
      const doc = (
        await pool.query(`INSERT INTO client_documents (title, source, client_id) VALUES ('Doc', 'manual', $1) RETURNING id`, [client.id])
      ).rows[0];
      await request(app).delete(`/api/clients/${client.id}/documents/${doc.id}`).set(authHeader(admin));
      await request(app).delete(`/api/clients/${client.id}`).set(authHeader(admin));
      const res = await request(app).post(`/api/admin/trash/documento/${doc.id}/restore`).set(authHeader(admin));
      expect(res.status).toBe(409);
    });

    it("apagar cliente exige admin ou analista de ativação", async () => {
      const client = await createClient();
      const dev = await createUser("dev");
      expect((await request(app).delete(`/api/clients/${client.id}`).set(authHeader(dev))).status).toBe(403);
      expect((await request(app).delete(`/api/clients/${client.id}`)).status).toBe(401);
      expect((await request(app).get(`/api/clients/${client.id}`).set(authHeader(dev))).status).toBe(200);
    });

    it("apagar duas vezes devolve 404", async () => {
      const client = await createClient();
      expect((await request(app).delete(`/api/clients/${client.id}`).set(authHeader(admin))).status).toBe(204);
      expect((await request(app).delete(`/api/clients/${client.id}`).set(authHeader(admin))).status).toBe(404);
    });
  });

  describe("catálogo", () => {
    it("item apagado some de listagem, detalhe, governança, busca e das dependências; volta ao restaurar", async () => {
      const dep = await createKnowledgeItem({ name: "Integração Base" });
      const item = await createKnowledgeItem({ name: "Bot Omega", type: "chatbot" });
      await pool.query(`INSERT INTO knowledge_relations (from_id, to_id) VALUES ($1,$2)`, [item.id, dep.id]);

      expect((await request(app).delete(`/api/knowledge/${item.id}`).set(authHeader(admin))).status).toBe(204);

      const list = await request(app).get("/api/knowledge").set(authHeader(admin));
      expect(list.body.items.map((i: any) => i.name)).toEqual(["Integração Base"]);
      expect(list.body.items[0].dependents_count).toBe(0);
      expect((await request(app).get(`/api/knowledge/${item.id}`).set(authHeader(admin))).status).toBe(404);
      const detail = await request(app).get(`/api/knowledge/${dep.id}`).set(authHeader(admin));
      expect(detail.body.dependents).toEqual([]);
      expect((await request(app).get("/api/knowledge/governance").set(authHeader(admin))).body.total).toBe(1);
      expect((await request(app).get("/api/search?q=omega").set(authHeader(admin))).body.results).toEqual([]);
      expect((await request(app).get(`/api/knowledge/${item.id}/attachments`).set(authHeader(admin))).status).toBe(404);
      expect((await request(app).patch(`/api/knowledge/${item.id}`).set(authHeader(admin)).send({ name: "x" })).status).toBe(404);

      expect((await request(app).post(`/api/admin/trash/catalogo/${item.id}/restore`).set(authHeader(admin))).status).toBe(200);
      expect((await request(app).get("/api/knowledge").set(authHeader(admin))).body.total).toBe(2);
      expect((await request(app).get(`/api/knowledge/${dep.id}`).set(authHeader(admin))).body.dependents).toHaveLength(1);
      expect((await request(app).get("/api/search?q=omega").set(authHeader(admin))).body.results).toHaveLength(1);
      expect(await auditActions(item.id)).toEqual(["knowledge.item.deleted", "knowledge.item.restored"]);
    });

    it("só admin e dev apagam item do catálogo", async () => {
      const item = await createKnowledgeItem();
      const analyst = await createUser("analista_suporte");
      expect((await request(app).delete(`/api/knowledge/${item.id}`).set(authHeader(analyst))).status).toBe(403);
    });
  });

  describe("fórum", () => {
    it("tópico apagado leva as respostas; restaurar devolve só as que foram apagadas junto", async () => {
      const author = await createUser("dev");
      const cat = await createCategory();
      const thread = (
        await pool.query(
          `INSERT INTO forum_threads (title, body, category_id, author_id) VALUES ('Dúvida sobre Sigma', 'corpo', $1, $2) RETURNING id`,
          [cat.id, author.id]
        )
      ).rows[0];
      const keep = (await pool.query(`INSERT INTO forum_replies (body, thread_id, author_id) VALUES ('resposta boa', $1, $2) RETURNING id`, [thread.id, author.id])).rows[0];
      const gone = (await pool.query(`INSERT INTO forum_replies (body, thread_id, author_id) VALUES ('resposta removida', $1, $2) RETURNING id`, [thread.id, author.id])).rows[0];

      expect((await request(app).delete(`/api/forum/threads/${thread.id}/replies/${gone.id}`).set(authHeader(author))).status).toBe(204);
      const detail = await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(author));
      expect(detail.body.replies.map((r: any) => r.id)).toEqual([keep.id]);

      expect((await request(app).delete(`/api/forum/threads/${thread.id}`).set(authHeader(author))).status).toBe(204);
      expect((await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(author))).status).toBe(404);
      expect((await request(app).get("/api/forum/threads").set(authHeader(author))).body.total).toBe(0);
      expect((await request(app).get("/api/search?q=sigma").set(authHeader(author))).body.results).toEqual([]);
      expect((await request(app).post(`/api/forum/threads/${thread.id}/replies`).set(authHeader(author)).send({ body: "oi" })).status).toBe(404);
      expect((await request(app).get("/api/dashboard/summary").set(authHeader(author))).body.forum.threads).toBe(0);
      const categories = await request(app).get("/api/forum/categories").set(authHeader(author));
      expect(Number(categories.body[0].thread_count)).toBe(0);

      // Autor não vê a lixeira (admin only).
      expect((await request(app).get("/api/admin/trash").set(authHeader(author))).status).toBe(403);

      // Resposta apagada antes continua na lixeira como raiz própria; o tópico, também.
      const trash = await request(app).get("/api/admin/trash").set(authHeader(admin));
      expect(trash.body.items.map((i: any) => `${i.type}:${i.id}`).sort()).toEqual(
        [`topico:${thread.id}`, `resposta:${gone.id}`].sort()
      );
      // Não restaura a resposta com o tópico apagado.
      expect((await request(app).post(`/api/admin/trash/resposta/${gone.id}/restore`).set(authHeader(admin))).status).toBe(409);

      expect((await request(app).post(`/api/admin/trash/topico/${thread.id}/restore`).set(authHeader(admin))).status).toBe(200);
      const back = await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(author));
      expect(back.body.replies.map((r: any) => r.id)).toEqual([keep.id]);
      expect(Number(back.body.thread.reply_count)).toBe(1);

      expect((await request(app).post(`/api/admin/trash/resposta/${gone.id}/restore`).set(authHeader(admin))).status).toBe(200);
      const all = await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(author));
      expect(all.body.replies).toHaveLength(2);
      expect(await auditActions(thread.id)).toEqual([
        "forum.reply.deleted",
        "forum.thread.deleted",
        "forum.thread.restored",
        "forum.reply.restored",
      ]);
    });

    it("apagar a resposta marcada como solução limpa a solução do tópico", async () => {
      const author = await createUser("dev");
      const cat = await createCategory();
      const thread = (
        await pool.query(`INSERT INTO forum_threads (title, body, category_id, author_id) VALUES ('T', 'b', $1, $2) RETURNING id`, [cat.id, author.id])
      ).rows[0];
      const reply = (await pool.query(`INSERT INTO forum_replies (body, thread_id, author_id) VALUES ('r', $1, $2) RETURNING id`, [thread.id, author.id])).rows[0];
      await pool.query(`UPDATE forum_threads SET accepted_reply_id = $1 WHERE id = $2`, [reply.id, thread.id]);

      await request(app).delete(`/api/forum/threads/${thread.id}/replies/${reply.id}`).set(authHeader(author));
      const detail = await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(author));
      expect(detail.body.thread.accepted_reply_id).toBeNull();
    });

    it("outro usuário não apaga tópico alheio (403) e o tópico segue visível", async () => {
      const author = await createUser("dev");
      const other = await createUser("dev");
      const cat = await createCategory();
      const thread = (
        await pool.query(`INSERT INTO forum_threads (title, body, category_id, author_id) VALUES ('T', 'b', $1, $2) RETURNING id`, [cat.id, author.id])
      ).rows[0];
      expect((await request(app).delete(`/api/forum/threads/${thread.id}`).set(authHeader(other))).status).toBe(403);
      expect((await request(app).get(`/api/forum/threads/${thread.id}`).set(authHeader(other))).status).toBe(200);
    });
  });

  describe("ativação", () => {
    it("projeto apagado some de lista, busca, próximas entregas e painel; artefato dele vira 404; volta ao restaurar", async () => {
      const client = await createClient({ name: "Cliente Ativ" });
      const planner = await createUser("analista_ativacao");
      const project = (
        await pool.query(`INSERT INTO activation_projects (name, client_id) VALUES ('Projeto Teta', $1) RETURNING id`, [client.id])
      ).rows[0];
      const phase = (await pool.query(`INSERT INTO activation_phases (name, project_id) VALUES ('Fase 1', $1) RETURNING id`, [project.id])).rows[0];
      const artifact = (
        await pool.query(
          `INSERT INTO activation_artifacts (name, phase_id, due_date) VALUES ('Entrega', $1, CURRENT_DATE + 1) RETURNING id`,
          [phase.id]
        )
      ).rows[0];

      expect((await request(app).delete(`/api/activation/projects/${project.id}`).set(authHeader(planner))).status).toBe(204);

      expect((await request(app).get("/api/activation/projects").set(authHeader(planner))).body.total).toBe(0);
      expect((await request(app).get("/api/activation/upcoming").set(authHeader(planner))).body.items).toEqual([]);
      expect((await request(app).get("/api/search?q=teta").set(authHeader(planner))).body.results).toEqual([]);
      const dash = await request(app).get("/api/dashboard/summary").set(authHeader(planner));
      expect(dash.body.activation.total).toBe(0);
      expect(dash.body.activation.upcoming).toEqual([]);
      expect((await request(app).get(`/api/clients/${client.id}/360`).set(authHeader(planner))).body.activationProjects).toEqual([]);
      expect(
        (await request(app).patch(`/api/activation/artifacts/${artifact.id}`).set(authHeader(planner)).send({ status: "concluido" })).status
      ).toBe(404);
      expect((await request(app).post(`/api/activation/projects/${project.id}/phases`).set(authHeader(planner)).send({ name: "F2" })).status).toBe(404);

      expect((await request(app).post(`/api/admin/trash/ativacao/${project.id}/restore`).set(authHeader(admin))).status).toBe(200);
      expect((await request(app).get("/api/activation/projects").set(authHeader(planner))).body.total).toBe(1);
      expect((await request(app).get("/api/activation/upcoming").set(authHeader(planner))).body.items).toHaveLength(1);
      expect(await auditActions(project.id)).toEqual(["activation.project.deleted", "activation.project.restored"]);
    });
  });

  describe("lixeira", () => {
    it("só admin acessa", async () => {
      const dev = await createUser("dev");
      expect((await request(app).get("/api/admin/trash")).status).toBe(401);
      expect((await request(app).get("/api/admin/trash").set(authHeader(dev))).status).toBe(403);
      expect((await request(app).post("/api/admin/trash/cliente/x/restore").set(authHeader(dev))).status).toBe(403);
    });

    it("rejeita tipo inválido (400) e restaurar o que não está apagado (404)", async () => {
      const client = await createClient();
      expect((await request(app).get("/api/admin/trash?type=banana").set(authHeader(admin))).status).toBe(400);
      expect((await request(app).post(`/api/admin/trash/banana/${client.id}/restore`).set(authHeader(admin))).status).toBe(400);
      expect((await request(app).post(`/api/admin/trash/cliente/${client.id}/restore`).set(authHeader(admin))).status).toBe(404);
      expect((await request(app).post("/api/admin/trash/cliente/nao-existe/restore").set(authHeader(admin))).status).toBe(404);
    });

    it("lista de vários tipos, mais recente primeiro, com filtro por tipo e paginação", async () => {
      const a = await createClient({ name: "Primeiro" });
      const item = await createKnowledgeItem({ name: "Segundo" });
      await request(app).delete(`/api/clients/${a.id}`).set(authHeader(admin));
      await request(app).delete(`/api/knowledge/${item.id}`).set(authHeader(admin));

      const all = await request(app).get("/api/admin/trash").set(authHeader(admin));
      expect(all.body.total).toBe(2);
      expect(all.body.items.map((i: any) => i.type)).toEqual(["catalogo", "cliente"]);
      expect((await request(app).get("/api/admin/trash?type=cliente").set(authHeader(admin))).body.total).toBe(1);
      const page = await request(app).get("/api/admin/trash?limit=1&offset=1").set(authHeader(admin));
      expect(page.body.items).toHaveLength(1);
      expect(page.body.total).toBe(2);
    });
  });
});
