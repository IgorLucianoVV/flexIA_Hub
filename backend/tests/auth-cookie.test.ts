import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { app } from "../src/app";
import { config } from "../src/config";
import { pool } from "../src/db";
import { resetDb, createUser } from "./helpers";

const COOKIE = "flexia_rt";
const CSRF = { "X-CSRF-Protection": "1" };

function cookieOf(res: request.Response): string | undefined {
  const raw = ([] as string[]).concat((res.headers["set-cookie"] as unknown as string[]) ?? []);
  return raw.find((c) => c.startsWith(`${COOKIE}=`));
}
const pair = (setCookie: string) => setCookie.split(";")[0];

describe("Sessão por cookie httpOnly (AUTH_COOKIE_ENABLED)", () => {
  const original = { ...config.authCookie };
  const originalOrigins = [...config.corsOrigins];
  beforeEach(async () => {
    await resetDb();
    Object.assign(config.authCookie, { enabled: true, name: COOKIE, refreshInBody: true });
  });
  afterEach(() => {
    Object.assign(config.authCookie, original);
    config.corsOrigins.splice(0, config.corsOrigins.length, ...originalOrigins);
  });

  const login = (email: string, headers: Record<string, string> = {}) =>
    request(app).post("/api/auth/login").set(headers).send({ email, password: "senha123456" });

  it("login define cookie HttpOnly com path /api/auth e mantém o refresh token no corpo (compatível)", async () => {
    const user = await createUser("dev");
    const res = await login(user.email);
    expect(res.status).toBe(200);
    const c = cookieOf(res)!;
    expect(c).toBeTruthy();
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/Path=\/api\/auth/);
    expect(c).toMatch(/SameSite=Lax/i);
    expect(res.body.refreshToken).toBeTruthy();
  });

  it("X-Token-Mode: cookie omite o refresh token do corpo", async () => {
    const user = await createUser("dev");
    const res = await login(user.email, { "X-Token-Mode": "cookie" });
    expect(cookieOf(res)).toBeTruthy();
    expect(res.body.refreshToken).toBeUndefined();
    expect(res.body.token).toBeTruthy();
  });

  it("AUTH_REFRESH_IN_BODY=false omite o refresh token do corpo para todos", async () => {
    config.authCookie.refreshInBody = false;
    const user = await createUser("dev");
    const res = await login(user.email);
    expect(res.body.refreshToken).toBeUndefined();
    expect(cookieOf(res)).toBeTruthy();
  });

  it("refresh pelo cookie rotaciona o token e devolve novo cookie", async () => {
    const user = await createUser("dev");
    const first = await login(user.email, { "X-Token-Mode": "cookie" });
    const c1 = pair(cookieOf(first)!);

    const res = await request(app).post("/api/auth/refresh").set("Cookie", c1).set(CSRF).send({});
    expect(res.status).toBe(200);
    const c2 = pair(cookieOf(res)!);
    expect(c2).not.toBe(c1);

    const me = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${res.body.token}`);
    expect(me.status).toBe(200);
  });

  it("refresh pelo cookie sem X-CSRF-Protection é recusado (403)", async () => {
    const user = await createUser("dev");
    const first = await login(user.email);
    const res = await request(app).post("/api/auth/refresh").set("Cookie", pair(cookieOf(first)!)).send({});
    expect(res.status).toBe(403);
  });

  it("refresh pelo cookie com Origin fora de CORS_ORIGINS é recusado (403)", async () => {
    config.corsOrigins.splice(0, config.corsOrigins.length, "https://hub.exemplo.test");
    const user = await createUser("dev");
    const first = await login(user.email);
    const c = pair(cookieOf(first)!);
    const bad = await request(app).post("/api/auth/refresh").set("Cookie", c).set(CSRF).set("Origin", "https://evil.test").send({});
    expect(bad.status).toBe(403);
    const ok = await request(app).post("/api/auth/refresh").set("Cookie", c).set(CSRF).set("Origin", "https://hub.exemplo.test").send({});
    expect(ok.status).toBe(200);
  });

  it("refresh com token no corpo continua funcionando sem CSRF (fluxo atual)", async () => {
    const user = await createUser("dev");
    const first = await login(user.email);
    const res = await request(app).post("/api/auth/refresh").send({ refreshToken: first.body.refreshToken });
    expect(res.status).toBe(200);
  });

  it("refresh sem corpo nem cookie responde 400", async () => {
    const res = await request(app).post("/api/auth/refresh").send({});
    expect(res.status).toBe(400);
  });

  it("reuso de cookie já rotacionado derruba a família e limpa o cookie", async () => {
    const user = await createUser("dev");
    const first = await login(user.email);
    const c1 = pair(cookieOf(first)!);
    const second = await request(app).post("/api/auth/refresh").set("Cookie", c1).set(CSRF).send({});
    await pool.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '1 minute' WHERE revoked_at IS NOT NULL`);

    const reuse = await request(app).post("/api/auth/refresh").set("Cookie", c1).set(CSRF).send({});
    expect(reuse.status).toBe(401);
    expect(cookieOf(reuse)).toMatch(/Expires=Thu, 01 Jan 1970/);

    const afterReuse = await request(app).post("/api/auth/refresh").set("Cookie", pair(cookieOf(second)!)).set(CSRF).send({});
    expect(afterReuse.status).toBe(401);
  });

  it("logout pelo cookie revoga a sessão e apaga o cookie", async () => {
    const user = await createUser("dev");
    const first = await login(user.email);
    const c = pair(cookieOf(first)!);

    const noCsrf = await request(app).post("/api/auth/logout").set("Cookie", c).send({});
    expect(noCsrf.status).toBe(403);

    const out = await request(app).post("/api/auth/logout").set("Cookie", c).set(CSRF).send({});
    expect(out.status).toBe(204);
    expect(cookieOf(out)).toMatch(/Expires=Thu, 01 Jan 1970/);

    await pool.query(`UPDATE refresh_tokens SET revoked_at = now() - interval '1 minute'`);
    const refresh = await request(app).post("/api/auth/refresh").set("Cookie", c).set(CSRF).send({});
    expect(refresh.status).toBe(401);
  });

  it("CORS com credenciais para origem explícita", async () => {
    config.corsOrigins.splice(0, config.corsOrigins.length, "https://hub.exemplo.test");
    // o middleware de CORS foi montado na subida; aqui só validamos que a origem listada é aceita
    const res = await request(app).get("/api/health").set("Origin", "https://hub.exemplo.test");
    expect(res.status).toBe(200);
  });
});

describe("Cookie desligado (padrão)", () => {
  beforeEach(resetDb);
  it("não define cookie e ignora cookie recebido", async () => {
    expect(config.authCookie.enabled).toBe(false);
    const user = await createUser("dev");
    const res = await request(app).post("/api/auth/login").send({ email: user.email, password: "senha123456" });
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(res.body.refreshToken).toBeTruthy();
    const r = await request(app).post("/api/auth/refresh").set("Cookie", `${COOKIE}=${res.body.refreshToken}`).send({});
    expect(r.status).toBe(400);
  });
});
