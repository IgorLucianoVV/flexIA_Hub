/**
 * Sessão no navegador (ADR 0001, GFL-19/GFL-20).
 *
 *  - access token: curto (1h), fica SÓ em memória e vai no cabeçalho de cada requisição.
 *    Ao recarregar a página ou abrir outra aba, ele é recuperado com uma renovação silenciosa;
 *  - refresh token: longo, vive em cookie httpOnly gerenciado pelo servidor — o JavaScript
 *    nunca o lê nem o guarda. Por isso um XSS não consegue roubar a sessão de 30 dias.
 *
 * Entre abas, só circula um aviso sem segredo (logout) pelo evento `storage`.
 */
const LEGACY_KEYS = ["flexia_hub_token", "flexia_hub_refresh_token"];
const LOGOUT_KEY = "flexia_hub_logout_at";

type Listener = () => void;
const expiredListeners = new Set<Listener>();
const loggedOutElsewhereListeners = new Set<Listener>();

let accessToken: string | null = null;

/** Apaga tokens que versões antigas deixaram em localStorage (a pessoa só precisa entrar de novo). */
function removeLegacyTokens() {
  try {
    LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* armazenamento bloqueado: nada a limpar */
  }
}
removeLegacyTokens();

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== LOGOUT_KEY || !event.newValue) return;
    // Outra aba saiu: o cookie já foi apagado pelo servidor; aqui só esquecemos o access token.
    accessToken = null;
    loggedOutElsewhereListeners.forEach((listener) => listener());
  });
}

export const session = {
  getAccessToken: () => accessToken,

  set(tokens: { token: string }) {
    accessToken = tokens.token;
  },

  /** Esquece a sessão desta aba (não avisa as outras). */
  clear() {
    accessToken = null;
  },

  /** Esquece a sessão e avisa as outras abas abertas para saírem também. */
  broadcastLogout() {
    accessToken = null;
    try {
      localStorage.setItem(LOGOUT_KEY, String(Date.now()));
    } catch {
      /* sem armazenamento: as outras abas descobrem na próxima renovação */
    }
  },

  /** Avisa quem estiver ouvindo (o AuthContext) que a sessão acabou e não pôde ser renovada. */
  notifyExpired() {
    expiredListeners.forEach((listener) => listener());
  },

  onExpired(listener: Listener): () => void {
    expiredListeners.add(listener);
    return () => expiredListeners.delete(listener);
  },

  /** Outra aba fez logout. */
  onLoggedOutElsewhere(listener: Listener): () => void {
    loggedOutElsewhereListeners.add(listener);
    return () => loggedOutElsewhereListeners.delete(listener);
  },
};
