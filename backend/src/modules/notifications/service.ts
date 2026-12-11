import { config } from "../../config";
import { pool } from "../../db";
import { logger } from "../../lib/logger";
import { emailEnabled, enqueueEmail } from "../email/queue";
import { buildLink, notificationEmail } from "../email/templates";
import type { Role } from "../auth/middleware";

export interface NewNotification {
  type: string;
  title: string;
  body?: string | null;
  link?: string | null;
}

/** Cria a mesma notificação para vários usuários (ids repetidos são ignorados). */
export async function notifyUsers(userIds: string[], notification: NewNotification): Promise<number> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return 0;
  const { rowCount } = await pool.query(
    `INSERT INTO notifications (user_id, type, title, body, link)
     SELECT u.id, $2, $3, $4, $5 FROM users u WHERE u.id = ANY($1::text[]) AND u.is_active = true`,
    [unique, notification.type, notification.title, notification.body ?? null, notification.link ?? null]
  );
  await queueNotificationEmails(unique, notification).catch((err) =>
    logger.error({ err }, "Falha ao enfileirar emails de notificação")
  );
  return rowCount ?? 0;
}

/** Emails das notificações: só para quem não os desligou (geral ou por tipo). */
async function queueNotificationEmails(userIds: string[], notification: NewNotification): Promise<void> {
  if (!emailEnabled()) return;
  const { rows } = await pool.query<{ name: string; email: string }>(
    `SELECT u.name, u.email FROM users u
     LEFT JOIN user_notification_preferences p ON p.user_id = u.id
     WHERE u.id = ANY($1::text[]) AND u.is_active = true
       AND COALESCE(p.email_enabled, true) AND NOT ($2 = ANY(COALESCE(p.muted_types, '{}')))`,
    [userIds, notification.type]
  );
  const link = notification.link ? buildLink(config.appBaseUrl, notification.link) : null;
  for (const u of rows) {
    await enqueueEmail(u.email, "notification", notificationEmail({ name: u.name, title: notification.title, body: notification.body, link }));
  }
}

/** Ids dos usuários ativos que têm um dos papéis informados. */
export async function userIdsWithRoles(roles: Role[]): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM users WHERE is_active = true AND role = ANY($1::text[])`,
    [roles]
  );
  return rows.map((r) => r.id);
}
