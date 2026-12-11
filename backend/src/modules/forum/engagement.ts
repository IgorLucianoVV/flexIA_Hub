import express, { Router } from "express";
import { config } from "../../config";
import { pool } from "../../db";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors";
import { publish } from "../../lib/events";
import { logger } from "../../lib/logger";
import { deleteFile, fileExists, openFile, saveFile } from "../../lib/storage";
import { param } from "../../lib/validate";
import { ACCEPTED_EXTENSIONS, fileTypeFor, sanitizeFileName } from "../knowledge/files";
import { actorOf, AuthedRequest, AuthUser, requireAuth } from "../auth/middleware";

/**
 * Reações e anexos do fórum (GFL-7). Montado em `/api/forum/threads`.
 *
 *   PUT/DELETE  /:threadId/reactions/:type                       reage ao tópico / remove a reação
 *   PUT/DELETE  /:threadId/replies/:replyId/reactions/:type      idem numa resposta
 *   POST        /:threadId/attachments                           anexa ao tópico (autor ou admin)
 *   POST        /:threadId/replies/:replyId/attachments          anexa a uma resposta (autor ou admin)
 *   GET         /:threadId/attachments/:id/file                  baixa (qualquer pessoa logada)
 *   DELETE      /:threadId/attachments/:id                       remove (autor do tópico/resposta ou admin)
 */
export const forumEngagementRouter = Router();
forumEngagementRouter.use(requireAuth);

export const REACTION_TYPES = ["curtir", "util"] as const;
type ReactionType = (typeof REACTION_TYPES)[number];
/** Máximo de anexos por tópico ou por resposta. */
export const MAX_ATTACHMENTS_PER_ITEM = 5;

function isOwnerOrAdmin(user: AuthUser | undefined, authorId: string) {
  return !!user && (user.id === authorId || user.role === "admin");
}

function reactionTypeOf(raw: string): ReactionType {
  if (!(REACTION_TYPES as readonly string[]).includes(raw)) {
    throw badRequest(`Tipo de reação inválido. Aceitos: ${REACTION_TYPES.join(", ")}`);
  }
  return raw as ReactionType;
}

/** Alvo (tópico ou resposta) e quem é o autor dele. 404 se não existir. */
async function resolveTarget(threadId: string, replyId: string | null) {
  if (replyId) {
    const { rows } = await pool.query(
      `SELECT r.author_id, t.title FROM forum_replies r JOIN forum_threads t ON t.id = r.thread_id
        WHERE r.id = $1 AND r.thread_id = $2`,
      [replyId, threadId]
    );
    if (!rows[0]) throw notFound("Resposta não encontrada");
    return { authorId: rows[0].author_id as string, threadTitle: rows[0].title as string };
  }
  const { rows } = await pool.query(`SELECT author_id, title FROM forum_threads WHERE id = $1`, [threadId]);
  if (!rows[0]) throw notFound("Tópico não encontrado");
  return { authorId: rows[0].author_id as string, threadTitle: rows[0].title as string };
}

/** Contagem por tipo e as reações da própria pessoa, do jeito que as listagens devolvem. */
async function reactionSummary(threadId: string, replyId: string | null, userId: string) {
  const { rows } = await pool.query(
    `SELECT type, COUNT(*)::int AS count, bool_or(user_id = $3) AS mine
       FROM forum_reactions
      WHERE ${replyId ? "reply_id = $2" : "thread_id = $1 AND reply_id IS NULL"}
      GROUP BY type`,
    [threadId, replyId, userId]
  );
  const counts: Record<string, number> = {};
  const mine: string[] = [];
  for (const r of rows) {
    counts[r.type] = r.count;
    if (r.mine) mine.push(r.type);
  }
  return { reactions: counts, myReactions: mine };
}

