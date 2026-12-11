import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { api } from "./api";

type ClientsParams = NonNullable<Parameters<typeof api.getClients>[0]>;
type KnowledgeParams = NonNullable<Parameters<typeof api.getKnowledge>[0]>;
type ThreadsParams = NonNullable<Parameters<typeof api.getForumThreads>[0]>;

/** Chaves de cache por recurso. Invalidar ["clients"] atinge a lista, os detalhes e o painel que os cita. */
export const keys = {
  dashboard: ["dashboard"] as const,
  clients: ["clients"] as const,
  clientList: (p: Omit<ClientsParams, "limit" | "offset">) => ["clients", "list", p] as const,
  knowledge: ["knowledge"] as const,
  knowledgeList: (p: Omit<KnowledgeParams, "limit" | "offset">) => ["knowledge", "list", p] as const,
  forum: ["forum"] as const,
  forumCategories: ["forum", "categories"] as const,
  forumThreadList: (p: Omit<ThreadsParams, "limit" | "offset">) => ["forum", "threads", p] as const,
  forumThread: (id: string) => ["forum", "thread", id] as const,
};

export function useDashboard() {
  return useQuery({ queryKey: keys.dashboard, queryFn: api.getDashboard, staleTime: 0 });
}

/**
 * Painel e listas têm staleTime 0: o cache aparece na hora (sem tela de "Carregando…") e é revalidado
 * em segundo plano a cada visita, porque telas ainda não migradas (Ativação, anexos do catálogo)
 * também alteram esses números.
 */
/** Lista paginada com "Carregar mais": cada página fica em cache junto com o filtro. */
export function useClientList(filters: Omit<ClientsParams, "limit" | "offset">, pageSize: number) {
  return useInfiniteQuery({
    queryKey: keys.clientList(filters),
    queryFn: ({ pageParam }) => api.getClients({ ...filters, limit: pageSize, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

export function useKnowledgeList(filters: Omit<KnowledgeParams, "limit" | "offset">, pageSize: number) {
  return useInfiniteQuery({
    queryKey: keys.knowledgeList(filters),
    queryFn: ({ pageParam }) => api.getKnowledge({ ...filters, limit: pageSize, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

/** Lista curta usada em seletores (modal de novo tópico). Compartilha cache com a lista de mesmo filtro. */
export function useClientOptions(enabled = true) {
  return useQuery({
    queryKey: ["clients", "options"],
    queryFn: () => api.getClients({ limit: 100, sort: "name" }),
    enabled,
  });
}

export function useKnowledgeOptions(enabled = true) {
  return useQuery({
    queryKey: ["knowledge", "options"],
    queryFn: () => api.getKnowledge({ limit: 100 }),
    enabled,
  });
}

export function useForumCategories() {
  return useQuery({ queryKey: keys.forumCategories, queryFn: api.getForumCategories });
}

export function useForumThreadList(filters: Omit<ThreadsParams, "limit" | "offset">, pageSize: number) {
  return useInfiniteQuery({
    queryKey: keys.forumThreadList(filters),
    queryFn: ({ pageParam }) => api.getForumThreads({ ...filters, limit: pageSize, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.items.length, 0);
      return loaded < last.total ? loaded : undefined;
    },
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
}

export function useForumThread(id: string | undefined) {
  return useQuery({
    queryKey: keys.forumThread(id ?? ""),
    queryFn: () => api.getForumThread(id!),
    enabled: !!id,
  });
}
