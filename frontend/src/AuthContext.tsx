import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import type { User } from "./types";
import { api, refreshSession } from "./api";
import { session } from "./session";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (tokens: { token: string }, user: User) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Ao abrir o app o access token (só em memória) não existe: tenta recuperá-lo com o cookie
  // de sessão. Sem cookie válido, a renovação falha e a pessoa vai para o login.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (await refreshSession()) setUser(await api.me());
      } catch {
        session.clear();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // A sessão acabou e não pôde ser renovada (refresh token expirado ou revogado).
  useEffect(() => session.onExpired(() => setUser(null)), []);
  // Logout em outra aba.
  useEffect(() => session.onLoggedOutElsewhere(() => setUser(null)), []);

  const login = useCallback((tokens: { token: string }, newUser: User) => {
    session.set(tokens);
    setUser(newUser);
  }, []);

  const logout = useCallback(() => {
    // Revoga a sessão no servidor (que também apaga o cookie); mesmo que a chamada falhe,
    // esta aba esquece o token e as outras abas são avisadas.
    api.logout().catch(() => undefined);
    session.broadcastLogout();
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, loading, login, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth precisa estar dentro de <AuthProvider>");
  return ctx;
}
