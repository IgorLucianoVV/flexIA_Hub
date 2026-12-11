import { QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";

/**
 * Cache de dados de servidor do Hub.
 *
 *  - staleTime 30 s: voltar a uma tela dentro desse prazo mostra o dado na hora, sem nova chamada;
 *    depois disso o dado aparece do cache e é revalidado em segundo plano.
 *  - revalidação ao voltar para a aba (refetchOnWindowFocus) fica ligada — é o padrão da biblioteca.
 *  - não repete requisição que falhou por erro do cliente (4xx): repetir 401/403/404 só atrasa a mensagem.
 */
export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
          return failureCount < 2;
        },
      },
    },
  });
}

/** Instância única do app. Os testes criam a sua própria com createQueryClient(). */
export const queryClient = createQueryClient();

/** Esquece tudo que veio do servidor (logout, sessão vencida, troca de usuário). */
export async function clearServerCache(client: QueryClient = queryClient) {
  await client.cancelQueries();
  client.clear();
}
