"""
CodeGuard AI v3.0 - CSRF Protection & Token Synchronization Test Suite
======================================================================
Verifies CSRF token acquisition, session binding, token rotation, expiration,
logout invalidation, untrusted origin rejection, and login/registration flows
under strict production CSRF enforcement.
"""

import time
from fastapi.testclient import TestClient
import pytest

from app.config import CSRF_COOKIE_NAME, SESSION_COOKIE_NAME
import app.database.session as db_session
from app.main import app
from app.services.csrf_service import generate_csrf_token, verify_csrf_token


@pytest.fixture
def strict_csrf_env(tmp_path, monkeypatch):
    """Configures an isolated DB and enables strict production CSRF enforcement."""
    test_db = tmp_path / "test_csrf.db"
    monkeypatch.setattr(db_session, "DATABASE_PATH", test_db)
    monkeypatch.setenv("CODEGUARD_STRICT_CSRF", "true")
    monkeypatch.setenv("CODEGUARD_CSRF_SECRET", "isolated-csrf-test-secret-v3")
    monkeypatch.setenv("CODEGUARD_TOTP_ENCRYPTION_KEY", "isolated-totp-test-secret-v3")
    db_session.init_db()
    return test_db


def test_1_login_with_valid_csrf_token(strict_csrf_env):
    """1. Login succeeds when preceded by /auth/csrf and sending matching X-CSRF-Token."""
    client = TestClient(app)
    csrf_res = client.get("/api/v1/auth/csrf")
    assert csrf_res.status_code == 200
    pre_token = csrf_res.json()["csrf_token"]
    assert client.cookies.get(CSRF_COOKIE_NAME) == pre_token

    # Register first
    reg_res = client.post(
        "/api/v1/auth/register",
        json={"full_name": "CSRF User", "email": "csrf_login@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": pre_token},
    )
    assert reg_res.status_code == 201
    rotated_after_reg = reg_res.headers.get("X-CSRF-Token")
    assert rotated_after_reg and rotated_after_reg != pre_token

    # Logout using rotated token
    logout_res = client.post(
        "/api/v1/auth/logout",
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": rotated_after_reg},
    )
    assert logout_res.status_code == 200

    # Fetch fresh pre-login CSRF token and log in
    csrf_res2 = client.get("/api/v1/auth/csrf")
    login_csrf = csrf_res2.json()["csrf_token"]
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "csrf_login@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": login_csrf},
    )
    assert login_res.status_code == 200
    assert SESSION_COOKIE_NAME in login_res.cookies
    rotated_after_login = login_res.headers.get("X-CSRF-Token")
    assert rotated_after_login and rotated_after_login != login_csrf


def test_2_login_without_csrf_token(strict_csrf_env):
    """2. Login without X-CSRF-Token is rejected with 403 Forbidden."""
    client = TestClient(app)
    res = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173"},
    )
    assert res.status_code == 403
    assert "csrf" in res.json()["detail"].lower()


def test_3_login_with_invalid_csrf_token(strict_csrf_env):
    """3. Login with forged or mismatched X-CSRF-Token is rejected with 403 Forbidden."""
    client = TestClient(app)
    client.get("/api/v1/auth/csrf")

    # Mismatched header vs cookie
    res_mismatch = client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": "forged.token.value"},
    )
    assert res_mismatch.status_code == 403

    # Forged cookie + forged header matching each other (fails HMAC verification)
    forged_client = TestClient(app)
    forged_client.cookies.set(CSRF_COOKIE_NAME, "fake.123456.badhmac")
    res_forged = forged_client.post(
        "/api/v1/auth/login",
        json={"email": "nobody@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": "fake.123456.badhmac"},
    )
    assert res_forged.status_code == 403


def test_4_registration_with_valid_csrf_token(strict_csrf_env):
    """4. Registration succeeds with valid CSRF cookie and X-CSRF-Token header."""
    client = TestClient(app)
    token = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    res = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Valid Reg", "email": "valid_reg@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": token},
    )
    assert res.status_code == 201
    assert res.json()["user"]["email"] == "valid_reg@test.local"
    assert SESSION_COOKIE_NAME in res.cookies


def test_5_registration_without_csrf_token(strict_csrf_env):
    """5. Registration without X-CSRF-Token is rejected with 403 Forbidden."""
    client = TestClient(app)
    res = client.post(
        "/api/v1/auth/register",
        json={"full_name": "No Csrf", "email": "no_csrf@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173"},
    )
    assert res.status_code == 403
    assert "csrf" in res.json()["detail"].lower()


