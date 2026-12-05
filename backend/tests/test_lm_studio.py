"""
CodeGuard AI - LM Studio Assistant Test Suite
=============================================
Tests LM Studio configuration, model availability checking, chat completions,
finding context enrichment, error handling (unreachable server, missing model, timeout),
and offline operation.
"""

import time
from unittest.mock import MagicMock, patch
import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.lm_studio_service import lm_studio_service, LMStudioService

client = TestClient(app)


def test_lm_studio_status_endpoint():
    """Verifies that status check reports LM Studio provider, model, and base URL."""
    with patch.object(lm_studio_service, "check_availability", return_value=(True, "LM Studio local model 'qwen2.5-coder-3b-instruct' is online and ready.")):
        res = client.get("/api/v1/assistant/status")
        assert res.status_code == 200
        data = res.json()
        assert data["provider"] == "lm_studio"
        assert data["model"] == "qwen2.5-coder-3b-instruct"
        assert data["available"] is True
        assert "base_url" in data
        assert "1234" in data["base_url"]


def test_lm_studio_check_availability_success():
    """Verifies availability check succeeds when model is loaded in LM Studio."""
    service = LMStudioService(base_url="http://127.0.0.1:1234/v1", model="qwen2.5-coder-3b-instruct")
    mock_models_response = httpx.Response(
        status_code=200,
        json={"data": [{"id": "qwen2.5-coder-3b-instruct"}, {"id": "nomic-embed"}]},
        request=httpx.Request("GET", "http://127.0.0.1:1234/v1/models"),
    )

    with patch("httpx.Client.get", return_value=mock_models_response):
        avail, msg = service.check_availability()
        assert avail is True
        assert "online and ready" in msg


def test_lm_studio_check_availability_model_missing():
    """Verifies availability check fails gracefully when model is not loaded."""
    service = LMStudioService(base_url="http://127.0.0.1:1234/v1", model="qwen2.5-coder-3b-instruct")
    mock_models_response = httpx.Response(
        status_code=200,
        json={"data": [{"id": "other-model-7b"}]},
        request=httpx.Request("GET", "http://127.0.0.1:1234/v1/models"),
    )

    with patch("httpx.Client.get", return_value=mock_models_response):
        avail, msg = service.check_availability()
        assert avail is False
        assert "not currently loaded" in msg


def test_lm_studio_check_availability_server_offline():
    """Verifies availability check fails gracefully when LM Studio local server is stopped."""
    service = LMStudioService(base_url="http://127.0.0.1:1234/v1", model="qwen2.5-coder-3b-instruct")

    with patch("httpx.Client.get", side_effect=httpx.ConnectError("Connection refused")):
        avail, msg = service.check_availability()
        assert avail is False
        assert "unreachable" in msg
        assert "LM Studio" in msg


def test_lm_studio_chat_success():
    """Verifies sending chat request through LM Studio provider with finding context."""
    ts = int(time.time() * 1000)
    email = f"lm_user_{ts}@codeguard.local"

    res = client.post("/api/v1/auth/register", json={
        "full_name": "LM Studio Reviewer",
        "email": email,
        "password": "Password123!"
    })
    token = res.cookies.get("codeguard_session")

    mock_qwen_reply = (
        "### Qwen 2.5 Coder Analysis: B608 (SQL Injection)\n\n"
        "The string interpolation allows arbitrary SQL commands to be executed.\n\n"
        "```python\n"
        "# Safe remediation with parameterized query:\n"
        "cursor.execute('SELECT * FROM users WHERE id = %s', (user_input_id,))\n"
        "```\n\n"
        "Always verify using CodeGuard static scanner after applying fixes."
    )

    with patch.object(lm_studio_service, "check_availability", return_value=(True, "Online")):
        with patch.object(lm_studio_service, "generate_chat_completion", return_value=mock_qwen_reply):
            chat_res = client.post(
                "/api/v1/assistant/chat",
                json={
                    "message": "Explain this vulnerability and how to fix it.",
                    "finding_context": {
                        "rule_id": "B608",
                        "tool": "bandit",
                        "severity": "MEDIUM",
                        "message": "Possible SQL injection vector through string-based query construction.",
                        "line": 6,
                        "code_snippet": "query = f'SELECT * FROM users WHERE id = {user_input_id}'"
                    },
                    "include_code": True
                },
                cookies={"codeguard_session": token}
            )

            assert chat_res.status_code == 200
            data = chat_res.json()
            assert data["sender"] == "assistant"
            assert "Qwen 2.5 Coder" in data["content"]
            assert data["is_ai"] is True


def test_lm_studio_chat_server_unreachable_returns_503():
    """Verifies that when LM Studio is stopped, chat returns HTTP 503 with troubleshooting guidance."""
    ts = int(time.time() * 1000)
    email = f"lm_offline_{ts}@codeguard.local"

    res = client.post("/api/v1/auth/register", json={
        "full_name": "Offline Tester",
        "email": email,
        "password": "Password123!"
    })
    token = res.cookies.get("codeguard_session")

    with patch.object(lm_studio_service, "check_availability", return_value=(False, "LM Studio is unreachable at http://127.0.0.1:1234/v1. Ensure LM Studio local server is running on port 1234.")):
        chat_res = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Can you review this code?"},
            cookies={"codeguard_session": token}
        )
        assert chat_res.status_code == 503
        assert "unreachable" in chat_res.json()["detail"].lower()


def test_lm_studio_chat_timeout_returns_502():
    """Verifies that an LM Studio request timeout maps to HTTP 502."""
    ts = int(time.time() * 1000)
    email = f"lm_timeout_{ts}@codeguard.local"

    res = client.post("/api/v1/auth/register", json={
        "full_name": "Timeout Tester",
        "email": email,
        "password": "Password123!"
    })
    token = res.cookies.get("codeguard_session")

    with patch.object(lm_studio_service, "check_availability", return_value=(True, "Ready")):
        with patch.object(lm_studio_service, "generate_chat_completion", side_effect=ValueError("LM Studio local inference timed out after 120 seconds.")):
            chat_res = client.post(
                "/api/v1/assistant/chat",
                json={"message": "Explain B105"},
                cookies={"codeguard_session": token}
            )
            assert chat_res.status_code == 502
            assert "timed out" in chat_res.json()["detail"].lower()


def test_lm_studio_explainer_integration():
    """Verifies that ai_explainer service routes through the local LM Studio provider."""
    from app.services.ai_explainer import ai_explainer

    with patch.object(lm_studio_service, "check_availability", return_value=(True, "Ready")):
        with patch.object(lm_studio_service, "generate_chat_completion", return_value="B608 is a SQL injection vulnerability."):
            explanation, is_ai = ai_explainer.explain(
                rule_id="B608",
                message="SQL Injection detected",
                code_snippet="query = f'SELECT * FROM users WHERE id = {user_id}'"
            )
            assert is_ai is True
            assert "SQL injection" in explanation
