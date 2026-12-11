import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { pool } from "../src/db";
import { resetDb, createUser, authHeader, createClient } from "./helpers";

// Todos os dados são fictícios (domínio .invalid, telefones 555).
const valid = {
  name: "Maria Teste",
  jobTitle: "Gerente",
  email: "Maria.Teste@Exemplo.invalid",
  phone: "+55 11 5550-0001",
  role: "decisor",
};

describe("Contatos do cliente", () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await pool.end();
  });

  it("exige login", async () => {
    const client = await createClient();
    const res = await request(app).get(`/api/clients/${client.id}/contacts`);
    expect(res.status).toBe(401);
  });

  it("cria, lê, atualiza e remove um contato, com auditoria sem dados pessoais", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    const base = `/api/clients/${client.id}/contacts`;

    const created = await request(app).post(base).set(authHeader(admin)).send(valid);
    expect(created.status).toBe(201);
    expect(created.body.email).toBe("maria.teste@exemplo.invalid");
    expect(created.body.is_primary).toBe(false);

    const got = await request(app).get(`${base}/${created.body.id}`).set(authHeader(admin));
    expect(got.status).toBe(200);
    expect(got.body.name).toBe("Maria Teste");

    const patched = await request(app)
      .patch(`${base}/${created.body.id}`)
      .set(authHeader(admin))
      .send({ jobTitle: "Diretora", phone: null });
    expect(patched.status).toBe(200);
    expect(patched.body.job_title).toBe("Diretora");
    expect(patched.body.phone).toBeNull();
    expect(patched.body.email).toBe("maria.teste@exemplo.invalid");

    const del = await request(app).delete(`${base}/${created.body.id}`).set(authHeader(admin));
    expect(del.status).toBe(204);
    const gone = await request(app).get(`${base}/${created.body.id}`).set(authHeader(admin));
    expect(gone.status).toBe(404);

    const { rows } = await pool.query(`SELECT action, summary, metadata FROM audit_log WHERE action LIKE 'client.contact.%' ORDER BY created_at`);
    expect(rows.map((r) => r.action).sort()).toEqual(["client.contact.created", "client.contact.deleted", "client.contact.updated"]);
    for (const r of rows) {
      const dump = JSON.stringify(r);
      expect(dump).not.toContain("exemplo.invalid");
      expect(dump).not.toContain("5550-0001");
    }
  });

  it("permite só um contato principal por cliente", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    const base = `/api/clients/${client.id}/contacts`;
    const a = await request(app).post(base).set(authHeader(admin)).send({ ...valid, name: "Ana", isPrimary: true });
    const b = await request(app).post(base).set(authHeader(admin)).send({ ...valid, name: "Bia", isPrimary: true });
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    let list = await request(app).get(base).set(authHeader(admin));
    expect(list.body.items.filter((c: any) => c.is_primary).map((c: any) => c.name)).toEqual(["Bia"]);
    expect(list.body.items[0].name).toBe("Bia"); // principal vem primeiro

    const patch = await request(app).patch(`${base}/${a.body.id}`).set(authHeader(admin)).send({ isPrimary: true });
    expect(patch.status).toBe(200);
    list = await request(app).get(base).set(authHeader(admin));
    expect(list.body.items.filter((c: any) => c.is_primary).map((c: any) => c.name)).toEqual(["Ana"]);
  });

  it("valida a entrada (400)", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    const base = `/api/clients/${client.id}/contacts`;
    const post = (body: object) => request(app).post(base).set(authHeader(admin)).send(body);
    expect((await post({})).status).toBe(400);
    expect((await post({ ...valid, email: "nao-e-email" })).status).toBe(400);
    expect((await post({ ...valid, phone: "abc" })).status).toBe(400);
    expect((await post({ ...valid, role: "chefe" })).status).toBe(400);
    expect((await post({ name: "x".repeat(161) })).status).toBe(400);
    const patch = await request(app).patch(`${base}/qualquer`).set(authHeader(admin)).send({});
    expect(patch.status).toBe(400);
    const badFilter = await request(app).get(`${base}?role=chefe`).set(authHeader(admin));
    expect(badFilter.status).toBe(400);
  });

  it("aceita só nome (campos opcionais vazios)", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    const res = await request(app)
      .post(`/api/clients/${client.id}/contacts`)
      .set(authHeader(admin))
      .send({ name: "Só Nome", email: "", phone: "" });
    expect(res.status).toBe(201);
    expect(res.body.role).toBe("outro");
    expect(res.body.email).toBeNull();
  });

  it("pagina, busca e filtra por papel", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    const base = `/api/clients/${client.id}/contacts`;
    for (let i = 1; i <= 5; i++) {
      await request(app)
        .post(base)
        .set(authHeader(admin))
        .send({ name: `Contato ${i}`, role: i === 3 ? "financeiro" : "tecnico" });
    }
    const page = await request(app).get(`${base}?limit=2&offset=2`).set(authHeader(admin));
    expect(page.body).toMatchObject({ total: 5, limit: 2, offset: 2 });
    expect(page.body.items).toHaveLength(2);
    const role = await request(app).get(`${base}?role=financeiro`).set(authHeader(admin));
    expect(role.body.total).toBe(1);
    const q = await request(app).get(`${base}?q=contato 4`).set(authHeader(admin));
    expect(q.body.items.map((c: any) => c.name)).toEqual(["Contato 4"]);
  });

  it("respeita permissões: dev lê mas não escreve; sem acesso a outro cliente", async () => {
    const admin = await createUser("admin");
    const dev = await createUser("dev");
    const suporte = await createUser("analista_suporte");
    const client = await createClient();
    const other = await createClient({ name: "Outro" });
    const base = `/api/clients/${client.id}/contacts`;
    const created = await request(app).post(base).set(authHeader(suporte)).send(valid);
    expect(created.status).toBe(201);

    expect((await request(app).get(base).set(authHeader(dev))).status).toBe(200);
    expect((await request(app).post(base).set(authHeader(dev)).send(valid)).status).toBe(403);
    expect((await request(app).patch(`${base}/${created.body.id}`).set(authHeader(dev)).send({ name: "X" })).status).toBe(403);
    expect((await request(app).delete(`${base}/${created.body.id}`).set(authHeader(dev))).status).toBe(403);

    // contato de um cliente não é alcançável pela rota de outro
    const cross = await request(app).get(`/api/clients/${other.id}/contacts/${created.body.id}`).set(authHeader(admin));
    expect(cross.status).toBe(404);
    const missing = await request(app).get(`/api/clients/nao-existe/contacts`).set(authHeader(admin));
    expect(missing.status).toBe(404);
  });

  it("remove os contatos junto com o cliente (cascade)", async () => {
    const admin = await createUser("admin");
    const client = await createClient();
    await request(app).post(`/api/clients/${client.id}/contacts`).set(authHeader(admin)).send(valid);
    await pool.query(`DELETE FROM clients WHERE id = $1`, [client.id]);
    const { rows } = await pool.query(`SELECT 1 FROM client_contacts`);
    expect(rows).toHaveLength(0);
  });
});
