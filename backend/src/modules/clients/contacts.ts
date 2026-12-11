import { Router } from "express";
import { z } from "zod";
import { pool } from "../../db";
import { badRequest, notFound } from "../../lib/errors";
import { publish } from "../../lib/events";
import { parsePagination, paginatedResponse } from "../../lib/pagination";
import { escapeLike, optionalText, param, parse, text } from "../../lib/validate";
import { actorOf, AuthedRequest, requireRole } from "../auth/middleware";

/**
 * Contatos do cliente (Cliente 360). Montado em /api/clients/:id/contacts; o login
 * (requireAuth) já é exigido pelo router de clientes. Leitura: qualquer pessoa logada.
 * Escrita: mesmos papéis que cuidam da relação com o cliente.
 *
 * São dados pessoais: a auditoria registra só o nome e o id do contato (nunca email/telefone)
 * e os eventos não reindexam o RAG (`contentChanged: false`).
 */
export const contactsRouter = Router({ mergeParams: true });

const CONTACT_EDITORS = ["admin", "analista_ativacao", "analista_suporte"] as const;
export const CONTACT_ROLES = ["decisor", "tecnico", "financeiro", "operacional", "outro"] as const;

const PHONE_RE = /^\+?[0-9()\-.\s]{8,30}$/;

const email = z.string().trim().max(254, "email aceita no máximo 254 caracteres").email("email inválido");
const phone = z.string().trim().regex(PHONE_RE, "telefone inválido");
const roleSchema = z.enum(CONTACT_ROLES, { error: `papel deve ser um de: ${CONTACT_ROLES.join(", ")}` });

// "" e null viram "sem valor" antes de validar o formato.
const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

const createSchema = z.object({
  name: text(160, "name"),
  jobTitle: optionalText(120),
  email: z.preprocess(blankToNull, email.nullish()),
  phone: z.preprocess(blankToNull, phone.nullish()),
  role: roleSchema.default("outro"),
  isPrimary: z.boolean().default(false),
});

