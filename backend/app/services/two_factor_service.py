"""
CodeGuard AI v3.0 - SecureAuth Two-Factor Authentication Service
================================================================
Implements production-grade TOTP 2FA using PyOTP, Fernet encryption at rest,
QR code generation, Argon2id-hashed single-use backup codes, replay prevention,
progressive lockout, role-aware enforcement, and sanitized audit logging.
"""

import base64
from datetime import datetime, timezone
import hashlib
import hmac
import io
import json
import logging
import os
import re
import secrets
import threading
import time
from typing import Any, Dict, List, Optional, Tuple

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, status
import pyotp
import qrcode

from app.config import (
    TOTP_KEY_FILE_PATH,
    TWO_FACTOR_ISSUER,
    TWO_FACTOR_LOCKOUT_MINUTES,
    TWO_FACTOR_MAX_ATTEMPTS,
)
from app.database.session import (
    activate_two_factor,
    consume_totp_step,
    disable_user_two_factor,
    get_user_2fa_internal,
    get_user_by_id,
    get_user_security_activity,
    log_security_audit_event,
    record_failed_2fa_attempt,
    reset_failed_2fa_attempts,
    save_pending_totp_secret,
    update_backup_codes_hashes,
)
from app.services.auth_service import hash_password, verify_password

logger = logging.getLogger(__name__)

# Unambiguous Crockford-like alphabet (excludes 0/O, 1/I/L)
_BACKUP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_BACKUP_CODE_COUNT = 10
_backup_consume_lock = threading.Lock()
_key_init_lock = threading.Lock()


def _derive_fernet_key_from_secret(raw_secret: str) -> bytes:
    """
    Accepts either a valid 32-byte urlsafe base64 Fernet key or derives one
    deterministically via SHA-256 + HKDF-style domain separation.
    """
    candidate = raw_secret.strip().encode("utf-8")
    try:
        Fernet(candidate)
        return candidate
    except Exception:
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            candidate,
            b"codeguard-ai-v3-totp-key-derivation",
            100_000,
            dklen=32,
        )
        return base64.urlsafe_b64encode(digest)


def _get_fernet() -> Fernet:
    """
    Returns a Fernet cipher instance using CODEGUARD_TOTP_ENCRYPTION_KEY
    or a locally generated, gitignored key file (never hardcoded in source).
    """
    env_key = os.getenv("CODEGUARD_TOTP_ENCRYPTION_KEY", "").strip()
    if env_key:
        return Fernet(_derive_fernet_key_from_secret(env_key))

    with _key_init_lock:
        if TOTP_KEY_FILE_PATH.exists():
            raw = TOTP_KEY_FILE_PATH.read_text(encoding="utf-8").strip()
            if raw:
                return Fernet(_derive_fernet_key_from_secret(raw))

        generated = Fernet.generate_key()
        TOTP_KEY_FILE_PATH.parent.mkdir(parents=True, exist_ok=True)
        TOTP_KEY_FILE_PATH.write_text(generated.decode("ascii"), encoding="ascii")
        try:
            os.chmod(TOTP_KEY_FILE_PATH, 0o600)
        except OSError:
            pass
        return Fernet(generated)


def encrypt_totp_secret(secret: str) -> str:
    """Encrypts a plaintext Base32 TOTP secret for database storage."""
    token = _get_fernet().encrypt(secret.encode("utf-8"))
    return token.decode("ascii")


def decrypt_totp_secret(encrypted_secret: str) -> str:
    """Decrypts an encrypted TOTP secret from database storage."""
    try:
        plaintext = _get_fernet().decrypt(encrypted_secret.encode("ascii"))
        return plaintext.decode("utf-8")
    except InvalidToken as exc:
        logger.error("Failed to decrypt stored TOTP secret due to invalid token/key.")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to process Two-Factor Authentication configuration.",
        ) from exc


def generate_totp_secret() -> str:
    """Generates a cryptographically random 160-bit Base32 TOTP secret."""
    return pyotp.random_base32(length=32)


