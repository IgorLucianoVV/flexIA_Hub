import json

import pytest
from fastapi.testclient import TestClient

import graph
import main
from conftest import SERVICE_TOKEN

AUTH = {"X-Service-Token": SERVICE_TOKEN}


@pytest.fixture
def client(seed):
    with TestClient(main.app) as test_client:
        yield test_client


def test_health_reporta_banco_e_indice(client):
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["ok"] is True
    assert body["checks"]["database"]["ok"] is True
    assert body["configured"] is False  # sem ANTHROPIC_API_KEY nos testes


def test_ask_e_reindex_exigem_o_token_de_servico(client):
    assert client.post("/ask", json={"question": "oi"}).status_code == 401
    assert client.post("/ask", json={"question": "oi"}, headers={"X-Service-Token": "errado"}).status_code == 401
    assert client.post("/reindex").status_code == 401


def test_reindex_devolve_o_resumo_da_sincronizacao(client):
    res = client.post("/reindex", params={"full": True}, headers=AUTH)
    assert res.status_code == 200
    body = res.json()
    assert body["mode"] == "completo"
    assert body["by_type"]["cliente"] == 2


def test_ask_sem_chave_da_anthropic_devolve_os_trechos_recuperados(client):
    client.post("/reindex", params={"full": True}, headers=AUTH)
    res = client.post("/ask", json={"question": "o que temos sobre integração pix?"}, headers=AUTH)
    assert res.status_code == 200
    body = res.json()
    assert body["ai_configured"] is False
    assert "Integração PIX Libercard" in body["answer"]
    assert any(c["label"] == "Integração PIX Libercard" for c in body["citations"])
    # sinais estratégicos (cliente em risco) entram mesmo sem terem sido "buscados"
    assert any(c["label"] == "CREA" for c in body["citations"])


def test_ask_valida_a_entrada(client):
    assert client.post("/ask", json={"question": ""}, headers=AUTH).status_code == 422
    assert client.post("/ask", json={}, headers=AUTH).status_code == 422


def test_pergunta_de_continuacao_carrega_o_assunto_anterior():
    history = [{"question": "Como está o projeto de ativação do CREA?", "answer": "Está atrasado."}]
    assert graph.build_search_query("e o prazo dele?", history) == "Como está o projeto de ativação do CREA? e o prazo dele?"
    # pergunta longa e completa não é misturada com a anterior
    long_question = "Quais itens do catálogo dependem do conector Watson Assistant hoje?"
    assert graph.build_search_query(long_question, history) == long_question
    assert graph.build_search_query("e o prazo dele?", []) == "e o prazo dele?"


# ---------------------------------------------------------------------------
# /ask/stream (SSE)
# ---------------------------------------------------------------------------
def parse_sse(raw: str):
    events = []
    for block in raw.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n") if ": " in line)
        events.append((lines["event"], json.loads(lines["data"])))
    return events


class FakeChunk:
    def __init__(self, content):
        self.content = content


class FakeRouter:
    def invoke(self, _messages):
        return FakeChunk('{"sources": ["clientes"]}')


class FakeSynthesis:
    def __init__(self, pieces, fail_after=None):
        self.pieces = pieces
        self.fail_after = fail_after

    def stream(self, _messages):
        for index, piece in enumerate(self.pieces):
            if self.fail_after is not None and index == self.fail_after:
                raise RuntimeError("provedor caiu")
            yield FakeChunk(piece)


def use_fake_provider(monkeypatch, synthesis):
    # Recuperação fixa: estes testes cobrem o streaming do provedor, não o RAG.
    chunk = {"source_type": "cliente", "source_id": "1", "title": "CREA", "path": "/clientes/1", "score": 0.9, "match": "ambos"}
    monkeypatch.setattr(graph.rag, "search", lambda *a, **k: [chunk])
    monkeypatch.setattr(graph.db, "strategic_signals", lambda: {"clients_at_risk": []})
    monkeypatch.setattr(graph, "is_configured", lambda: True)
    monkeypatch.setattr(graph, "_router_llm", lambda: FakeRouter())
    monkeypatch.setattr(graph, "_synthesis_llm", lambda: synthesis)


def test_ask_stream_exige_o_token_de_servico(client):
    assert client.post("/ask/stream", json={"question": "oi"}).status_code == 401


def test_ask_stream_valida_a_entrada(client):
    assert client.post("/ask/stream", json={"question": ""}, headers=AUTH).status_code == 422


def test_ask_stream_sem_chave_emite_a_resposta_de_uma_vez(client):
    client.post("/reindex", params={"full": True}, headers=AUTH)
    res = client.post("/ask/stream", json={"question": "o que temos sobre integração pix?"}, headers=AUTH)
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("text/event-stream")
    events = parse_sse(res.text)
    assert [name for name, _ in events] == ["meta", "token", "done"]
    assert events[0][1]["ai_configured"] is False
    assert "Integração PIX Libercard" in events[1][1]["text"]
    # o payload final é o mesmo do /ask não-streaming
    expected = client.post("/ask", json={"question": "o que temos sobre integração pix?"}, headers=AUTH).json()
    assert events[2][1] == expected


def test_ask_stream_com_provedor_emite_tokens_e_evento_final(client, monkeypatch):
    use_fake_provider(monkeypatch, FakeSynthesis(["O CREA ", "está ", "em risco."]))
    client.post("/reindex", params={"full": True}, headers=AUTH)
    res = client.post("/ask/stream", json={"question": "quem está em risco?"}, headers=AUTH)
    events = parse_sse(res.text)
    assert [name for name, _ in events] == ["meta", "token", "token", "token", "done"]
    assert [d["text"] for n, d in events if n == "token"] == ["O CREA ", "está ", "em risco."]
    done = events[-1][1]
    assert done["answer"] == "O CREA está em risco."
    assert done["ai_configured"] is True
    assert done["sources_used"] == ["clientes"]
    assert any(c["label"] == "CREA" for c in done["citations"])


def test_ask_stream_erro_do_provedor_vira_evento_error(client, monkeypatch):
    use_fake_provider(monkeypatch, FakeSynthesis(["parcial ", "nunca chega"], fail_after=1))
    res = client.post("/ask/stream", json={"question": "quem está em risco?"}, headers=AUTH)
    assert res.status_code == 200
    names = [name for name, _ in parse_sse(res.text)]
    assert names == ["meta", "token", "error"]
    assert "done" not in names
