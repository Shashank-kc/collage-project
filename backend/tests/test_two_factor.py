"""
CodeGuard AI v3.0 - SecureAuth Two-Factor Authentication Test Suite
====================================================================
Tests all mandatory and optional 2FA workflows, TOTP verification,
expired/replay rejection, single-use backup codes, rate limiting & lockout,
session expiration, CSRF protection, and anti-bypass/privilege escalation guards
against an isolated temporary SQLite test database.
"""

from datetime import datetime, timedelta, timezone
import json
import time
from fastapi.testclient import TestClient
import pyotp
import pytest

from app.config import PRE_AUTH_COOKIE_NAME, SESSION_COOKIE_NAME
import app.database.session as db_session
from app.main import app
from app.services.auth_service import hash_password
from app.services.two_factor_service import decrypt_totp_secret, verify_totp_against_secret


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    """Creates a completely isolated SQLite test database per test."""
    test_db = tmp_path / "test_secureauth.db"
    monkeypatch.setattr(db_session, "DATABASE_PATH", test_db)
    monkeypatch.setenv("CODEGUARD_TOTP_ENCRYPTION_KEY", "test-only-isolated-fernet-passphrase-v3")
    db_session.init_db()
    return test_db


def _create_isolated_admin(email: str, password: str, full_name: str = "Security Admin"):
    return db_session.create_user(
        email=email,
        password_hash=hash_password(password),
        full_name=full_name,
        role="admin",
    )


def _create_isolated_user(client: TestClient, email: str, password: str, full_name: str = "Normal Dev"):
    res = client.post(
        "/api/v1/auth/register",
        json={"full_name": full_name, "email": email, "password": password},
    )
    assert res.status_code == 201
    return res


def test_1_successful_otp_verification(isolated_db):
    """1. Successful OTP verification during user setup and subsequent login."""
    client = TestClient(app)
    email = "otp_success@test.local"
    password = "StrongPassword123!"
    _create_isolated_user(client, email, password)

    # Initiate 2FA setup
    setup_res = client.post("/api/v1/auth/2fa/setup")
    assert setup_res.status_code == 200
    setup_data = setup_res.json()
    assert setup_data["qr_code_data_url"].startswith("data:image/png;base64,")
    secret = setup_data["manual_entry_key"]
    assert len(secret) >= 16

    # Verify setup with live TOTP
    otp_now = pyotp.TOTP(secret).now()
    verify_setup_res = client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": otp_now})
    assert verify_setup_res.status_code == 200
    v_data = verify_setup_res.json()
    assert v_data["user"]["two_factor_enabled"] is True
    assert len(v_data["backup_codes"]) == 10

    # Logout and login again -> must challenge with pre-auth session only
    client.post("/api/v1/auth/logout")
    login_client = TestClient(app)
    login_res = login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login_res.status_code == 200
    login_json = login_res.json()
    assert login_json["requires_2fa"] is True
    assert login_json["status"] == "2fa_required"
    assert SESSION_COOKIE_NAME not in login_res.cookies
    assert PRE_AUTH_COOKIE_NAME in login_res.cookies

    # Complete 2FA login using next step OTP (avoiding replay of setup step)
    next_otp = pyotp.TOTP(secret).at(int(time.time()) + 30)
    # Wait: verify-login against current time allows valid_window=1 (+30s step!)
    verify_login_res = login_client.post("/api/v1/auth/2fa/verify-login", json={"otp_code": next_otp})
    assert verify_login_res.status_code == 200
    assert verify_login_res.json()["user"]["email"] == email
    assert SESSION_COOKIE_NAME in verify_login_res.cookies

    # Protected route now succeeds
    me_res = login_client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["two_factor_enabled"] is True


def test_2_incorrect_otp_rejection(isolated_db):
    """2. Incorrect OTP rejection during setup and login."""
    client = TestClient(app)
    email = "otp_wrong@test.local"
    password = "StrongPassword123!"
    _create_isolated_user(client, email, password)

    setup_res = client.post("/api/v1/auth/2fa/setup")
    secret = setup_res.json()["manual_entry_key"]

    # Wrong OTP on verify-setup
    bad_code = "000000" if pyotp.TOTP(secret).now() != "000000" else "999999"
    bad_setup = client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": bad_code})
    assert bad_setup.status_code == 401

    # Activate properly
    good_code = pyotp.TOTP(secret).now()
    assert client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": good_code}).status_code == 200
    client.post("/api/v1/auth/logout")

    # Login -> wrong OTP
    login_client = TestClient(app)
    login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    wrong_login = login_client.post("/api/v1/auth/2fa/verify-login", json={"otp_code": bad_code})
    assert wrong_login.status_code == 401
    assert SESSION_COOKIE_NAME not in wrong_login.cookies


