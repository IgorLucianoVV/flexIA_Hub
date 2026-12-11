import type { Request, Response } from "express";
import { config } from "../../config";
import { forbidden } from "../../lib/errors";

/**
 * Refresh token em cookie httpOnly (ADR 0001). Tudo aqui é no-op quando
 * AUTH_COOKIE_ENABLED está desligado.
 *
 * O cookie vale só para `/api/auth` (o navegador não o envia para as demais rotas) e é
 * `HttpOnly` (JavaScript não lê), `Secure` (em produção) e `SameSite`. O access token
 * continua indo no cabeçalho Authorization, então as rotas de negócio não são alvo de CSRF.
 * As duas rotas que aceitam o cookie (refresh e logout) exigem proteção CSRF extra.
 */
const MAX_AGE_MS = () => config.refreshTokenTtlDays * 24 * 60 * 60_000;

function baseOptions() {
  const c = config.authCookie;
  return {
    httpOnly: true,
    secure: c.secure,
    sameSite: c.sameSite,
    path: "/api/auth",
    ...(c.domain ? { domain: c.domain } : {}),
  } as const;
}

export function readRefreshCookie(req: Request): string | undefined {
  if (!config.authCookie.enabled) return undefined;
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === config.authCookie.name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim()) || undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export function setRefreshCookie(res: Response, refreshToken: string) {
  if (!config.authCookie.enabled) return;
  res.cookie(config.authCookie.name, refreshToken, { ...baseOptions(), maxAge: MAX_AGE_MS() });
}

export function clearRefreshCookie(res: Response) {
  if (!config.authCookie.enabled) return;
  res.clearCookie(config.authCookie.name, baseOptions());
}

/** O cliente pediu para NÃO receber o refresh token no corpo (já migrou para o cookie). */
function wantsCookieOnly(req: Request) {
  return req.headers["x-token-mode"] === "cookie";
}

/**
 * Monta a resposta de sessão: grava o cookie e decide se o refresh token também vai no corpo.
 * Sem o cookie ligado, devolve exatamente o formato antigo.
 */
export function sessionResponse<T extends { refreshToken: string }>(req: Request, res: Response, session: T) {
  if (!config.authCookie.enabled) return session;
  setRefreshCookie(res, session.refreshToken);
  if (!config.authCookie.refreshInBody || wantsCookieOnly(req)) {
    const { refreshToken: _omit, ...rest } = session;
    return rest;
  }
  return session;
}

/**
 * Proteção CSRF para quem usa o cookie: (1) exige o cabeçalho X-CSRF-Protection — um
 * formulário ou <img> de outro site não consegue enviá-lo, e uma requisição JS cross-origin
 * com ele dispara preflight, que só passa para origens de CORS_ORIGINS; (2) se houver
 * Origin, ele precisa estar em CORS_ORIGINS (quando a lista existe). Defesa em profundidade
 * sobre o SameSite do cookie.
 */
export function assertCsrfSafe(req: Request) {
  if (req.headers["x-csrf-protection"] !== "1") {
    throw forbidden("Cabeçalho X-CSRF-Protection: 1 é obrigatório quando a sessão vem do cookie.");
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && config.corsOrigins.length > 0 && !config.corsOrigins.includes(origin)) {
    throw forbidden("Origem não permitida.");
  }
}