async function setReaction(req: AuthedRequest, replyId: string | null, on: boolean) {
  const threadId = param(req.params.threadId);
  const type = reactionTypeOf(param(req.params.type));
  const target = await resolveTarget(threadId, replyId);
  const userId = req.user!.id;

  let changed: boolean;
  if (on) {
    const r = await pool.query(
      `INSERT INTO forum_reactions (thread_id, reply_id, user_id, type)
       VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [replyId ? null : threadId, replyId, userId, type]
    );
    changed = (r.rowCount ?? 0) > 0;
  } else {
    const r = await pool.query(
      `DELETE FROM forum_reactions WHERE user_id = $1 AND type = $2 AND ${replyId ? "reply_id = $3" : "thread_id = $3"}`,
      [userId, type, replyId ?? threadId]
    );
    changed = (r.rowCount ?? 0) > 0;
  }
  // Idempotente: repetir a mesma ação não gera auditoria nem erro.
  if (changed) {
    await publish({
      type: on ? "forum.reaction.added" : "forum.reaction.removed",
      actor: actorOf(req),
      entityType: "forum_thread",
      entityId: threadId,
      summary: `${on ? "Reagiu (" : "Removeu a reação ("}${type}) ${replyId ? "a uma resposta do" : "ao"} tópico "${target.threadTitle}"`,
      metadata: { threadId, replyId, type },
      contentChanged: false,
    });
  }
  return { threadId, replyId, ...(await reactionSummary(threadId, replyId, userId)) };
}

forumEngagementRouter.put("/:threadId/reactions/:type", async (req: AuthedRequest, res) => {
  res.json(await setReaction(req, null, true));
});
forumEngagementRouter.delete("/:threadId/reactions/:type", async (req: AuthedRequest, res) => {
  res.json(await setReaction(req, null, false));
});
forumEngagementRouter.put("/:threadId/replies/:replyId/reactions/:type", async (req: AuthedRequest, res) => {
  res.json(await setReaction(req, param(req.params.replyId), true));
});
forumEngagementRouter.delete("/:threadId/replies/:replyId/reactions/:type", async (req: AuthedRequest, res) => {
  res.json(await setReaction(req, param(req.params.replyId), false));
});

// ---------------------------------------------------------------------------
// Anexos
// ---------------------------------------------------------------------------

const ATTACHMENT_COLUMNS = `a.id, a.thread_id, a.reply_id, a.file_name, a.mime_type, a.size_bytes, a.created_at,
  a.uploaded_by, u.name AS uploaded_by_name`;

async function uploadAttachment(req: AuthedRequest, replyId: string | null) {
  const threadId = param(req.params.threadId);
  const target = await resolveTarget(threadId, replyId);
  if (!isOwnerOrAdmin(req.user, target.authorId)) {
    throw forbidden("Só o autor ou um admin pode anexar arquivos a este item");
  }

  const rawName = req.header("x-file-name");
  if (!rawName) throw badRequest("Informe o nome do arquivo no cabeçalho X-File-Name");
  let decodedName: string;
  try {
    decodedName = decodeURIComponent(rawName);
  } catch {
    throw badRequest("Nome do arquivo mal codificado");
  }
  const fileName = sanitizeFileName(decodedName);
  const type = fileTypeFor(fileName);
  if (!type) throw badRequest(`Tipo de arquivo não aceito. Aceitos: ${ACCEPTED_EXTENSIONS.join(", ")}`);
  const data = req.body;
  if (!Buffer.isBuffer(data) || data.length === 0) throw badRequest("O arquivo está vazio");

  const used = await pool.query(
    `SELECT COUNT(*)::int AS n FROM forum_attachments WHERE ${replyId ? "reply_id = $1" : "thread_id = $1 AND reply_id IS NULL"}`,
    [replyId ?? threadId]
  );
  if (used.rows[0].n >= MAX_ATTACHMENTS_PER_ITEM) {
    throw conflict(`Limite de ${MAX_ATTACHMENTS_PER_ITEM} anexos por item atingido`);
  }

  const storageKey = await saveFile(data);
  try {
    const { rows } = await pool.query(
      `INSERT INTO forum_attachments (thread_id, reply_id, file_name, mime_type, size_bytes, storage_key, uploaded_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [threadId, replyId, fileName, type.mime, data.length, storageKey, req.user!.id]
    );
    await publish({
      type: "forum.attachment.added",
      actor: actorOf(req),
      entityType: "forum_thread",
      entityId: threadId,
      summary: `Anexou o arquivo "${fileName}" ${replyId ? "a uma resposta do" : "ao"} tópico "${target.threadTitle}"`,
      metadata: { threadId, replyId, attachmentId: rows[0].id, sizeBytes: data.length },
      contentChanged: false,
    });
    const created = await pool.query(
      `SELECT ${ATTACHMENT_COLUMNS} FROM forum_attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.id = $1`,
      [rows[0].id]
    );
    return created.rows[0];
  } catch (err) {
    await deleteFile(storageKey).catch(() => undefined);
    throw err;
  }
}