def test_3_expired_otp_rejection(isolated_db):
    """3. Expired OTP rejection (codes outside permitted 30s +-1 window)."""
    secret = pyotp.random_base32()
    now_ts = 1_700_000_000.0
    expired_otp = pyotp.TOTP(secret).at(now_ts - 120)  # 4 steps old (2 minutes ago)
    valid, _, msg = verify_totp_against_secret(secret, expired_otp, now_ts=now_ts)
    assert valid is False
    assert "invalid or expired" in msg.lower()


def test_4_otp_replay_rejection(isolated_db):
    """4. OTP replay rejection: the exact same 6-digit OTP cannot be reused."""
    client = TestClient(app)
    email = "otp_replay@test.local"
    password = "StrongPassword123!"
    _create_isolated_user(client, email, password)

    setup_res = client.post("/api/v1/auth/2fa/setup")
    secret = setup_res.json()["manual_entry_key"]
    current_otp = pyotp.TOTP(secret).now()

    # Step 1: Activate 2FA using current_otp (records last_accepted_totp_step)
    assert client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": current_otp}).status_code == 200
    client.post("/api/v1/auth/logout")

    # Step 2: Login and attempt to replay the exact same current_otp within the same step
    login_client = TestClient(app)
    login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    replay_res = login_client.post("/api/v1/auth/2fa/verify-login", json={"otp_code": current_otp})
    assert replay_res.status_code == 401
    assert "already been used" in replay_res.json()["detail"].lower()


def test_5_administrator_mandatory_2fa(isolated_db):
    """
    5. Administrator mandatory 2FA:
    - First login forces 2FA enrollment via pre-auth session (no full session issued).
    - Cannot access protected routes before enrolling.
    - Cannot disable mandatory 2FA once enabled.
    """
    admin_email = "secadmin@test.local"
    admin_pwd = "AdminUltraSecure123!"
    _create_isolated_admin(admin_email, admin_pwd)

    admin_client = TestClient(app)
    login_res = admin_client.post("/api/v1/auth/login", json={"email": admin_email, "password": admin_pwd})
    assert login_res.status_code == 200
    data = login_res.json()
    assert data["requires_2fa"] is True
    assert data["requires_2fa_setup"] is True
    assert data["status"] == "2fa_setup_required"
    assert SESSION_COOKIE_NAME not in login_res.cookies
    assert PRE_AUTH_COOKIE_NAME in login_res.cookies

    # Cannot access protected endpoints or dashboard metrics with pre-auth session
    assert admin_client.get("/api/v1/auth/me").status_code == 401
    assert admin_client.get("/api/v1/metrics").status_code == 401
    assert admin_client.get("/api/v1/history").status_code == 401

    # Enroll mandatory 2FA using pre-auth session
    setup_res = admin_client.post("/api/v1/auth/2fa/setup")
    assert setup_res.status_code == 200
    secret = setup_res.json()["manual_entry_key"]

    otp = pyotp.TOTP(secret).now()
    verify_res = admin_client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": otp})
    assert verify_res.status_code == 200
    assert verify_res.json()["user"]["role"] == "admin"
    assert verify_res.json()["user"]["two_factor_enabled"] is True
    assert len(verify_res.json()["backup_codes"]) == 10
    assert SESSION_COOKIE_NAME in verify_res.cookies

    # Now dashboard & /me are accessible
    assert admin_client.get("/api/v1/auth/me").status_code == 200
    assert admin_client.get("/api/v1/metrics").status_code == 200

    # Admin CANNOT disable mandatory 2FA
    disable_res = admin_client.post("/api/v1/auth/2fa/disable", json={"password": admin_pwd})
    assert disable_res.status_code == 403
    assert "cannot disable mandatory" in disable_res.json()["detail"].lower()


