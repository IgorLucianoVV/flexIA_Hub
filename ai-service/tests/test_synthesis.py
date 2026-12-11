"""Caminho de síntese com chave: cliente do provedor mockado (sem rede, sem custo)."""
import dataclasses
import logging

import httpx
import pytest
from fastapi.testclient import TestClient
from langchain_core.messages import AIMessage

import graph
import main
from conftest import SERVICE_TOKEN

AUTH = {"X-Service-Token": SERVICE_TOKEN}
FAKE_KEY = "sk-ant-chave-ficticia-123"
CHUNKS = [
    {"source_type": "cliente", "source_id": "1", "title": "CREA", "path": "/clientes/1", "score": 0.9, "match": "ambos"}
]


class FakeLLM:
    def __init__(self, reply=None, error=None):
        self.reply, self.error = reply, error

    def invoke(self, messages):
        if self.error:
            raise self.error
        return AIMessage(content=self.reply)


@pytest.fixture
def com_chave(monkeypatch):
    monkeypatch.setattr(graph, "settings", dataclasses.replace(graph.settings, anthropic_api_key=FAKE_KEY))
    monkeypatch.setattr(graph.rag, "search", lambda *a, **k: CHUNKS)
    monkeypatch.setattr(graph.db, "strategic_signals", lambda: {"clients_at_risk": [], "open_alerts": []})
    graph._last_call.update(status=None, at=None, error_type=None)


def _llms(monkeypatch, router, synthesis):
    monkeypatch.setattr(graph, "_router_llm", lambda: router)
    monkeypatch.setattr(graph, "_synthesis_llm", lambda: synthesis)


def test_sucesso_usa_a_resposta_do_modelo(com_chave, monkeypatch):
    _llms(monkeypatch, FakeLLM('{"sources": ["clientes"]}'), FakeLLM("O CREA está em risco (cliente: CREA)."))
    out = graph.ask("como está o CREA?")
    assert out["answer"] == "O CREA está em risco (cliente: CREA)."
    assert out["synthesis"] == "ok"
    assert out["ai_configured"] is True
    assert out["sources_used"] == ["clientes"]
    assert graph.provider_status()["last_call"]["status"] == "ok"


@pytest.mark.parametrize(
    "erro",
    [
        httpx.ReadTimeout("timeout"),
        httpx.ConnectError("sem rede"),
        RuntimeError("429 rate_limit_error: limite de uso atingido"),
    ],
    ids=["timeout", "rede", "limite"],
)
def test_erro_do_provedor_cai_para_busca_sem_sintese(com_chave, monkeypatch, erro):
    _llms(monkeypatch, FakeLLM('{"sources": ["clientes"]}'), FakeLLM(error=erro))
    out = graph.ask("como está o CREA?")
    assert out["synthesis"] == "fallback_erro"
    assert "CREA" in out["answer"]  # os trechos recuperados continuam na resposta
    assert "sem síntese" in out["answer"]
    assert out["citations"]
    assert graph.provider_status()["last_call"]["error_type"] == type(erro).__name__


def test_resposta_vazia_tambem_cai_para_o_fallback(com_chave, monkeypatch):
    _llms(monkeypatch, FakeLLM('{"sources": ["clientes"]}'), FakeLLM("   "))
    assert graph.ask("oi")["synthesis"] == "fallback_erro"


def test_falha_no_roteamento_consulta_todas_as_fontes(com_chave, monkeypatch):
    _llms(monkeypatch, FakeLLM(error=httpx.ReadTimeout("t")), FakeLLM("ok"))
    out = graph.ask("como está o CREA?")
    assert out["sources_used"] == graph.ALL_SOURCES
    assert out["synthesis"] == "ok"


def test_sem_chave_nao_chama_o_provedor(monkeypatch):
    def boom():
        raise AssertionError("não deveria chamar o provedor sem chave")

    monkeypatch.setattr(graph, "_router_llm", boom)
    monkeypatch.setattr(graph, "_synthesis_llm", boom)
    monkeypatch.setattr(graph.rag, "search", lambda *a, **k: CHUNKS)
    monkeypatch.setattr(graph.db, "strategic_signals", lambda: {"clients_at_risk": []})
    out = graph.ask("como está o CREA?")
    assert out["synthesis"] == "sem_chave"
    assert out["ai_configured"] is False
    assert "não está configurado" in out["answer"]


def test_modelos_timeout_e_retry_vem_da_configuracao(monkeypatch):
    monkeypatch.setattr(
        graph,
        "settings",
        dataclasses.replace(
            graph.settings,
            anthropic_api_key=FAKE_KEY,
            router_model="modelo-roteador",
            synthesis_model="modelo-sintese",
            ai_timeout_seconds=7.0,
            ai_max_retries=4,
        ),
    )
    router, synthesis = graph._router_llm(), graph._synthesis_llm()
    assert (router.model, synthesis.model) == ("modelo-roteador", "modelo-sintese")
    for llm in (router, synthesis):
        assert llm.default_request_timeout == 7.0
        assert llm.max_retries == 4


def test_log_de_falha_nao_vaza_chave_nem_pergunta(com_chave, monkeypatch, caplog):
    segredo = "pergunta com dado sensível 000.000.000-00"
    erro = RuntimeError(f"401 invalid x-api-key {FAKE_KEY}; body={segredo}")
    _llms(monkeypatch, FakeLLM(error=erro), FakeLLM(error=erro))
    with caplog.at_level(logging.DEBUG):
        graph.ask(segredo)
    assert FAKE_KEY not in caplog.text
    assert segredo not in caplog.text


def test_health_indica_sintese_ativa_sem_expor_a_chave(com_chave, seed):
    with TestClient(main.app) as client:
        res = client.get("/health")
    body = res.json()
    assert body["configured"] is True
    assert body["synthesis"]["active"] is True
    assert body["synthesis"]["synthesis_model"]
    assert FAKE_KEY not in res.text


def test_health_sem_chave_marca_sintese_inativa(seed):
    with TestClient(main.app) as client:
        body = client.get("/health").json()
    assert body["synthesis"]["active"] is False


def test_ask_expoe_o_modo_de_sintese(com_chave, monkeypatch, seed):
    _llms(monkeypatch, FakeLLM('{"sources": ["clientes"]}'), FakeLLM("Resposta."))
    with TestClient(main.app) as client:
        body = client.post("/ask", json={"question": "oi"}, headers=AUTH).json()
    assert body["synthesis"] == "ok"
