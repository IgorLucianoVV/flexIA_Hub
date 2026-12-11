import { config } from "../../config";
import { pool } from "../../db";
import { logger } from "../../lib/logger";
import { getEmailProvider } from "./provider";
import type { RenderedEmail } from "./templates";

export const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_SECONDS = 30;

/** Espera antes da tentativa seguinte: 30s, 60s, 2min, 4min… */
export const backoffSeconds = (attempts: number) => BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attempts - 1);

export function emailEnabled(): boolean {
  return getEmailProvider(config.emailProvider) !== null;
}

/** Coloca um email na fila (não envia na hora). Sem provedor configurado, não faz nada. */
export async function enqueueEmail(to: string, template: string, email: RenderedEmail): Promise<boolean> {
  if (!emailEnabled()) return false;
  await pool.query(
    `INSERT INTO email_outbox (to_email, template, subject, text_body, html_body) VALUES ($1,$2,$3,$4,$5)`,
    [to, template, email.subject, email.text, email.html]
  );
  return true;
}

/**
 * Envia os emails pendentes que já venceram. Falha → agenda nova tentativa com backoff
 * exponencial; após MAX_ATTEMPTS vira `failed`. O corpo (que pode ter link com token) é
 * apagado assim que a mensagem sai da fila.
 */
export async function processOutbox(limit = 20): Promise<{ sent: number; retried: number; failed: number }> {
  const result = { sent: 0, retried: 0, failed: 0 };
  const provider = getEmailProvider(config.emailProvider);
  if (!provider) return result;

  // SKIP LOCKED: duas instâncias do backend não enviam o mesmo email duas vezes.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      `SELECT * FROM email_outbox WHERE status = 'pending' AND next_attempt_at <= now()
       ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED`,
      [limit]
    );
    for (const row of rows) {
      try {
        await provider.send({ to: row.to_email, subject: row.subject, text: row.text_body, html: row.html_body ?? undefined });
        await client.query(
          `UPDATE email_outbox SET status='sent', sent_at=now(), attempts=attempts+1, last_error=NULL, text_body=NULL, html_body=NULL WHERE id=$1`,
          [row.id]
        );
        result.sent += 1;
      } catch (err) {
        const attempts = row.attempts + 1;
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        if (attempts >= MAX_ATTEMPTS) {
          await client.query(
            `UPDATE email_outbox SET status='failed', attempts=$2, last_error=$3, text_body=NULL, html_body=NULL WHERE id=$1`,
            [row.id, attempts, message]
          );
          result.failed += 1;
          logger.error({ outboxId: row.id, template: row.template, attempts }, "Email descartado após esgotar as tentativas");
        } else {
          await client.query(
            `UPDATE email_outbox SET attempts=$2, last_error=$3, next_attempt_at = now() + ($4 || ' seconds')::interval WHERE id=$1`,
            [row.id, attempts, message, String(backoffSeconds(attempts))]
          );
          result.retried += 1;
          logger.warn({ outboxId: row.id, template: row.template, attempts }, "Falha ao enviar email; nova tentativa agendada");
        }
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  return result;
}

let timer: NodeJS.Timeout | undefined;

/** Worker em segundo plano (chamado em server.ts; os testes chamam processOutbox direto). */
export function startEmailWorker(): void {
  if (timer || !emailEnabled()) return;
  timer = setInterval(() => {
    processOutbox().catch((err) => logger.error({ err }, "Falha ao processar a fila de email"));
  }, config.emailWorkerIntervalMs);
  timer.unref();
}

export function stopEmailWorker(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
