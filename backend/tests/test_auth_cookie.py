'''Tests for authentication cookie handling and token omission in responses.

Ensures that the API sets an HTTP‑only session cookie and does **not** include a
`token` field in the JSON payload, which would expose the session token to
client‑side JavaScript.
''' 

import random
import string
from fastapi.testclient import TestClient

from app.main import app
from app.config import SESSION_COOKIE_NAME

client = TestClient(app)


def _random_email() -> str:
    """Generate a unique email address for each test run."""
    rand = ''.join(random.choices(string.ascii_lowercase + string.digits, k=8))
    return f"test_{rand}@example.com"


def test_register_returns_cookie_without_token():
    email = _random_email()
    payload = {
        "full_name": "Test User",
        "email": email,
        "password": "Passw0rd!",
    }
    response = client.post("/api/v1/auth/register", json=payload)
    assert response.status_code == 201
    # JSON should contain only 'user' and 'message'
    json_data = response.json()
    assert "user" in json_data
    assert "message" in json_data
    assert "token" not in json_data
    # Cookie must be set and be HTTP‑only
    set_cookie = response.headers.get("set-cookie")
    assert set_cookie is not None
    assert SESSION_COOKIE_NAME in set_cookie
    # Basic check for HttpOnly flag (case‑insensitive)
    assert "httponly" in set_cookie.lower()


def test_login_returns_cookie_without_token():
    # First register a user
    email = _random_email()
    register_payload = {
        "full_name": "Login Test",
        "email": email,
        "password": "Passw0rd!",
    }
    reg_resp = client.post("/api/v1/auth/register", json=register_payload)
    assert reg_resp.status_code == 201

    # Then login
    login_payload = {"email": email, "password": "Passw0rd!", "remember_me": False}
    login_resp = client.post("/api/v1/auth/login", json=login_payload)
    assert login_resp.status_code == 200
    json_data = login_resp.json()
    assert "user" in json_data
    assert "message" in json_data
    assert "token" not in json_data
    set_cookie = login_resp.headers.get("set-cookie")
    assert set_cookie is not None
    assert SESSION_COOKIE_NAME in set_cookie
    assert "httponly" in set_cookie.lower()

