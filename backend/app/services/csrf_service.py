"""
CodeGuard AI v3.0 - Signed & Session-Bound CSRF Token Service
==============================================================
Generates, signs, rotates, and validates cryptographic CSRF tokens using
CSPRNG nonces and HMAC-SHA256 with expiration timestamps.
"""

import hashlib
import hmac
import os
import secrets
import threading
import time
from typing import Optional

from app.config import CSRF_KEY_FILE_PATH, CSRF_TOKEN_EXPIRE_SECONDS

_csrf_key_lock = threading.Lock()


def _get_csrf_signing_key() -> bytes:
    """
    Retrieves the CSRF HMAC signing key from CODEGUARD_CSRF_SECRET or
    a locally generated, gitignored key file (never hardcoded in source).
    """
    env_secret = os.getenv("CODEGUARD_CSRF_SECRET", "").strip()
    if env_secret:
        return hashlib.sha256(env_secret.encode("utf-8")).digest()

    with _csrf_key_lock:
        if CSRF_KEY_FILE_PATH.exists():
            raw = CSRF_KEY_FILE_PATH.read_text(encoding="utf-8").strip()
            if raw:
                return bytes.fromhex(raw)

        key_bytes = secrets.token_bytes(32)
        CSRF_KEY_FILE_PATH.parent.mkdir(parents=True, exist_ok=True)
        CSRF_KEY_FILE_PATH.write_text(key_bytes.hex(), encoding="ascii")
        try:
            os.chmod(CSRF_KEY_FILE_PATH, 0o600)
        except OSError:
            pass
        return key_bytes


def generate_csrf_token(binding: str = "anon", issued_at: Optional[int] = None) -> str:
    """
    Generates an HMAC-SHA256 signed CSRF token bound to either 'anon' (pre-login)
    or a specific session/pre-auth scope, embedding issuance timestamp for expiry.
    Format: <nonce>.<iat>.<hex_hmac>
    """
    nonce = secrets.token_urlsafe(24)
    iat = int(time.time()) if issued_at is None else int(issued_at)
    payload = f"{nonce}.{iat}.{binding}"
    sig = hmac.new(_get_csrf_signing_key(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{nonce}.{iat}.{sig}"


def verify_csrf_token(
    token: str,
    expected_binding: Optional[str] = None,
    max_age_seconds: int = CSRF_TOKEN_EXPIRE_SECONDS,
    now_ts: Optional[int] = None,
) -> bool:
    """
    Validates a signed CSRF token's structure, HMAC signature, and TTL expiration.
    When expected_binding is provided, checks exact binding; otherwise accepts 'anon'
    or any matching session binding verified separately against the DB record.
    """
    if not token or not isinstance(token, str):
        return False

    parts = token.strip().split(".")
    if len(parts) != 3:
        return False

    nonce, iat_str, sig = parts
    if not nonce or not iat_str.isdigit() or not sig:
        return False

    iat = int(iat_str)
    current_ts = int(time.time()) if now_ts is None else int(now_ts)
    if iat > current_ts + 60:
        return False
    if (current_ts - iat) > max_age_seconds:
        return False

    binding = expected_binding or "anon"
    payload = f"{nonce}.{iat}.{binding}"
    expected_sig = hmac.new(_get_csrf_signing_key(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected_sig, sig)
