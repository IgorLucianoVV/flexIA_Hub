export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(title: string, paragraphs: string[], action?: { label: string; url: string }): RenderedEmail {
  const text = [title, "", ...paragraphs, ...(action ? ["", `${action.label}: ${action.url}`] : []), "", "— FlexIA Hub"].join("\n");
  const html =
    `<div style="font-family:Arial,sans-serif;max-width:560px">` +
    `<h2>${escapeHtml(title)}</h2>` +
    paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("") +
    (action ? `<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>` : "") +
    `<p style="color:#888">FlexIA Hub</p></div>`;
  return { subject: title, text, html };
}

/** Une a base configurável (APP_BASE_URL) com um caminho do frontend. */
export function buildLink(baseUrl: string, path: string, query?: Record<string, string>): string {
  const url = new URL(path.startsWith("/") ? path : `/${path}`, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`);
  // new URL com caminho absoluto descarta o caminho da base; refaz respeitando um prefixo.
  const basePath = new URL(baseUrl).pathname.replace(/\/$/, "");
  url.pathname = `${basePath}${path.startsWith("/") ? path : `/${path}`}`;
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  return url.toString();
}

export function passwordResetEmail(opts: { name: string; link: string; ttlMinutes: number }): RenderedEmail {
  return layout(
    "Redefinição de senha — FlexIA Hub",
    [
      `Olá, ${opts.name}.`,
      `Recebemos um pedido para redefinir a sua senha. O link vale por ${opts.ttlMinutes} minutos e só pode ser usado uma vez.`,
      "Se não foi você, ignore este email: sua senha continua a mesma.",
    ],
    { label: "Redefinir senha", url: opts.link }
  );
}

export function notificationEmail(opts: { name: string; title: string; body?: string | null; link?: string | null }): RenderedEmail {
  return layout(
    opts.title,
    [`Olá, ${opts.name}.`, ...(opts.body ? [opts.body] : []), "Você recebe este aviso por email porque está ativado nas suas preferências de notificação."],
    opts.link ? { label: "Abrir no Hub", url: opts.link } : undefined
  );
}
