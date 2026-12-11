import { Router } from "express";
import { z } from "zod";
import { pool } from "../../db";
import { parse } from "../../lib/validate";
import { AuthedRequest, requireAuth } from "../auth/middleware";

/** Tipos de evento que geram notificação (e portanto podem ser silenciados por email). */
export const NOTIFICATION_TYPES = [
  "forum.reply.created",
  "forum.reply.accepted",
  "client.alert.opened",
  "activation.project.completed",
  "user.role.changed",
  "knowledge.item.deprecated",
] as const;

const updateSchema = z.object({
  emailEnabled: z.boolean().optional(),
  mutedTypes: z.array(z.enum(NOTIFICATION_TYPES)).max(NOTIFICATION_TYPES.length).optional(),
});

export interface Preferences {
  emailEnabled: boolean;
  mutedTypes: string[];
}

export async function getPreferences(userId: string): Promise<Preferences> {
  const { rows } = await pool.query(`SELECT email_enabled, muted_types FROM user_notification_preferences WHERE user_id = $1`, [userId]);
  return rows[0] ? { emailEnabled: rows[0].email_enabled, mutedTypes: rows[0].muted_types } : { emailEnabled: true, mutedTypes: [] };
}

export const preferencesRouter = Router();
preferencesRouter.use(requireAuth);

// GET /api/notifications/preferences
preferencesRouter.get("/", async (req: AuthedRequest, res) => {
  res.json({ ...(await getPreferences(req.user!.id)), availableTypes: NOTIFICATION_TYPES });
});

// PUT /api/notifications/preferences { emailEnabled?, mutedTypes? }
preferencesRouter.put("/", async (req: AuthedRequest, res) => {
  const body = parse(updateSchema, req.body);
  const current = await getPreferences(req.user!.id);
  const next = {
    emailEnabled: body.emailEnabled ?? current.emailEnabled,
    mutedTypes: body.mutedTypes ? [...new Set(body.mutedTypes)] : current.mutedTypes,
  };
  await pool.query(
    `INSERT INTO user_notification_preferences (user_id, email_enabled, muted_types) VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET email_enabled = $2, muted_types = $3, updated_at = now()`,
    [req.user!.id, next.emailEnabled, next.mutedTypes]
  );
  res.json({ ...next, availableTypes: NOTIFICATION_TYPES });
});
