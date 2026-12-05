"""
CodeGuard AI - AI Assistant Rate Limiting & Error Handling Test Suite
=====================================================================
Comprehensive tests covering:
1. First AI request succeeds
2. Requests within allowed limit succeed
3. Requests exceeding limit return HTTP 429 with Retry-After header
4. Rejected requests do not extend the sliding window (the root cause bug)
5. Requests become available again after cooldown period
6. Independent per-user rate limit isolation
7. Expired user records cleanup
8. OpenAI HTTP 429 rate limit handled separately with upstream Retry-After
9. OpenAI quota / billing exhaustion errors handled distinctly
10. Database rollback of user message on downstream failure
"""

import time
from unittest.mock import patch
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.main import app
from app.api.assistant_routes import ai_rate_limiter, check_ai_rate_limit
from app.services.lm_studio_service import lm_studio_service

client = TestClient(app)


@pytest.fixture(autouse=True)
def clean_rate_limit_state():
    """Ensure clean rate-limiter state before and after each test."""
    ai_rate_limiter.reset()
    yield
    ai_rate_limiter.reset()


def _register_user(name: str) -> tuple[dict, str, int]:
    """Helper to register a user and return (cookies, token, user_id)."""
    ts = int(time.time() * 1000)
    email = f"{name.lower().replace(' ', '_')}_{ts}@codeguard.local"
    res = client.post("/api/v1/auth/register", json={
        "full_name": name,
        "email": email,
        "password": "Password123!"
    })
    assert res.status_code == 201
    user_id = res.json()["user"]["id"]
    token = res.cookies.get("codeguard_session")
    return {"codeguard_session": token}, token, user_id


def test_first_ai_request_succeeds():
    """Requirement 1: First AI request succeeds."""
    cookies, _, _ = _register_user("FirstReqUser")
    mock_ai_reply = "Bandit B608 flags SQL injection when strings are formatted into queries."

    with patch.object(lm_studio_service, "generate_chat_response", return_value=mock_ai_reply):
        res = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Explain B608"},
            cookies=cookies
        )
        assert res.status_code == 200
        data = res.json()
        assert data["content"] == mock_ai_reply
        assert data["is_ai"] is True


def test_requests_within_allowed_limit_succeed():
    """Requirement 2: Requests within the allowed limit succeed."""
    user_id = 1001

    limit = ai_rate_limiter.max_requests
    assert limit == 10

    for i in range(limit):
        allowed, retry_after, remaining = ai_rate_limiter.check(user_id)
        assert allowed is True
        assert retry_after == 0
        assert remaining == limit - (i + 1)


def test_requests_exceeding_limit_return_http_429():
    """Requirement 3: Requests exceeding the limit return HTTP 429 with Retry-After header."""
    user_id = 1002
    limit = ai_rate_limiter.max_requests

    # Fill up limit
    for _ in range(limit):
        ai_rate_limiter.check(user_id)

    # 11th request must raise HTTPException(429)
    with pytest.raises(HTTPException) as exc_info:
        check_ai_rate_limit(user_id)

    assert exc_info.value.status_code == 429
    assert "Rate limit exceeded" in exc_info.value.detail
    assert "headers" in dir(exc_info.value)
    assert "Retry-After" in exc_info.value.headers
    retry_after = int(exc_info.value.headers["Retry-After"])
    assert 0 < retry_after <= ai_rate_limiter.window_seconds


def test_rejected_requests_do_not_extend_sliding_window():
    """Requirement 4 (Root Cause): Repeated rejected requests do not extend cooldown."""
    user_id = 1003
    limit = ai_rate_limiter.max_requests
    window = ai_rate_limiter.window_seconds

    base_time = 1000.0

    # Simulate limit filled at base_time
    with patch("time.time", return_value=base_time):
        for _ in range(limit):
            ai_rate_limiter.check(user_id)

        # Confirm at limit
        allowed, retry_after, _ = ai_rate_limiter.check(user_id)
        assert allowed is False
        assert retry_after == window

    # Advance time to base_time + 30s (halfway through window)
    # User retries while still throttled
    with patch("time.time", return_value=base_time + 30.0):
        allowed, retry_after_mid, _ = ai_rate_limiter.check(user_id)
        assert allowed is False
        # Retry-After must be remaining time (~30s or 31s), NOT reset to 60s
        assert 29 <= retry_after_mid <= 31

    # Advance time to base_time + window + 1s (cooldown complete)
    # In the buggy implementation, retrying at 30s would have pushed expiration to base_time + 90s!
    with patch("time.time", return_value=base_time + window + 1.0):
        allowed, retry_after_after, remaining = ai_rate_limiter.check(user_id)
        assert allowed is True
        assert retry_after_after == 0