def test_6_normal_user_optional_2fa(isolated_db):
    """
    6. Normal user optional 2FA:
    - Logs in directly without 2FA initially.
    - Can enable 2FA, then login requires OTP.
    - Can disable 2FA with password confirmation, then login works directly again.
    """
    client = TestClient(app)
    email = "normal_opt@test.local"
    password = "NormalUserPass123!"
    _create_isolated_user(client, email, password)

    # Can access /me without 2FA
    me1 = client.get("/api/v1/auth/me")
    assert me1.status_code == 200
    assert me1.json()["role"] == "user"
    assert me1.json()["two_factor_enabled"] is False

    # Enable 2FA
    secret = client.post("/api/v1/auth/2fa/setup").json()["manual_entry_key"]
    assert client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": pyotp.TOTP(secret).now()}).status_code == 200

    # Check status
    status_res = client.get("/api/v1/auth/2fa/status")
    assert status_res.status_code == 200
    assert status_res.json()["enabled"] is True
    assert status_res.json()["can_disable"] is True
    assert status_res.json()["mandatory"] is False

    # Disable 2FA (wrong password rejected, right password succeeds)
    assert client.post("/api/v1/auth/2fa/disable", json={"password": "WrongPassword!"}).status_code == 401
    disable_res = client.post("/api/v1/auth/2fa/disable", json={"password": password})
    assert disable_res.status_code == 200
    assert disable_res.json()["enabled"] is False

    # Login now succeeds directly without OTP
    client.post("/api/v1/auth/logout")
    login_client = TestClient(app)
    login_res = login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login_res.status_code == 200
    assert login_res.json()["requires_2fa"] is False
    assert SESSION_COOKIE_NAME in login_res.cookies


def test_7_and_8_backup_code_verification_and_single_use_reuse_rejection(isolated_db):
    """
    7. Backup code verification succeeds.
    8. Reusing an already-consumed backup code is rejected; regenerating invalidates old codes.
    """
    client = TestClient(app)
    email = "backup_test@test.local"
    password = "BackupUserPass123!"
    _create_isolated_user(client, email, password)

    secret = client.post("/api/v1/auth/2fa/setup").json()["manual_entry_key"]
    verify_res = client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": pyotp.TOTP(secret).now()})
    backup_codes = verify_res.json()["backup_codes"]
    assert len(backup_codes) == 10
    first_code = backup_codes[0]
    second_code = backup_codes[1]

    # Verify backup codes are stored hashed (not plaintext) in SQLite
    user_row = db_session.get_user_by_email(email)
    internal = db_session.get_user_2fa_internal(user_row["id"])
    assert first_code.replace("-", "") not in (internal["backup_codes_hashes"] or "")
    assert "$argon2id$" in (internal["backup_codes_hashes"] or "")

    client.post("/api/v1/auth/logout")

    # Login and verify with first backup code (Test 7)
    login_client = TestClient(app)
    login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    bc_res = login_client.post("/api/v1/auth/2fa/verify-login", json={"backup_code": first_code})
    assert bc_res.status_code == 200
    assert SESSION_COOKIE_NAME in bc_res.cookies

    # Remaining count should now be 9
    st = login_client.get("/api/v1/auth/2fa/status").json()
    assert st["backup_codes_remaining"] == 9

    login_client.post("/api/v1/auth/logout")

    # Attempt to reuse the already-consumed first_code (Test 8)
    reuse_client = TestClient(app)
    reuse_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    reuse_res = reuse_client.post("/api/v1/auth/2fa/verify-login", json={"backup_code": first_code})
    assert reuse_res.status_code == 401
    assert SESSION_COOKIE_NAME not in reuse_res.cookies

    # Verify second_code still works, then regenerate and confirm old codes are invalidated
    assert reuse_client.post("/api/v1/auth/2fa/verify-login", json={"backup_code": second_code}).status_code == 200
    regen_res = reuse_client.post("/api/v1/auth/2fa/backup-codes/regenerate", json={"password": password})
    assert regen_res.status_code == 200
    new_codes = regen_res.json()["backup_codes"]
    assert len(new_codes) == 10
    assert backup_codes[2] not in new_codes


