# FlexIA Hub — AI Service

Serviço Python (FastAPI + LangGraph) do Assistente de IA: recupera, por busca híbrida (RAG),
os trechos relevantes de toda a plataforma e sintetiza a resposta.

Este serviço é chamado **apenas pelo backend** — nunca direto pelo navegador.

## Como funciona

Grafo LangGraph com 3 nós:

1. **route** — um modelo rápido (`claude-haiku-5-5` por padrão) decide quais categorias
   (clientes, catálogo, ativação, fórum) são relevantes para a pergunta.
2. **retrieve** — busca híbrida nas categorias escolhidas (ver abaixo), e sempre inclui
   sinais estratégicos independentes da pergunta (clientes em risco, alertas abertos).
3. **synthesize** — um modelo mais capaz (`claude-sonnet-5-5` por padrão) redige a resposta
   citando as fontes, levando em conta as últimas trocas da conversa.

Sem `ANTHROPIC_API_KEY`, as etapas 1 e 2 funcionam normalmente (sem LLM) e a etapa 3 lista
os trechos recuperados, agrupados por tipo, com a similaridade e o caminho pelo qual cada um
foi encontrado.

### Chave de IA e degradação

- `ANTHROPIC_API_KEY` é lida só do ambiente (`config.py`); nunca é registrada em log nem
  devolvida por nenhum endpoint. Modelos: `AI_ROUTER_MODEL` e `AI_SYNTHESIS_MODEL`.
- Cada chamada ao provedor tem timeout (`AI_TIMEOUT_SECONDS`, padrão 30) e novas tentativas
  com backoff do SDK (`AI_MAX_RETRIES`, padrão 2) para erro transitório (rede, 429, 5xx).
- Se a síntese ainda falhar (erro, limite de uso, timeout, resposta vazia), a pergunta **não
  falha**: a resposta traz os trechos da busca com um aviso, e `/ask` devolve
  `synthesis: "fallback_erro"`. Se o roteamento falhar, todas as categorias são consultadas.
  Valores de `synthesis`: `ok`, `sem_chave`, `fallback_erro`.
- Logs de falha registram só o nome da classe do erro — nem a mensagem do provedor, nem a
  pergunta, nem o prompt (podem conter dados de cliente).
- `GET /health` traz `synthesis`: `active` (há chave), modelos, timeout/retries e `last_call`
  (`status` ok/erro, horário, classe do erro) — sem a chave. `configured` segue como antes.

Testes (`tests/test_synthesis.py`) usam um cliente do provedor falso: sucesso, erro, timeout,
limite, resposta vazia, ausência de chave e não-vazamento da chave/pergunta nos logs. O
primeiro teste com chave real continua recomendado ao configurá-la (uma pergunta no Assistente
e conferir `/health` → `synthesis.last_call.status == "ok"`).

## Busca híbrida (`rag.py`)

Cada chunk fica em `rag_chunks` com um vetor denso (pgvector, índice HNSW) e um `tsvector`
em português sem acento (índice GIN; título com peso maior que o corpo). Uma pergunta:

1. vira um vetor e busca os 20 vizinhos mais próximos por cosseno (descartando os sem
   semelhança real);
2. tem seus termos ponderados por raridade (IDF) — termos presentes em mais de 40% do índice
   são ignorados — e busca os 20 chunks com maior soma de pesos;
3. as duas listas são fundidas por Reciprocal Rank Fusion (`Σ 1/(60 + posição)`), com um
   terceiro voto proporcional a quantos termos da pergunta estão no título do chunk.

Fontes indexadas: clientes (com a composição do health score), catálogo (com dependências e
descontinuação), anexos do catálogo (documentação em Markdown, diagramas Mermaid, árvores de
diálogo achatadas em "opção X leva a Y", texto extraído de PDFs e arquivos de texto, links),
projetos de ativação (com artefatos em aberto e prazos), tópicos e respostas do fórum,
documentos, alertas abertos, métricas e tasks do ClickUp.

Anexos longos viram vários chunks de ~1.200 caracteres (cortados em parágrafo, com 150 de
sobreposição, até 60 por anexo), cada um com o nome do item e do anexo no começo — assim a
busca acha o trecho certo de um runbook grande e a citação abre o anexo exato.

Os embeddings são TF-IDF + SVD truncado, calculados localmente — sem API paga e sem baixar
modelo. Para trocar por embeddings neurais, só `_fit` e `_transform` mudam.

## Índice incremental e sem estado

- `POST /reindex` compara o hash de cada chunk com o banco e reprocessa só o que mudou;
  `?full=true` reajusta o modelo e reindexa tudo.
- O backend chama `/reindex` sozinho (com debounce) quando o conteúdo da plataforma muda.
- O modelo ajustado é reajustado do zero quando as mudanças acumuladas passam de
  `RAG_REFIT_THRESHOLD` (30%) do índice.
- O modelo fica na tabela `rag_index_state`, não em disco: o serviço pode reiniciar ou ter
  réplicas sem perder nem divergir o índice.
- Na subida, se o índice estiver vazio, ele é construído em segundo plano.

## Rodando localmente

```bash
python3 -m venv venv
source venv/bin/activate   # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env       # DATABASE_URL, SERVICE_TOKEN e, se tiver, ANTHROPIC_API_KEY
python main.py             # http://localhost:8000
```

O banco precisa estar com as migrações do backend aplicadas (`cd backend && npm run migrate`).

## Testes

```bash
pip install -r requirements-dev.txt
python -m pytest
```

Rodam contra um PostgreSQL de verdade, num banco próprio (`flexia_hub_ai_test`) recriado a
cada execução com as migrações de `backend/migrations`.

## Endpoints

- `GET /health` — `{ ok, configured, checks.database, index }` (503 se o banco não responde)
- `POST /ask` — `{ question, history? }` → `{ answer, sources_used, citations, ai_configured }`
- `POST /reindex?full=false` — `{ mode, chunks_indexed, updated, removed, by_type, ... }`

`/ask` e `/reindex` exigem o cabeçalho `X-Service-Token` quando `SERVICE_TOKEN` está
definido (obrigatório com `APP_ENV=production`).