const rawBody = express.raw({ type: () => true, limit: config.maxUploadBytes });

forumEngagementRouter.post("/:threadId/attachments", rawBody, async (req: AuthedRequest, res) => {
  res.status(201).json(await uploadAttachment(req, null));
});
forumEngagementRouter.post("/:threadId/replies/:replyId/attachments", rawBody, async (req: AuthedRequest, res) => {
  res.status(201).json(await uploadAttachment(req, param(req.params.replyId)));
});

async function findAttachment(threadId: string, attachmentId: string) {
  const { rows } = await pool.query(
    `SELECT a.*, COALESCE(r.author_id, t.author_id) AS owner_id, t.title AS thread_title
       FROM forum_attachments a
       JOIN forum_threads t ON t.id = a.thread_id
       LEFT JOIN forum_replies r ON r.id = a.reply_id
      WHERE a.id = $1 AND a.thread_id = $2`,
    [attachmentId, threadId]
  );
  if (!rows[0]) throw notFound("Anexo não encontrado");
  return rows[0];
}

forumEngagementRouter.get("/:threadId/attachments/:attachmentId/file", async (req, res) => {
  const a = await findAttachment(param(req.params.threadId), param(req.params.attachmentId));
  if (!(await fileExists(a.storage_key))) throw notFound("O arquivo não está mais no armazenamento");
  const type = fileTypeFor(a.file_name);
  const inline = type?.inline && req.query.download === undefined;
  res.setHeader("Content-Type", type?.mime ?? "application/octet-stream");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`);
  res.setHeader("Content-Length", String(a.size_bytes));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  res.setHeader("Cache-Control", "private, max-age=300");
  openFile(a.storage_key)
    .on("error", (err) => {
      logger.error({ err, attachmentId: a.id }, "Falha ao ler o anexo do fórum");
      res.destroy(err);
    })
    .pipe(res);
});

forumEngagementRouter.delete("/:threadId/attachments/:attachmentId", async (req: AuthedRequest, res) => {
  const threadId = param(req.params.threadId);
  const a = await findAttachment(threadId, param(req.params.attachmentId));
  if (!isOwnerOrAdmin(req.user, a.owner_id)) {
    throw forbidden("Só o autor ou um admin pode remover este anexo");
  }
  await pool.query(`DELETE FROM forum_attachments WHERE id = $1`, [a.id]);
  await deleteFile(a.storage_key).catch((err) => logger.warn({ err, attachmentId: a.id }, "Arquivo órfão no disco"));
  await publish({
    type: "forum.attachment.removed",
    actor: actorOf(req),
    entityType: "forum_thread",
    entityId: threadId,
    summary: `Removeu o anexo "${a.file_name}" do tópico "${a.thread_title}"`,
    metadata: { threadId, replyId: a.reply_id, attachmentId: a.id },
    contentChanged: false,
  });
  res.status(204).send();
});

/** Chaves de disco dos anexos de um tópico (e das respostas dele) ou de uma resposta. */
export async function storageKeysOf(scope: { threadId: string } | { replyId: string }): Promise<string[]> {
  const { rows } =
    "threadId" in scope
      ? await pool.query(`SELECT storage_key FROM forum_attachments WHERE thread_id = $1`, [scope.threadId])
      : await pool.query(`SELECT storage_key FROM forum_attachments WHERE reply_id = $1`, [scope.replyId]);
  return rows.map((r) => r.storage_key);
}

export async function deleteStoredFiles(keys: string[]): Promise<void> {
  await Promise.all(keys.map((k) => deleteFile(k).catch((err) => logger.warn({ err }, "Arquivo órfão no disco"))));
}
