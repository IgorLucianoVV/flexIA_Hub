import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app } from "../src/app";
import { config } from "../src/config";
import { pool } from "../src/db";
import { publish } from "../src/lib/events";
import { InMemoryEmailProvider, setEmailProvider } from "../src/modules/email/provider";
import { MAX_ATTEMPTS, processOutbox } from "../src/modules/email/queue";
import { buildLink } from "../src/modules/email/templates";
import { authHeader, createUser, resetDb } from "./helpers";

const mail = new InMemoryEmailProvider();

beforeEach(async () => {
  await resetDb();
  mail.clear();
  setEmailProvider(mail);
});

afterAll(async () => {
  setEmailProvider(null);
  await pool.end();
});

async function forgot(email: string) {
  return request(app).post("/api/auth/forgot-password").send({ email });
}

describe("redefinição de senha com provedor de email", () => {
  it("não devolve o token na resposta e envia o link por email (base URL configurável)", async () => {
    const user = await createUser("dev", { email: "mail@test.local", password: "senhaAntiga1" });
    const res = await forgot(user.email);
    expect(res.status).toBe(200);
    expect(res.body.devModeToken).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toMatch(/token=/);

    expect(mail.sent).toHaveLength(0); // envio é assíncrono, pela fila
    expect(await processOutbox()).toMatchObject({ sent: 1 });
    expect(mail.sent).toHaveLength(1);
    const [msg] = mail.sent;
    expect(msg.to).toBe(user.email);
    expect(msg.subject).toMatch(/Redefinição de senha/);
    const link = msg.text.match(/https?:\/\/\S+/)![0];
    expect(link.startsWith(`${config.appBaseUrl}/redefinir-senha?token=`)).toBe(true);

    // O link do email realmente funciona.
    const token = new URL(link).searchParams.get("token")!;
    const reset = await request(app).post("/api/auth/reset-password").send({ token, password: "senhaNova123" });
    expect(reset.status).toBe(200);

    // Depois do envio o corpo (com o token) é apagado da fila.
    const { rows } = await pool.query(`SELECT status, text_body, html_body FROM email_outbox`);
    expect(rows[0]).toMatchObject({ status: "sent", text_body: null, html_body: null });
  });

  it("não enfileira nada para email inexistente e responde igual", async () => {
    const res = await forgot("naoexiste@test.local");
    expect(res.status).toBe(200);
    expect(res.body.message).toBeTruthy();
    expect((await processOutbox()).sent).toBe(0);
    expect(mail.sent).toHaveLength(0);
  });

  it("sem provedor, mantém o comportamento anterior (devModeToken fora de produção)", async () => {
    setEmailProvider(null);
    const user = await createUser("dev");
    const res = await forgot(user.email);
    expect(res.body.devModeToken).toBeTruthy();
  });
});

describe("fila com retry", () => {
  it("reagenda com backoff após falha e envia na tentativa seguinte", async () => {
    const user = await createUser("dev", { email: "retry@test.local" });
    mail.failNext = 1;
    await forgot(user.email);

    expect(await processOutbox()).toMatchObject({ sent: 0, retried: 1 });
    const { rows } = await pool.query(`SELECT status, attempts, last_error, next_attempt_at > now() AS later FROM email_outbox`);
    expect(rows[0]).toMatchObject({ status: "pending", attempts: 1, later: true });

    // Ainda dentro do backoff: não reenvia.
    expect(await processOutbox()).toMatchObject({ sent: 0, retried: 0 });

    await pool.query(`UPDATE email_outbox SET next_attempt_at = now()`);
    expect(await processOutbox()).toMatchObject({ sent: 1 });
    expect(mail.sent).toHaveLength(1);
  });

  it("marca como failed e apaga o corpo ao esgotar as tentativas", async () => {
    const user = await createUser("dev", { email: "falha@test.local" });
    mail.failNext = 99;
    await forgot(user.email);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await pool.query(`UPDATE email_outbox SET next_attempt_at = now()`);
      await processOutbox();
    }
    const { rows } = await pool.query(`SELECT status, attempts, text_body FROM email_outbox`);
    expect(rows[0]).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, text_body: null });
  });
});

describe("notificações por email e preferências", () => {
  const replyEvent = (authorId: string, actor: { id: string; name: string; role: string }, threadId: string) => ({
    type: "forum.reply.accepted",
    actor,
    entityType: "forum_reply",
    summary: "teste",
    metadata: { replyAuthorId: authorId, threadTitle: "Tópico", threadId },
  });

  it("envia email da notificação respeitando o link absoluto", async () => {
    const author = await createUser("dev", { email: "autor@test.local" });
    const other = await createUser("admin");
    await publish(replyEvent(author.id, { id: other.id, name: other.name, role: other.role }, "t1"));
    await processOutbox();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].to).toBe("autor@test.local");
    expect(mail.sent[0].text).toContain(`${config.appBaseUrl}/forum/t1`);
  });

  it("não envia email a quem desligou, mas a notificação in-app continua", async () => {
    const author = await createUser("dev", { email: "quieto@test.local" });
    const other = await createUser("admin");
    const put = await request(app).put("/api/notifications/preferences").set(authHeader(author)).send({ emailEnabled: false });
    expect(put.status).toBe(200);
    await publish(replyEvent(author.id, { id: other.id, name: other.name, role: other.role }, "t1"));
    await processOutbox();
    expect(mail.sent).toHaveLength(0);
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1`, [author.id]);
    expect(rows).toHaveLength(1);
  });

  it("silencia só os tipos escolhidos e valida a entrada", async () => {
    const author = await createUser("dev", { email: "tipo@test.local" });
    const other = await createUser("admin");
    const bad = await request(app).put("/api/notifications/preferences").set(authHeader(author)).send({ mutedTypes: ["inventado"] });
    expect(bad.status).toBe(400);
    const ok = await request(app).put("/api/notifications/preferences").set(authHeader(author)).send({ mutedTypes: ["forum.reply.accepted"] });
    expect(ok.body).toMatchObject({ emailEnabled: true, mutedTypes: ["forum.reply.accepted"] });
    const get = await request(app).get("/api/notifications/preferences").set(authHeader(author));
    expect(get.body.mutedTypes).toEqual(["forum.reply.accepted"]);
    await publish(replyEvent(author.id, { id: other.id, name: other.name, role: other.role }, "t1"));
    await processOutbox();
    expect(mail.sent).toHaveLength(0);
  });

  it("exige autenticação nas preferências", async () => {
    expect((await request(app).get("/api/notifications/preferences")).status).toBe(401);
  });

  it("o desligamento geral não bloqueia o email de redefinição de senha", async () => {
    const user = await createUser("dev", { email: "transacional@test.local" });
    await request(app).put("/api/notifications/preferences").set(authHeader(user)).send({ emailEnabled: false });
    await forgot(user.email);
    await processOutbox();
    expect(mail.sent).toHaveLength(1);
  });
});

describe("buildLink", () => {
  it("respeita prefixo de caminho na base URL", () => {
    expect(buildLink("https://hub.exemplo.com/app", "/redefinir-senha", { token: "abc" })).toBe(
      "https://hub.exemplo.com/app/redefinir-senha?token=abc"
    );
    expect(buildLink("https://hub.exemplo.com", "/forum/1")).toBe("https://hub.exemplo.com/forum/1");
  });
});