const updateSchema = z
  .object({
    name: text(160, "name").optional(),
    jobTitle: z.string().trim().max(120).nullish(),
    email: z.preprocess(blankToNull, email.nullish()),
    phone: z.preprocess(blankToNull, phone.nullish()),
    role: roleSchema.optional(),
    isPrimary: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "informe ao menos um campo para atualizar");

async function clientOr404(clientId: string) {
  const { rows } = await pool.query(`SELECT id, name FROM clients WHERE id = $1`, [clientId]);
  if (!rows[0]) throw notFound("Cliente não encontrado");
  return rows[0] as { id: string; name: string };
}

const lowerOrNull = (v: string | null | undefined) => (v ? v.toLowerCase() : null);

// GET /api/clients/:id/contacts?q=&role=&limit=&offset= — principal primeiro, depois por nome.
contactsRouter.get("/", async (req, res) => {
  const clientId = param((req.params as Record<string, string>).id);
  await clientOr404(clientId);
  const query = req.query as Record<string, string | undefined>;
  const pagination = parsePagination(query, 20);

  const params: unknown[] = [clientId];
  const conditions = ["client_id = $1"];
  if (query.role) {
    if (!(CONTACT_ROLES as readonly string[]).includes(query.role)) {
      throw badRequest(`role deve ser um de: ${CONTACT_ROLES.join(", ")}`);
    }
    params.push(query.role);
    conditions.push(`role = $${params.length}`);
  }
  if (query.q?.trim()) {
    params.push(`%${escapeLike(query.q.trim().toLowerCase())}%`);
    conditions.push(
      `(immutable_unaccent(lower(name)) LIKE immutable_unaccent($${params.length})
        OR lower(COALESCE(email,'')) LIKE $${params.length}
        OR immutable_unaccent(lower(COALESCE(job_title,''))) LIKE immutable_unaccent($${params.length}))`
    );
  }
  const where = `WHERE ${conditions.join(" AND ")}`;
  const [items, total] = await Promise.all([
    pool.query(
      `SELECT * FROM client_contacts ${where} ORDER BY is_primary DESC, name ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pagination.limit, pagination.offset]
    ),
    pool.query(`SELECT COUNT(*) FROM client_contacts ${where}`, params),
  ]);
  res.json(paginatedResponse(items.rows, Number(total.rows[0].count), pagination));
});

// GET /api/clients/:id/contacts/:contactId
contactsRouter.get("/:contactId", async (req, res) => {
  const clientId = param((req.params as Record<string, string>).id);
  await clientOr404(clientId);
  const { rows } = await pool.query(`SELECT * FROM client_contacts WHERE id = $1 AND client_id = $2`, [
    param(req.params.contactId),
    clientId,
  ]);
  if (!rows[0]) throw notFound("Contato não encontrado");
  res.json(rows[0]);
});

// POST /api/clients/:id/contacts
contactsRouter.post("/", requireRole(...CONTACT_EDITORS), async (req: AuthedRequest, res) => {
  const clientId = param((req.params as Record<string, string>).id);
  const client = await clientOr404(clientId);
  const body = parse(createSchema, req.body);

  const db = await pool.connect();
  let row: any;
  try {
    await db.query("BEGIN");
    if (body.isPrimary) {
      await db.query(`UPDATE client_contacts SET is_primary = false, updated_at = now() WHERE client_id = $1 AND is_primary`, [
        clientId,
      ]);
    }
    row = (
      await db.query(
        `INSERT INTO client_contacts (client_id, name, job_title, email, phone, role, is_primary)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [clientId, body.name, body.jobTitle ?? null, lowerOrNull(body.email), body.phone ?? null, body.role, body.isPrimary]
      )
    ).rows[0];
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }

  await publish({
    type: "client.contact.created",
    actor: actorOf(req),
    entityType: "client",
    entityId: clientId,
    summary: `Adicionou o contato ${row.name} (${row.role}) ao cliente ${client.name}`,
    metadata: { contactId: row.id, isPrimary: row.is_primary },
    contentChanged: false,
  });
  res.status(201).json(row);
});

// PATCH /api/clients/:id/contacts/:contactId — atualização parcial; null/"" limpa o campo opcional.
contactsRouter.patch("/:contactId", requireRole(...CONTACT_EDITORS), async (req: AuthedRequest, res) => {
  const clientId = param((req.params as Record<string, string>).id);
  const contactId = param(req.params.contactId);
  const client = await clientOr404(clientId);
  const body = parse(updateSchema, req.body);

  const db = await pool.connect();
  let row: any;
  try {
    await db.query("BEGIN");
    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown) => {
      values.push(value);
      sets.push(`${column} = $${values.length}`);
    };
    if (body.name !== undefined) add("name", body.name);
    if (body.jobTitle !== undefined) add("job_title", body.jobTitle || null);
    if (body.email !== undefined) add("email", lowerOrNull(body.email));
    if (body.phone !== undefined) add("phone", body.phone || null);
    if (body.role !== undefined) add("role", body.role);
    if (body.isPrimary !== undefined) add("is_primary", body.isPrimary);
    if (body.isPrimary) {
      await db.query(
        `UPDATE client_contacts SET is_primary = false, updated_at = now() WHERE client_id = $1 AND is_primary AND id <> $2`,
        [clientId, contactId]
      );
    }
    values.push(contactId, clientId);
    row = (
      await db.query(
        `UPDATE client_contacts SET ${sets.join(", ")}, updated_at = now()
         WHERE id = $${values.length - 1} AND client_id = $${values.length} RETURNING *`,
        values
      )
    ).rows[0];
    if (!row) throw notFound("Contato não encontrado");
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }

  await publish({
    type: "client.contact.updated",
    actor: actorOf(req),
    entityType: "client",
    entityId: clientId,
    summary: `Atualizou o contato ${row.name} do cliente ${client.name}`,
    metadata: { contactId, fields: Object.keys(body) },
    contentChanged: false,
  });
  res.json(row);
});

// DELETE /api/clients/:id/contacts/:contactId
contactsRouter.delete("/:contactId", requireRole(...CONTACT_EDITORS), async (req: AuthedRequest, res) => {
  const clientId = param((req.params as Record<string, string>).id);
  const client = await clientOr404(clientId);
  const { rows } = await pool.query(`DELETE FROM client_contacts WHERE id = $1 AND client_id = $2 RETURNING id, name`, [
    param(req.params.contactId),
    clientId,
  ]);
  if (!rows[0]) throw notFound("Contato não encontrado");
  await publish({
    type: "client.contact.deleted",
    actor: actorOf(req),
    entityType: "client",
    entityId: clientId,
    summary: `Removeu o contato ${rows[0].name} do cliente ${client.name}`,
    metadata: { contactId: rows[0].id },
    contentChanged: false,
  });
  res.status(204).end();
});