def test_6_expired_and_rotated_csrf_tokens(strict_csrf_env):
    """6. Expired CSRF tokens and superseded rotated CSRF tokens are rejected."""
    # Expired signed token unit & middleware check
    expired_token = generate_csrf_token(binding="anon", issued_at=int(time.time()) - 7200)
    assert verify_csrf_token(expired_token, expected_binding="anon", max_age_seconds=3600) is False

    client = TestClient(app)
    client.cookies.set(CSRF_COOKIE_NAME, expired_token)
    expired_res = client.post(
        "/api/v1/auth/login",
        json={"email": "any@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": expired_token},
    )
    assert expired_res.status_code == 403

    # Rotated token invalidates previous token on authenticated session
    auth_client = TestClient(app)
    init_token = auth_client.get("/api/v1/auth/csrf").json()["csrf_token"]
    reg = auth_client.post(
        "/api/v1/auth/register",
        json={"full_name": "Rotate User", "email": "rotate@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": init_token},
    )
    assert reg.status_code == 201
    session_token_1 = reg.headers.get("X-CSRF-Token")
    assert session_token_1

    # Rotate CSRF token via /auth/csrf?refresh=true
    rot_res = auth_client.get("/api/v1/auth/csrf?refresh=true")
    assert rot_res.status_code == 200
    session_token_2 = rot_res.json()["csrf_token"]
    assert session_token_2 != session_token_1

    # Old token_1 must be rejected even if placed back in cookie + header
    auth_client.cookies.set(CSRF_COOKIE_NAME, session_token_1)
    stale_put = auth_client.put(
        "/api/v1/auth/theme",
        json={"theme_preference": "dark"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": session_token_1},
    )
    assert stale_put.status_code == 403

    # New token_2 succeeds
    auth_client.cookies.set(CSRF_COOKIE_NAME, session_token_2)
    fresh_put = auth_client.put(
        "/api/v1/auth/theme",
        json={"theme_preference": "dark"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": session_token_2},
    )
    assert fresh_put.status_code == 200


def test_7_logout_and_session_invalidation_plus_stale_v22_cookie_recovery(strict_csrf_env):
    """
    7. Logout invalidates session and clears cookies; stale pre-existing session cookies
    without CSRF are cleaned up by /auth/csrf so login succeeds cleanly afterward.
    """
    client = TestClient(app)
    pre_token = client.get("/api/v1/auth/csrf").json()["csrf_token"]
    reg = client.post(
        "/api/v1/auth/register",
        json={"full_name": "Logout User", "email": "logout_csrf@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": pre_token},
    )
    assert reg.status_code == 201
    csrf_tok = reg.headers.get("X-CSRF-Token")

    # Logout without CSRF fails
    assert client.post("/api/v1/auth/logout", headers={"Origin": "http://localhost:5173"}).status_code == 403

    # Logout with valid CSRF succeeds and invalidates session
    out_res = client.post(
        "/api/v1/auth/logout",
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_tok},
    )
    assert out_res.status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401

    # Simulate stale legacy v2.2 session cookie with NO CSRF cookie
    stale_client = TestClient(app)
    stale_client.cookies.set(SESSION_COOKIE_NAME, "legacy-expired-session-id")
    # Calling /auth/csrf cleans up stale cookie and returns valid pre-login CSRF token
    sync_res = stale_client.get("/api/v1/auth/csrf")
    assert sync_res.status_code == 200
    fresh_csrf = sync_res.json()["csrf_token"]
    # Clear deleted cookie from TestClient jar as browser would on Max-Age=0
    if SESSION_COOKIE_NAME in stale_client.cookies:
        stale_client.cookies.delete(SESSION_COOKIE_NAME)

    login_after_stale = stale_client.post(
        "/api/v1/auth/login",
        json={"email": "logout_csrf@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": fresh_csrf},
    )
    assert login_after_stale.status_code == 200


def test_8_untrusted_origin_rejected(strict_csrf_env):
    """8. State-changing requests from untrusted Origin or Referer are rejected with 403."""
    client = TestClient(app)
    token = client.get("/api/v1/auth/csrf").json()["csrf_token"]

    bad_origin = client.post(
        "/api/v1/auth/login",
        json={"email": "any@test.local", "password": "StrongPassword123!"},
        headers={"Origin": "https://evil-phishing.example", "X-CSRF-Token": token},
    )
    assert bad_origin.status_code == 403
    assert "origin" in bad_origin.json()["detail"].lower()

    bad_referer = client.post(
        "/api/v1/auth/login",
        json={"email": "any@test.local", "password": "StrongPassword123!"},
        headers={"Referer": "https://evil-phishing.example/form.html", "X-CSRF-Token": token},
    )
    assert bad_referer.status_code == 403
    assert "referer" in bad_referer.json()["detail"].lower()
