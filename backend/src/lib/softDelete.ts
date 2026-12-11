import type { PoolClient } from "pg";
import { withTransaction } from "../db";
import { conflict, notFound } from "./errors";

/**
 * Soft delete (ver docs/ADR-001-soft-delete.md).
 *
 * Apagar = preencher `deleted_at`/`deleted_by`; restaurar = voltar para NULL. Ao apagar um
 * pai, os filhos listados em `children` recebem o MESMO `deleted_at`; ao restaurar, só voltam
 * os filhos com aquela marca exata (o que já estava apagado antes continua apagado).
 */
export type TrashType = "cliente" | "catalogo" | "topico" | "resposta" | "ativacao" | "documento";

interface ChildSpec {
  table: string;
  fk: string;
}

interface ParentSpec {
  table: string;
  fk: string;
  /** Mensagem do 409 quando o pai está apagado. */
  message: string;
}

export interface TrashEntity {
  type: TrashType;
  table: string;
  /** Expressão SQL (sobre o alias `e`) que dá o título legível do registro. */
  titleExpr: string;
  /** `entity_type` do evento de auditoria. */
  entityType: string;
  /** Prefixo do evento: `<prefix>.deleted` / `<prefix>.restored`. */
  eventPrefix: string;
  label: string;
  children: ChildSpec[];
  parent?: ParentSpec;
  /** O evento de auditoria fica no pai (é onde o histórico da entidade já registra suas mudanças). */
  auditOnParent?: boolean;
}

export const TRASH_ENTITIES: Record<TrashType, TrashEntity> = {
  cliente: {
    type: "cliente",
    table: "clients",
    titleExpr: "e.name",
    entityType: "client",
    eventPrefix: "client",
    label: "o cliente",
    children: [
      { table: "activation_projects", fk: "client_id" },
      { table: "client_documents", fk: "client_id" },
    ],
  },
  catalogo: {
    type: "catalogo",
    table: "knowledge_items",
    titleExpr: "e.name",
    entityType: "knowledge_item",
    eventPrefix: "knowledge.item",
    label: "o item do catálogo",
    children: [],
  },
  topico: {
    type: "topico",
    table: "forum_threads",
    titleExpr: "e.title",
    entityType: "forum_thread",
    eventPrefix: "forum.thread",
    label: "o tópico",
    children: [{ table: "forum_replies", fk: "thread_id" }],
  },
  resposta: {
    type: "resposta",
    table: "forum_replies",
    titleExpr: "left(e.body, 80)",
    entityType: "forum_thread",
    eventPrefix: "forum.reply",
    label: "a resposta",
    auditOnParent: true,
    children: [],
    parent: { table: "forum_threads", fk: "thread_id", message: "O tópico desta resposta está apagado; restaure o tópico primeiro" },
  },
  ativacao: {
    type: "ativacao",
    table: "activation_projects",
    titleExpr: "e.name",
    entityType: "activation_project",
    eventPrefix: "activation.project",
    label: "o projeto de ativação",
    children: [],
    parent: { table: "clients", fk: "client_id", message: "O cliente deste projeto está apagado; restaure o cliente primeiro" },
  },
  documento: {
    type: "documento",
    table: "client_documents",
    titleExpr: "e.title",
    entityType: "client",
    eventPrefix: "client.document",
    label: "o documento",
    auditOnParent: true,
    children: [],
    parent: { table: "clients", fk: "client_id", message: "O cliente deste documento está apagado; restaure o cliente primeiro" },
  },
};

export function isTrashType(value: string): value is TrashType {
  return Object.prototype.hasOwnProperty.call(TRASH_ENTITIES, value);
}

export interface SoftDeleted {
  id: string;
  title: string;
  deletedAt: Date;
  /** Id do pai (só para entidades com `parent`). */
  parentId?: string | null;
}

/**
 * Apaga (de forma recuperável) o registro e seus filhos, numa transação. Devolve `null`
 * se o registro não existe ou já está apagado — quem chama decide o 404.
 * `extra` roda dentro da mesma transação (ex.: limpar `accepted_reply_id`).
 */
export async function softDelete(
  spec: TrashEntity,
  id: string,
  userId: string | null,
  extra?: (client: PoolClient) => Promise<void>
): Promise<SoftDeleted | null> {
  return withTransaction(async (client) => {
    const { rows } = await client.query(
      `UPDATE ${spec.table} e SET deleted_at = now(), deleted_by = $2
        WHERE e.id = $1 AND e.deleted_at IS NULL
        RETURNING e.id, ${spec.titleExpr} AS title, e.deleted_at`,
      [id, userId]
    );
    if (!rows[0]) return null;
    const deletedAt: Date = rows[0].deleted_at;
    // A marca do filho é copiada do pai dentro do SQL: passar o `Date` do JS perderia os
    // microssegundos do timestamp e a restauração (que compara igualdade) não acharia os filhos.
    for (const child of spec.children) {
      await client.query(
        `UPDATE ${child.table} c SET deleted_at = e.deleted_at, deleted_by = e.deleted_by
           FROM ${spec.table} e WHERE e.id = $1 AND c.${child.fk} = e.id AND c.deleted_at IS NULL`,
        [id]
      );
    }
    if (extra) await extra(client);
    return { id: rows[0].id, title: rows[0].title, deletedAt };
  });
}

/** Restaura o registro e os filhos apagados junto com ele. Lança 404/409 conforme o caso. */
export async function restore(spec: TrashEntity, id: string): Promise<SoftDeleted> {
  return withTransaction(async (client) => {
    const current = await client.query(
      `SELECT e.id, ${spec.titleExpr} AS title, e.deleted_at ${spec.parent ? `, e.${spec.parent.fk} AS parent_id` : ""}
         FROM ${spec.table} e WHERE e.id = $1 FOR UPDATE`,
      [id]
    );
    const row = current.rows[0];
    if (!row || !row.deleted_at) throw notFound("Registro não encontrado na lixeira");

    if (spec.parent) {
      const parent = await client.query(`SELECT deleted_at FROM ${spec.parent.table} WHERE id = $1`, [row.parent_id]);
      if (parent.rows[0]?.deleted_at) throw conflict(spec.parent.message);
    }

    // Filhos primeiro (a comparação usa o `deleted_at` do pai, que o UPDATE seguinte zera).
    for (const child of spec.children) {
      await client.query(
        `UPDATE ${child.table} c SET deleted_at = NULL, deleted_by = NULL
           FROM ${spec.table} e WHERE e.id = $1 AND c.${child.fk} = e.id AND c.deleted_at = e.deleted_at`,
        [id]
      );
    }
    await client.query(`UPDATE ${spec.table} SET deleted_at = NULL, deleted_by = NULL WHERE id = $1`, [id]);
    return { id: row.id, title: row.title, deletedAt: row.deleted_at, parentId: row.parent_id ?? null };
  });
}