def build_provisioning_uri(secret: str, account_email: str) -> str:
    """Builds standard otpauth:// URI compatible with Google & Microsoft Authenticator."""
    totp = pyotp.TOTP(secret, interval=30, digits=6)
    return totp.provisioning_uri(name=account_email, issuer_name=TWO_FACTOR_ISSUER)


def generate_qr_code_data_url(provisioning_uri: str) -> str:
    """Renders an otpauth URI as a PNG data URL without touching disk."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=2,
    )
    qr.add_data(provisioning_uri)
    qr.make(fit=True)
    img = qr.make_image(fill_color="#0f172a", back_color="#ffffff")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


def verify_totp_against_secret(
    secret: str,
    otp_code: str,
    last_accepted_step: Optional[int] = None,
    valid_window: int = 1,
    now_ts: Optional[float] = None,
) -> Tuple[bool, Optional[int], str]:
    """
    Verifies a 6-digit TOTP code against a Base32 secret with replay protection.
    Uses standard 30-second intervals and constant-time digest comparison.

    Returns:
        (is_valid, matched_step, message)
    """
    clean_code = re.sub(r"\s+", "", otp_code or "")
    if not re.fullmatch(r"\d{6}", clean_code):
        return False, None, "Verification code must be 6 digits."

    ts = time.time() if now_ts is None else now_ts
    current_step = int(ts // 30)
    totp = pyotp.TOTP(secret, interval=30, digits=6)

    # Check exact step first, then permitted clock-skew offsets
    offsets = [0]
    for delta in range(1, valid_window + 1):
        offsets.extend([-delta, delta])

    for offset in offsets:
        candidate_step = current_step + offset
        if candidate_step < 0:
            continue
        expected = totp.at(candidate_step * 30)
        if hmac.compare_digest(expected, clean_code):
            if last_accepted_step is not None and candidate_step <= last_accepted_step:
                return (
                    False,
                    None,
                    "This verification code has already been used. Please wait for the next 30-second code.",
                )
            return True, candidate_step, "Verification successful."

    return False, None, "Invalid or expired verification code."


def normalize_backup_code(code: str) -> str:
    """Normalizes a recovery code by stripping hyphens/whitespace and uppercasing."""
    return re.sub(r"[\s-]+", "", (code or "").strip().upper())


def generate_backup_codes(count: int = _BACKUP_CODE_COUNT) -> Tuple[List[str], str]:
    """
    Generates single-use recovery codes and hashes each with Argon2id.
    Returns: (plaintext_codes_for_one_time_display, json_serialized_hashes)
    """
    plaintext_codes: List[str] = []
    hashed_entries: List[Dict[str, Any]] = []

    for idx in range(count):
        raw_chars = "".join(secrets.choice(_BACKUP_CODE_ALPHABET) for _ in range(10))
        display_code = f"{raw_chars[:5]}-{raw_chars[5:]}"
        plaintext_codes.append(display_code)
        hashed_entries.append(
            {
                "id": idx,
                "hash": hash_password(raw_chars),
                "used": False,
                "used_at": None,
            }
        )

    return plaintext_codes, json.dumps(hashed_entries)


def count_remaining_backup_codes(backup_codes_json: Optional[str]) -> int:
    """Counts unused recovery codes without exposing hashes."""
    if not backup_codes_json:
        return 0
    try:
        entries = json.loads(backup_codes_json)
        if not isinstance(entries, list):
            return 0
        return sum(1 for item in entries if isinstance(item, dict) and not item.get("used"))
    except Exception:
        return 0


def verify_and_consume_backup_code(
    user_id: int,
    candidate_code: str,
    backup_codes_json: Optional[str],
) -> Tuple[bool, str, int]:
    """
    Verifies a recovery code against unused Argon2id hashes and atomically marks it consumed.
    Returns: (is_valid, message, remaining_count)
    """
    normalized = normalize_backup_code(candidate_code)
    if not normalized or len(normalized) < 6:
        return False, "Invalid recovery code format.", 0

    with _backup_consume_lock:
        # Re-read freshest state inside lock to avoid concurrent double-spend
        fresh = get_user_2fa_internal(user_id)
        latest_json = fresh.get("backup_codes_hashes") if fresh else backup_codes_json
        if not latest_json:
            return False, "No recovery codes available for this account.", 0

        try:
            entries = json.loads(latest_json)
        except Exception:
            return False, "Recovery codes configuration is invalid.", 0

        matched_index: Optional[int] = None
        for idx, entry in enumerate(entries):
            if not isinstance(entry, dict) or entry.get("used"):
                continue
            code_hash = entry.get("hash")
            if code_hash and verify_password(code_hash, normalized):
                matched_index = idx
                break

        if matched_index is None:
            remaining = sum(1 for item in entries if isinstance(item, dict) and not item.get("used"))
            return False, "Invalid or already used recovery code.", remaining

        entries[matched_index]["used"] = True
        entries[matched_index]["used_at"] = datetime.now(timezone.utc).isoformat()
        update_backup_codes_hashes(user_id, json.dumps(entries))
        remaining = sum(1 for item in entries if isinstance(item, dict) and not item.get("used"))
        return True, "Recovery code accepted.", remaining


def check_2fa_lockout(user_data: Dict[str, Any]) -> None:
    """Raises HTTP 429 if the account is temporarily locked due to failed 2FA attempts."""
    locked_until_str = user_data.get("two_factor_locked_until")
    if not locked_until_str:
        return
    try:
        locked_dt = datetime.fromisoformat(locked_until_str)
        if locked_dt.tzinfo is None:
            locked_dt = locked_dt.replace(tzinfo=timezone.utc)
        now_dt = datetime.now(timezone.utc)
        if locked_dt > now_dt:
            retry_after = max(1, int((locked_dt - now_dt).total_seconds()))
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Too many failed verification attempts. Try again in {retry_after} seconds.",
                headers={"Retry-After": str(retry_after)},
            )
    except HTTPException:
        raise
    except Exception:
        pass


def _handle_failed_attempt(user_id: int, email: str, method: str, ip_address: Optional[str]) -> None:
    """Records a failed 2FA attempt, logs sanitized audit event, and enforces lockout."""
    attempts, locked_until = record_failed_2fa_attempt(
        user_id=user_id,
        max_attempts=TWO_FACTOR_MAX_ATTEMPTS,
        lockout_minutes=TWO_FACTOR_LOCKOUT_MINUTES,
    )
    log_security_audit_event(
        action="2fa_verification_failed",
        user_email=email,
        user_id=user_id,
        ip_address=ip_address,
        details={"method": method, "failed_attempts": attempts, "locked": locked_until is not None},
    )
    if locked_until:
        log_security_audit_event(
            action="2fa_lockout_triggered",
            user_email=email,
            user_id=user_id,
            ip_address=ip_address,
            details={"lockout_minutes": TWO_FACTOR_LOCKOUT_MINUTES},
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed two-factor attempts. Account verification temporarily locked.",
            headers={"Retry-After": str(TWO_FACTOR_LOCKOUT_MINUTES * 60)},
        )


def initiate_2fa_setup(
    user_id: int,
    ip_address: Optional[str] = None,
) -> Dict[str, str]:
    """
    Generates a fresh TOTP secret, encrypts it at rest as pending, and returns
    a QR code data URL + manual setup key for initial authenticator enrollment.
    """
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-Factor Authentication is already enabled on this account.",
        )

    secret = generate_totp_secret()
    encrypted = encrypt_totp_secret(secret)
    save_pending_totp_secret(user_id, encrypted)

    provisioning_uri = build_provisioning_uri(secret, user_data["email"])
    qr_data_url = generate_qr_code_data_url(provisioning_uri)

    log_security_audit_event(
        action="2fa_setup_initiated",
        user_email=user_data["email"],
        user_id=user_id,
        ip_address=ip_address,
        details={"role": user_data.get("role", "user")},
    )

    return {
        "qr_code_data_url": qr_data_url,
        "manual_entry_key": secret,
        "issuer": TWO_FACTOR_ISSUER,
        "account_name": user_data["email"],
        "message": "Scan the QR code with Google or Microsoft Authenticator and enter the 6-digit code to activate.",
    }


def verify_and_activate_2fa_setup(
    user_id: int,
    otp_code: str,
    ip_address: Optional[str] = None,
) -> Tuple[Dict[str, Any], List[str]]:
    """
    Verifies the initial 6-digit TOTP against the encrypted pending secret,
    generates single-use Argon2id-hashed recovery codes, and activates 2FA.
    """
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-Factor Authentication is already enabled.",
        )

    check_2fa_lockout(user_data)

    pending_encrypted = user_data.get("two_factor_pending_secret_encrypted")
    if not pending_encrypted:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending 2FA setup found. Please initiate 2FA setup first.",
        )

    secret = decrypt_totp_secret(pending_encrypted)
    is_valid, matched_step, msg = verify_totp_against_secret(
        secret=secret,
        otp_code=otp_code,
        last_accepted_step=None,
    )

    if not is_valid or matched_step is None:
        _handle_failed_attempt(user_id, user_data["email"], "setup_totp", ip_address)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg)

    backup_codes, backup_codes_json = generate_backup_codes(_BACKUP_CODE_COUNT)
    confirmed_at = datetime.now(timezone.utc).isoformat()
    activate_two_factor(
        user_id=user_id,
        encrypted_secret=pending_encrypted,
        confirmed_at=confirmed_at,
        last_step=matched_step,
        backup_codes_json=backup_codes_json,
    )

    log_security_audit_event(
        action="2fa_enabled",
        user_email=user_data["email"],
        user_id=user_id,
        ip_address=ip_address,
        details={"role": user_data.get("role", "user"), "backup_codes_generated": len(backup_codes)},
    )

    updated_user = get_user_by_id(user_id)
    if not updated_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    return updated_user, backup_codes


def verify_2fa_login_challenge(
    user_id: int,
    otp_code: Optional[str] = None,
    backup_code: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> str:
    """
    Verifies second-factor credential (6-digit TOTP or single-use recovery code)
    during login, enforcing lockout, replay prevention, and audit logging.
    Returns verification method used ('totp' or 'backup_code').
    """
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if not user_data.get("two_factor_enabled") or not user_data.get("two_factor_secret_encrypted"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-Factor Authentication is not enabled for this account.",
        )

    check_2fa_lockout(user_data)

    if otp_code:
        secret = decrypt_totp_secret(user_data["two_factor_secret_encrypted"])
        is_valid, matched_step, msg = verify_totp_against_secret(
            secret=secret,
            otp_code=otp_code,
            last_accepted_step=user_data.get("last_accepted_totp_step"),
        )
        if not is_valid or matched_step is None:
            _handle_failed_attempt(user_id, user_data["email"], "totp", ip_address)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg)

        if not consume_totp_step(user_id, matched_step):
            _handle_failed_attempt(user_id, user_data["email"], "totp_replay", ip_address)
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="This verification code has already been used. Please wait for the next 30-second code.",
            )

        log_security_audit_event(
            action="2fa_login_verified",
            user_email=user_data["email"],
            user_id=user_id,
            ip_address=ip_address,
            details={"method": "totp", "role": user_data.get("role", "user")},
        )
        return "totp"

    if backup_code:
        is_valid, msg, remaining = verify_and_consume_backup_code(
            user_id=user_id,
            candidate_code=backup_code,
            backup_codes_json=user_data.get("backup_codes_hashes"),
        )
        if not is_valid:
            _handle_failed_attempt(user_id, user_data["email"], "backup_code", ip_address)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg)

        reset_failed_2fa_attempts(user_id)
        log_security_audit_event(
            action="2fa_backup_code_used",
            user_email=user_data["email"],
            user_id=user_id,
            ip_address=ip_address,
            details={"method": "backup_code", "remaining_backup_codes": remaining},
        )
        return "backup_code"

    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail="Provide a 6-digit OTP code or a recovery backup code.",
    )


def disable_2fa_for_user(
    user_id: int,
    password: str,
    otp_code: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> None:
    """
    Disables optional 2FA for normal users after password confirmation.
    Strictly blocks administrators from disabling mandatory 2FA.
    """
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if user_data.get("role") == "admin":
        log_security_audit_event(
            action="2fa_disable_blocked_admin",
            user_email=user_data["email"],
            user_id=user_id,
            ip_address=ip_address,
            details={"reason": "mandatory_admin_policy"},
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrators cannot disable mandatory Two-Factor Authentication.",
        )

    if not user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Two-Factor Authentication is not currently enabled.",
        )

    if not verify_password(user_data["password_hash"], password):
        log_security_audit_event(
            action="2fa_disable_failed_password",
            user_email=user_data["email"],
            user_id=user_id,
            ip_address=ip_address,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect password. Please confirm your current password to disable 2FA.",
        )

    if otp_code:
        secret = decrypt_totp_secret(user_data["two_factor_secret_encrypted"])
        is_valid, matched_step, msg = verify_totp_against_secret(
            secret=secret,
            otp_code=otp_code,
            last_accepted_step=user_data.get("last_accepted_totp_step"),
        )
        if not is_valid or matched_step is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=msg)
        consume_totp_step(user_id, matched_step)

    if not disable_user_two_factor(user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unable to disable Two-Factor Authentication for this account.",
        )

    log_security_audit_event(
        action="2fa_disabled",
        user_email=user_data["email"],
        user_id=user_id,
        ip_address=ip_address,
    )


def regenerate_backup_codes_for_user(
    user_id: int,
    password: str,
    ip_address: Optional[str] = None,
) -> List[str]:
    """Generates a fresh set of single-use recovery codes after password confirmation."""
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if not user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enable Two-Factor Authentication before generating recovery codes.",
        )

    if not verify_password(user_data["password_hash"], password):
        log_security_audit_event(
            action="2fa_backup_regenerate_failed_password",
            user_email=user_data["email"],
            user_id=user_id,
            ip_address=ip_address,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect password. Please verify your password to regenerate recovery codes.",
        )

    plaintext_codes, backup_codes_json = generate_backup_codes(_BACKUP_CODE_COUNT)
    update_backup_codes_hashes(user_id, backup_codes_json)

    log_security_audit_event(
        action="2fa_backup_codes_regenerated",
        user_email=user_data["email"],
        user_id=user_id,
        ip_address=ip_address,
        details={"count": len(plaintext_codes)},
    )
    return plaintext_codes


def get_two_factor_status(user_id: int) -> Dict[str, Any]:
    """Returns safe 2FA status, policy rules, remaining backup codes, and recent audit activity."""
    user_data = get_user_2fa_internal(user_id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    role = user_data.get("role", "user")
    is_admin = role == "admin"
    enabled = bool(user_data.get("two_factor_enabled"))
    remaining = count_remaining_backup_codes(user_data.get("backup_codes_hashes"))
    activity = get_user_security_activity(user_id, limit=15)

    locked_until = user_data.get("two_factor_locked_until")
    if locked_until:
        try:
            dt = datetime.fromisoformat(locked_until)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            if dt <= datetime.now(timezone.utc):
                locked_until = None
        except Exception:
            locked_until = None

    return {
        "enabled": enabled,
        "mandatory": is_admin,
        "can_disable": not is_admin,
        "role": role,
        "confirmed_at": user_data.get("two_factor_confirmed_at"),
        "backup_codes_remaining": remaining,
        "locked_until": locked_until,
        "failed_attempts": int(user_data.get("failed_2fa_attempts") or 0),
        "recent_activity": activity,
    }