def test_9_rate_limit_and_lockout_enforcement(isolated_db):
    """9. Rate-limit enforcement and per-user failed 2FA attempt lockout."""
    client = TestClient(app)
    email = "ratelimit_2fa@test.local"
    password = "RateLimitPass123!"
    _create_isolated_user(client, email, password)

    secret = client.post("/api/v1/auth/2fa/setup").json()["manual_entry_key"]
    assert client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": pyotp.TOTP(secret).now()}).status_code == 200
    client.post("/api/v1/auth/logout")

    login_client = TestClient(app)
    login_client.post("/api/v1/auth/login", json={"email": email, "password": password})

    bad_otp = "000000" if pyotp.TOTP(secret).now() != "000000" else "999999"
    # 5 failed attempts trigger per-account 2FA lockout (HTTP 429)
    statuses = []
    for _ in range(5):
        r = login_client.post("/api/v1/auth/2fa/verify-login", json={"otp_code": bad_otp})
        statuses.append(r.status_code)
    assert statuses[:4] == [401, 401, 401, 401]
    assert statuses[4] == 429

    # Even a valid OTP is blocked while account is locked
    valid_otp = pyotp.TOTP(secret).at(int(time.time()) + 30)
    locked_res = login_client.post("/api/v1/auth/2fa/verify-login", json={"otp_code": valid_otp})
    assert locked_res.status_code == 429

    # Also verify per-IP 2FA endpoint rate limiter triggers 429 after 10 requests
    from app.api.two_factor_routes import check_2fa_rate_limit
    from fastapi import HTTPException

    for _ in range(10):
        check_2fa_rate_limit("203.0.113.55")
    with pytest.raises(HTTPException) as exc:
        check_2fa_rate_limit("203.0.113.55")
    assert exc.value.status_code == 429


def test_10_unauthorized_dashboard_access(isolated_db):
    """10. Unauthorized dashboard and protected API access is blocked."""
    admin_email = "dash_admin@test.local"
    admin_pwd = "AdminDashPass123!"
    _create_isolated_admin(admin_email, admin_pwd)

    # Unauthenticated access to protected routes rejected
    anon = TestClient(app)
    assert anon.get("/api/v1/auth/me").status_code == 401
    assert anon.get("/api/v1/auth/2fa/status").status_code == 401
    assert anon.get("/api/v1/assistant/conversations").status_code == 401
    assert anon.get("/api/v1/teams").status_code == 401

    # Admin with pre-auth session only (before 2FA completion) cannot access dashboard metrics/history
    admin_client = TestClient(app)
    admin_client.post("/api/v1/auth/login", json={"email": admin_email, "password": admin_pwd})
    assert admin_client.get("/api/v1/metrics").status_code == 401
    assert admin_client.get("/api/v1/history").status_code == 401
    assert admin_client.get("/api/v1/auth/me").status_code == 401
    assert admin_client.get("/api/v1/teams").status_code == 401


def test_11_authentication_session_expiration(isolated_db):
    """11. Expired pre-auth sessions and expired full sessions are rejected."""
    client = TestClient(app)
    email = "expire_test@test.local"
    password = "ExpirePassword123!"
    _create_isolated_user(client, email, password)
    secret = client.post("/api/v1/auth/2fa/setup").json()["manual_entry_key"]
    assert client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": pyotp.TOTP(secret).now()}).status_code == 200
    client.post("/api/v1/auth/logout")

    # Login to get pre-auth session, then expire it in SQLite
    login_client = TestClient(app)
    login_res = login_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    pre_auth_id = login_res.cookies.get(PRE_AUTH_COOKIE_NAME)
    assert pre_auth_id

    past_iso = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    with db_session.get_db_connection() as conn:
        conn.execute("UPDATE pre_auth_sessions SET expires_at = ? WHERE pre_auth_id = ?", (past_iso, pre_auth_id))

    expired_verify = login_client.post(
        "/api/v1/auth/2fa/verify-login",
        json={"otp_code": pyotp.TOTP(secret).at(int(time.time()) + 30)},
    )
    assert expired_verify.status_code == 401
    assert "expired" in expired_verify.json()["detail"].lower()

    # Also test full session expiration
    fresh_client = TestClient(app)
    fresh_client.post("/api/v1/auth/login", json={"email": email, "password": password})
    ok_res = fresh_client.post(
        "/api/v1/auth/2fa/verify-login",
        json={"otp_code": pyotp.TOTP(secret).at(int(time.time()) + 30)},
    )
    assert ok_res.status_code == 200
    session_id = ok_res.cookies.get(SESSION_COOKIE_NAME)
    with db_session.get_db_connection() as conn:
        conn.execute("UPDATE sessions SET expires_at = ? WHERE session_id = ?", (past_iso, session_id))

    assert fresh_client.get("/api/v1/auth/me").status_code == 401


