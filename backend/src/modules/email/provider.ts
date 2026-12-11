import { logger } from "../../lib/logger";

/** Mensagem pronta para envio. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Ponto de extensão para o envio de email. Um provedor real (SMTP, SES, SendGrid…) só
 * precisa implementar `send` — lançar erro significa "tente de novo depois" (a fila
 * cuida do retry).
 */
export interface EmailProvider {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

/** Desenvolvimento: escreve o email no log em vez de enviar. */
export class LogEmailProvider implements EmailProvider {
  readonly name = "log";
  async send(message: EmailMessage): Promise<void> {
    logger.info({ to: message.to, subject: message.subject }, `[email:log]\n${message.text}`);
  }
}

/** Testes: guarda as mensagens em memória para as asserções. */
export class InMemoryEmailProvider implements EmailProvider {
  readonly name = "memory";
  readonly sent: EmailMessage[] = [];
  /** Quantas próximas chamadas devem falhar (simula indisponibilidade do provedor). */
  failNext = 0;
  async send(message: EmailMessage): Promise<void> {
    if (this.failNext > 0) {
      this.failNext -= 1;
      throw new Error("falha simulada do provedor");
    }
    this.sent.push(message);
  }
  clear(): void {
    this.sent.length = 0;
    this.failNext = 0;
  }
}

type ProviderFactory = () => EmailProvider;

const factories = new Map<string, ProviderFactory>([
  ["log", () => new LogEmailProvider()],
  ["memory", () => new InMemoryEmailProvider()],
]);

/**
 * Registra um provedor novo (ex.: `registerEmailProvider("smtp", () => new SmtpProvider())`)
 * para ser escolhido por `EMAIL_PROVIDER=smtp`. O provedor real ainda não existe: depende
 * da escolha do board.
 */
export function registerEmailProvider(name: string, factory: ProviderFactory): void {
  factories.set(name, factory);
}

export function availableEmailProviders(): string[] {
  return ["none", ...factories.keys()];
}

let current: EmailProvider | null | undefined;

/** Provedor ativo, ou `null` quando não há nenhum (EMAIL_PROVIDER vazio ou "none"). */
export function getEmailProvider(name: string): EmailProvider | null {
  if (current !== undefined) return current;
  if (!name || name === "none") return (current = null);
  const factory = factories.get(name);
  if (!factory) {
    throw new Error(`EMAIL_PROVIDER="${name}" desconhecido. Opções: ${availableEmailProviders().join(", ")}.`);
  }
  return (current = factory());
}

/** Troca o provedor em tempo de execução (testes). `null` = sem provedor. */
export function setEmailProvider(provider: EmailProvider | null): void {
  current = provider;
}
