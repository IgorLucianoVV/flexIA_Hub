# ADR 0001 — Refresh token em cookie httpOnly

- Status: aceito (backend implementado, atrás de feature flag; frontend migra em tarefa própria)
- Tarefa: GFL-19

## Contexto
Hoje o access token (JWT, 1h) e o refresh token (opaco, 30 dias, rotativo) ficam em `localStorage`. Qualquer XSS lê os dois; o refresh token roubado dá acesso por até 30 dias. A rotação com detecção de reuso mitiga, mas não impede o roubo.

## Decisão
**Migrar o refresh token para cookie `HttpOnly`.** O access token continua em memória do frontend e no cabeçalho `Authorization` (vida curta, o JS precisa dele).

Por quê vale: o refresh token é o segredo de vida longa; tirá-lo do alcance do JavaScript reduz o impacto de um XSS ao tempo de vida do access token (1h) enquanto a aba está aberta. O custo é CSRF nas duas rotas que aceitam o cookie, tratado abaixo. Como as rotas de negócio usam `Authorization: Bearer`, elas não são alvo de CSRF.

Alternativas descartadas: manter `localStorage` (exposição de 30 dias); cookie também para o access token (traria CSRF para todas as rotas).

## Implementação (backend)
- Cookie: `HttpOnly`, `Secure` (padrão em produção), `SameSite=Lax` (configurável), `Path=/api/auth` — só vai para as rotas de autenticação.
- Rotação, detecção de reuso e revogação da família permanecem iguais; refresh inválido limpa o cookie.
- CSRF (apenas quando o token vem do cookie, em `/refresh` e `/logout`): cabeçalho obrigatório `X-CSRF-Protection: 1` (força preflight de CORS) + `Origin`, se enviado, precisa estar em `CORS_ORIGINS`; soma-se ao `SameSite`.
- CORS: `credentials: true` quando o cookie está ligado; em produção a subida falha sem `CORS_ORIGINS` explícito (nunca reflete qualquer origem).
- Compatibilidade: tudo atrás de `AUTH_COOKIE_ENABLED` (padrão `false` = fluxo atual intacto). Com a flag ligada, o refresh token ainda vai no corpo (`AUTH_REFRESH_IN_BODY=true`) para o frontend atual; o frontend novo envia `X-Token-Mode: cookie` para não recebê-lo, e depois da migração desliga-se `AUTH_REFRESH_IN_BODY`.

## Plano de migração
1. Subir o backend com `AUTH_COOKIE_ENABLED=true` (frontend antigo segue funcionando).
2. Frontend: `fetch(..., { credentials: "include" })`, enviar `X-Token-Mode: cookie` e `X-CSRF-Protection: 1` em login/refresh/logout, guardar o access token só em memória e renovar via `/refresh` ao carregar a página.
3. Desligar `AUTH_REFRESH_IN_BODY`.
Frontend e API devem ficar no mesmo site (ou subdomínios com `AUTH_COOKIE_DOMAIN`); entre sites distintos use `SameSite=None` + `Secure`.

## Consequências
Sessão entre abas passa a depender do cookie (refresh no carregamento). Requer HTTPS em produção.
