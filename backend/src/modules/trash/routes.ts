import { Router } from "express";
import { pool } from "../../db";
import { badRequest } from "../../lib/errors";
import { publish } from "../../lib/events";
import { paginatedResponse, parsePagination } from "../../lib/pagination";
import { restore, TRASH_ENTITIES, isTrashType, TrashType } from "../../lib/softDelete";
import { param } from "../../lib/validate";
import { actorOf, AuthedRequest, requireAuth, requireRole } from "../auth/middleware";

/**
 * Lixeira (só admin): lista o que foi apagado de forma recuperável e restaura.
 * Ver docs/ADR-001-soft-delete.md.
 */
export const trashRouter = Router();
trashRouter.use(requireAuth, requireRole("admin"));

/** Subconsulta com as "raízes" da lixeira de um tipo (filho apagado junto com o pai não aparece à parte). */
function rootsSql(type: TrashType): string {
  const spec = TRASH_ENTITIES[type];
  const notCascaded = spec.parent
    ? `AND NOT EXISTS (SELECT 1 FROM ${spec.parent.table} p WHERE p.id = e.${spec.parent.fk} AND p.deleted_at = e.deleted_at)`
    : "";
  return `SELECT '${type}'::text AS type, e.id, ${spec.titleExpr} AS title, e.deleted_at, e.deleted_by
            FROM ${spec.table} e WHERE e.deleted_at IS NOT NULL ${notCascaded}`;
}

// GET /api/admin/trash?type=&limit=&offset= — mais recentes primeiro
trashRouter.get("/", async (req, res) => {
  const query = req.query as Record<string, string | undefined>;
  const pagination = parsePagination(query, 50);
  let types = Object.keys(TRASH_ENTITIES) as TrashType[];
  if (query.type) {
    if (!isTrashType(query.type)) {
      throw badRequest(`type deve ser um de: ${Object.keys(TRASH_ENTITIES).join(", ")}`);
    }
    types = [query.type];
  }
  const union = types.map(rootsSql).join(" UNION ALL ");

  const [items, total] = await Promise.all([
    pool.query(
      `SELECT t.type, t.id, t.title, t.deleted_at, t.deleted_by, u.name AS deleted_by_name
         FROM (${union}) t LEFT JOIN users u ON u.id = t.deleted_by
        ORDER BY t.deleted_at DESC, t.id LIMIT $1 OFFSET $2`,
      [pagination.limit, pagination.offset]
    ),
    pool.query(`SELECT COUNT(*) FROM (${union}) t`),
  ]);
  res.json(paginatedResponse(items.rows, Number(total.rows[0].count), pagination));
});

// POST /api/admin/trash/:type/:id/restore
trashRouter.post("/:type/:id/restore", async (req: AuthedRequest, res) => {
  const type = param(req.params.type);
  if (!isTrashType(type)) throw badRequest(`type deve ser um de: ${Object.keys(TRASH_ENTITIES).join(", ")}`);
  const spec = TRASH_ENTITIES[type];
  const restored = await restore(spec, param(req.params.id));

  await publish({
    type: `${spec.eventPrefix}.restored`,
    actor: actorOf(req),
    entityType: spec.entityType,
    entityId: spec.auditOnParent ? restored.parentId : restored.id,
    summary: `Restaurou ${spec.label} "${restored.title}" da lixeira`,
    metadata: { trashType: type, title: restored.title },
  });
  res.json({ type, id: restored.id, title: restored.title, restored: true });
});