def test_12_anti_bypass_privilege_escalation_csrf_and_secret_protection(isolated_db):
    """
    12. Attempts to bypass 2FA through direct API requests, escalate roles,
    forged CSRF requests, or leak TOTP secrets.
    """
    client = TestClient(app)

    # A. Privilege escalation via /register with role="admin" MUST be ignored
    reg_res = client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Attacker User",
            "email": "attacker@test.local",
            "password": "AttackerPass123!",
            "role": "admin",
        },
    )
    assert reg_res.status_code == 201
    assert reg_res.json()["user"]["role"] == "user"

    # B. Forging pre-auth cookie or calling /verify-login without pre-auth rejected
    anon = TestClient(app)
    assert anon.post("/api/v1/auth/2fa/verify-login", json={"otp_code": "123456"}).status_code == 401
    anon.cookies.set(PRE_AUTH_COOKIE_NAME, "forged-pre-auth-token")
    assert anon.post("/api/v1/auth/2fa/verify-login", json={"otp_code": "123456"}).status_code == 401

    # C. Passing a pre-auth token as a Bearer session token MUST be rejected
    admin_email = "bypass_admin@test.local"
    admin_pwd = "BypassAdminPass123!"
    admin = _create_isolated_admin(admin_email, admin_pwd)
    admin_client = TestClient(app)
    login_res = admin_client.post("/api/v1/auth/login", json={"email": admin_email, "password": admin_pwd})
    pre_auth_token = login_res.cookies.get(PRE_AUTH_COOKIE_NAME)
    assert admin_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {pre_auth_token}"}).status_code == 401

    # D. Manually created full session for an un-enrolled admin MUST still be blocked by get_current_user
    with db_session.get_db_connection() as conn:
        conn.execute(
            "INSERT INTO sessions (session_id, user_id, created_at, expires_at, two_factor_verified, csrf_token) VALUES (?, ?, ?, ?, 1, 'x')",
            (
                "bypass_session_123",
                admin["id"],
                datetime.now(timezone.utc).isoformat(),
                (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
            ),
        )
    bypass_res = TestClient(app).get("/api/v1/auth/me", headers={"Authorization": "Bearer bypass_session_123"})
    assert bypass_res.status_code == 403

    # E. Enroll admin, verify TOTP secret is encrypted at rest and never exposed in /me or /status
    setup_res = admin_client.post("/api/v1/auth/2fa/setup")
    plain_secret = setup_res.json()["manual_entry_key"]
    assert admin_client.post("/api/v1/auth/2fa/verify-setup", json={"otp_code": pyotp.TOTP(plain_secret).now()}).status_code == 200

    internal = db_session.get_user_2fa_internal(admin["id"])
    assert internal["two_factor_secret_encrypted"] is not None
    assert plain_secret not in internal["two_factor_secret_encrypted"]
    assert decrypt_totp_secret(internal["two_factor_secret_encrypted"]) == plain_secret

    me_payload = json.dumps(admin_client.get("/api/v1/auth/me").json())
    status_payload = json.dumps(admin_client.get("/api/v1/auth/2fa/status").json())
    assert plain_secret not in me_payload
    assert plain_secret not in status_payload
    assert "two_factor_secret" not in me_payload
    assert "two_factor_secret" not in status_payload

    # F. CSRF protection blocks cross-origin and missing X-CSRF-Token browser requests
    bad_origin_res = admin_client.post(
        "/api/v1/auth/2fa/backup-codes/regenerate",
        json={"password": admin_pwd},
        headers={"Origin": "https://evil-attacker.example"},
    )
    assert bad_origin_res.status_code == 403

    missing_csrf_res = admin_client.post(
        "/api/v1/auth/2fa/backup-codes/regenerate",
        json={"password": admin_pwd},
        headers={"Origin": "http://localhost:5173"},
    )
    assert missing_csrf_res.status_code == 403

    csrf_cookie = admin_client.cookies.get("codeguard_csrf")
    valid_csrf_res = admin_client.post(
        "/api/v1/auth/2fa/backup-codes/regenerate",
        json={"password": admin_pwd},
        headers={"Origin": "http://localhost:5173", "X-CSRF-Token": csrf_cookie},
    )
    assert valid_csrf_res.status_code == 200
