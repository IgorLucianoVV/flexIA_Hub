# Email no FlexIA Hub

O Hub envia email por uma abstração de provedor (`backend/src/modules/email/`). **Ainda não existe provedor real** (SMTP, SES…): a escolha depende do board. O ponto de extensão e as variáveis já estão prontos.

## Variáveis (`backend/.env`)

| Variável | Padrão | Descrição |
|---|---|---|
| `EMAIL_PROVIDER` | `none` | `none` = sem envio; `log` = escreve o email no log (dev); `memory` = guarda em memória (testes). Um provedor real entra aqui pelo nome com que for registrado. |
| `APP_BASE_URL` | `http://localhost:5173` | Endereço público do frontend; base dos links dos emails (aceita prefixo de caminho). **Obrigatória em produção** com provedor configurado. |
| `EMAIL_FROM` | `FlexIA Hub <nao-responda@flexia.local>` | Remetente, para uso do provedor real. |
| `EMAIL_WORKER_INTERVAL_MS` | `15000` | Intervalo do worker que esvazia a fila. |
| `EXPOSE_RESET_TOKEN` | `true` em dev, `false` em produção | Só vale com `EMAIL_PROVIDER=none`. Com provedor, o token **nunca** vai na resposta da API. |

## Como funciona

- **Fila (`email_outbox`)**: o envio é assíncrono. As rotas só enfileiram; um worker (`startEmailWorker`, iniciado em `server.ts`) envia. Falha → nova tentativa com backoff exponencial (30s, 60s, 2min…), até 5 tentativas, depois `failed`. `FOR UPDATE SKIP LOCKED` evita envio duplicado com várias instâncias. O corpo (que pode conter o link com o token de reset) é apagado assim que o email sai da fila (enviado ou falha definitiva).
- **Redefinição de senha**: com provedor, `POST /api/auth/forgot-password` responde sempre a mesma mensagem genérica e enfileira o email com o link `APP_BASE_URL/redefinir-senha?token=…` (válido 30 min, uso único). Sem provedor, vale o comportamento anterior (`EXPOSE_RESET_TOKEN`).
- **Notificações**: toda notificação in-app (`notifyUsers`) também gera email, exceto para quem desligou. O email de redefinição é transacional e não é afetado pelas preferências.
- **Preferências por usuário**: `GET/PUT /api/notifications/preferences` com `{ emailEnabled?: boolean, mutedTypes?: string[] }` (tipos válidos em `availableTypes`). Padrão: email ligado para todos os tipos.
- **Templates**: `templates.ts`, texto + HTML simples em pt-BR.

## Como plugar o provedor real

1. Crie uma classe que implemente `EmailProvider` (`name` e `send(message)`; lance erro para pedir nova tentativa).
2. Registre-a: `registerEmailProvider("smtp", () => new SmtpProvider())` em `provider.ts` (ou num módulo importado por `app.ts`), lendo credenciais de variáveis de ambiente novas em `config.ts` — nunca no código.
3. Defina `EMAIL_PROVIDER=smtp` e `APP_BASE_URL`.

## Testes

`backend/tests/email.test.ts` usa `InMemoryEmailProvider` (`setEmailProvider`) e chama `processOutbox()` direto.
