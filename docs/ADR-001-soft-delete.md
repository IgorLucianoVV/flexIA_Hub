# ADR-001 — Soft delete (exclusão recuperável)

**Status:** proposto (tarefa GFL-16) · **Migração:** `backend/migrations/013_soft_delete.sql`

## Contexto

Hoje apagar é definitivo: o `DELETE` leva junto, em cascata, respostas do fórum, fases e artefatos de ativação etc. O log de auditoria registra *o que* foi apagado, mas não permite desfazer. Num serviço usado por várias pessoas, um clique errado vira perda de dados.

## Decisão

### Quais entidades têm soft delete

| Entidade | Tabela | Filhos apagados junto (cascata lógica) |
|---|---|---|
| Cliente | `clients` | projetos de ativação, documentos do cliente |
| Item do Catálogo | `knowledge_items` | — (anexos e relações ficam ocultos pelo item) |
| Tópico do fórum | `forum_threads` | respostas |
| Resposta do fórum | `forum_replies` | — |
| Projeto de ativação | `activation_projects` | — (fases e artefatos ficam ocultos pelo projeto) |
| Documento do cliente | `client_documents` | — |

Continuam com **exclusão física**:

- **Anexos do Catálogo** (`knowledge_attachments`) e **dependências** (`knowledge_relations`): o anexo guarda bytes em disco (`UPLOADS_DIR`) e o texto extraído; manter "apagados" no disco e no índice só acumula lixo, e apagar um anexo é uma edição do item, não uma exclusão do item. Se o *item* for apagado, os anexos ficam intactos e voltam com ele.
- **Fases e artefatos**: só existem dentro de um projeto; seguem o projeto.
- **Dados derivados ou operacionais**: alertas, métricas, cache do ClickUp, histórico de health score, notificações, histórico do Assistente, sessões, templates, categorias do fórum. São recalculáveis, pertencem ao usuário ou não têm valor de recuperação.
- **Usuários**: já têm `is_active` (desativar ≠ apagar).

### Estratégia

1. **Colunas** `deleted_at TIMESTAMPTZ` (NULL = existe) e `deleted_by` (FK para `users`, `ON DELETE SET NULL`) em cada tabela da lista. Índice parcial `WHERE deleted_at IS NOT NULL` para a lixeira.
2. **Filtro padrão:** toda consulta da API e do `ai-service` (listagens, detalhe, busca global Ctrl+K, dashboard, health score, índice de RAG do Assistente) ignora linhas com `deleted_at` preenchido. Apagado responde **404** em qualquer rota por id, como se não existisse.
3. **Cascata lógica com marca comum:** ao apagar um pai, os filhos listados recebem **o mesmo `deleted_at`**. Restaurar o pai restaura só os filhos com aquele `deleted_at` exato — um documento apagado *antes* do cliente continua apagado depois de restaurar o cliente. Na lixeira aparecem apenas as raízes (um filho cuja marca é igual à do pai não é listado à parte).
4. **Restaurar exige pai vivo:** não se restaura uma resposta cujo tópico está apagado, nem um projeto/documento cujo cliente está apagado (409 com mensagem pedindo para restaurar o pai antes).
5. **Unicidade:** nenhuma das seis tabelas tem restrição `UNIQUE` sobre dados editáveis (só PKs), então não há conflito ao restaurar nem índices únicos parciais a manter. Quem adicionar uma `UNIQUE` nessas tabelas deve fazê-la `WHERE deleted_at IS NULL`.
6. **Referências de outras tabelas:** itens do catálogo e tópicos que apontam para um cliente apagado mostram o vínculo como vazio (o `JOIN` ignora o cliente apagado), mas o `client_id` é preservado — ao restaurar o cliente, o vínculo volta.
7. **Sincronização com o GitLab:** o sync localiza o item por `gitlab_project_id` *incluindo apagados*; atualiza os metadados, mas não o ressuscita nem cria duplicata.
8. **Auditoria:** exclusão e restauração publicam eventos de domínio (`*.deleted`, `*.restored`) e viram linhas do `audit_log` com quem, quando e o título do registro.
9. **API da lixeira (só admin):** `GET /api/admin/trash?type=&limit=&offset=` e `POST /api/admin/trash/:type/:id/restore`. Tipos: `cliente`, `catalogo`, `topico`, `resposta`, `ativacao`, `documento`.
10. **Quem pode apagar:** os mesmos papéis que já podiam apagar/editar cada entidade (autor ou admin no fórum; planejadores na ativação; admin e analista de ativação em clientes; admin e dev no catálogo). Como agora é recuperável, o catálogo, clientes e documentos ganham os endpoints `DELETE` que ainda não existiam.

### Retenção

Itens ficam na lixeira **sem prazo** nesta entrega; não há expurgo automático. A purga definitiva (`DELETE` físico de linhas com `deleted_at` antigo, incluindo apagar do disco os anexos do item) é uma tarefa futura — deve rodar como script/rotina administrativa com janela configurável (sugestão: 90 dias), nunca por endpoint de usuário.

## Consequências

- Toda consulta nova sobre as seis tabelas **precisa** do filtro `deleted_at IS NULL`. Os testes de `backend/tests/softDelete.test.ts` cobrem listagem, detalhe, busca, dashboard e restauração; o `ai-service` tem teste equivalente para o índice.
- O volume do banco só cresce até haver purga.
- `ON DELETE CASCADE` das chaves estrangeiras continua valendo para a exclusão física (usuários, purga futura).