def test_requests_become_available_again_after_cooldown():
    """Requirement 4: Requests become available again after the cooldown window."""
    user_id = 1004
    base_time = 5000.0

    with patch("time.time", return_value=base_time):
        for _ in range(10):
            ai_rate_limiter.check(user_id)
        allowed, _, _ = ai_rate_limiter.check(user_id)
        assert allowed is False

    # After full window has elapsed
    with patch("time.time", return_value=base_time + 61.0):
        allowed, retry_after, remaining = ai_rate_limiter.check(user_id)
        assert allowed is True
        assert retry_after == 0
        assert remaining == 9


def test_two_different_users_have_independent_limits():
    """Requirement 5: Two different users have completely independent limits."""
    user_a = 2001
    user_b = 2002

    # User A exhausts their limit
    for _ in range(10):
        ai_rate_limiter.check(user_a)

    allowed_a, retry_a, _ = ai_rate_limiter.check(user_a)
    assert allowed_a is False

    # User B must be unaffected and allowed full quota
    for i in range(10):
        allowed_b, retry_b, rem_b = ai_rate_limiter.check(user_b)
        assert allowed_b is True
        assert rem_b == 10 - (i + 1)

    # Now User B is also at limit
    allowed_b_extra, _, _ = ai_rate_limiter.check(user_b)
    assert allowed_b_extra is False


def test_expired_counters_cleanup():
    """Requirement 6: Expired user counters are cleaned up from storage."""
    base_time = 10000.0

    with patch("time.time", return_value=base_time):
        ai_rate_limiter.check(3001)
        ai_rate_limiter.check(3002)
        assert 3001 in ai_rate_limiter._history
        assert 3002 in ai_rate_limiter._history

    # Fast forward past 2x window (150s)
    with patch("time.time", return_value=base_time + 150.0):
        # Check user 3003, which triggers _cleanup_expired
        ai_rate_limiter.check(3003)
        # Users 3001 and 3002 should have been purged from memory
        assert 3001 not in ai_rate_limiter._history
        assert 3002 not in ai_rate_limiter._history
        assert 3003 in ai_rate_limiter._history


def test_openai_rate_limit_handled_separately():
    """Requirement 7: Downstream rate limit message is handled appropriately."""
    cookies, _, _ = _register_user("RateLimitUser")

    with patch.object(lm_studio_service, "generate_chat_response", side_effect=ValueError("Rate limit exceeded. Please pause.")):
        res = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Explain SQLi"},
            cookies=cookies
        )
        assert res.status_code == 429
        data = res.json()
        assert "rate limit" in data["detail"].lower()


def test_openai_quota_error_displayed_correctly():
    """Requirement 8: Quota error messages are handled distinctly."""
    cookies, _, _ = _register_user("QuotaUser")

    with patch.object(lm_studio_service, "generate_chat_response", side_effect=ValueError("Model quota or token limit exceeded.")):
        res = client.post(
            "/api/v1/assistant/chat",
            json={"message": "Explain SQLi"},
            cookies=cookies
        )
        assert res.status_code == 429
        data = res.json()
        assert "quota" in data["detail"].lower()


def test_database_rollback_on_failed_request():
    """Verifies that an aborted or failed LM Studio call does not leave orphaned messages."""
    cookies, _, user_id = _register_user("RollbackUser")

    with patch.object(lm_studio_service, "generate_chat_response", side_effect=ValueError("Service unavailable")):
        res = client.post(
            "/api/v1/assistant/chat",
            json={"message": "This message should roll back on failure"},
            cookies=cookies
        )
        assert res.status_code in (502, 503)

    # Verify conversation list is empty (no orphaned conversations or messages persisted)
    convs_res = client.get("/api/v1/assistant/conversations", cookies=cookies)
    assert convs_res.status_code == 200
    assert len(convs_res.json()) == 0
