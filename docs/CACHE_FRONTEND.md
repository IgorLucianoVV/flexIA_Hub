# Cache de dados no frontend (GFL-18)

## Escolha: TanStack Query v5
- Já entrega o que a tarefa pede sem código próprio: chaves por recurso, invalidação, revalidação ao voltar à aba, deduplicação de chamadas iguais e "mostrar o cache enquanto revalida".
- Paginação com "Carregar mais" vira `useInfiniteQuery`, sem o estado manual (`items`/`total`/`loadingMore`) que cada tela repetia.
- Alternativas descartadas: SWR (sem suporte tão direto a invalidação por prefixo de chave e a listas infinitas com mutações) e cache escrito à mão (reinventaria o que a biblioteca já testa).

## Onde fica
- `src/queryClient.ts` — configuração (staleTime 30 s, não repete erro 4xx) e `clearServerCache()`.
- `src/queries.ts` — chaves (`keys`) e hooks por recurso.
- `src/App.tsx` — `QueryClientProvider` por fora do `AuthProvider`.

## Chaves e invalidação
| Chave | Invalidada por |
|---|---|
| `["dashboard"]` | qualquer mudança em clientes, catálogo ou fórum; painel e listas usam `staleTime: 0` (aparecem do cache e revalidam a cada visita), porque telas ainda não migradas (Ativação, anexos) também alteram os números |
| `["clients", ...]` | novo cliente; alerta/documento/sync na visão 360 |
| `["knowledge", ...]` | sincronizar GitLab; revisar/editar/ligar item |
| `["forum", ...]` | novo tópico, resposta, edição, aceite, exclusão (tudo no `ForumThread`) |

## Segurança entre usuários
`clearServerCache()` (cancela requisições em andamento e esvazia o cache) roda no **logout**, no **login** e quando a **sessão expira** sem renovação. Teste em `src/queries.test.tsx`.
Limitação conhecida: logout feito em *outra aba* só limpa o cache dessa aba quando a próxima requisição falhar com 401.

## Migração
- Migrado: Painel, Clientes (lista), Catálogo (lista), Fórum (lista, categorias, tópico, seletores do novo tópico).
- Parcial (plano incremental): Cliente 360 e Item do catálogo continuam com estado local, mas já **invalidam** o cache compartilhado após cada mutação. Ativação, Admin e notificações seguem como estavam.
- Próximos passos: migrar Cliente 360 e Item do catálogo para `useQuery`/`useMutation`; depois Ativação e Admin.
