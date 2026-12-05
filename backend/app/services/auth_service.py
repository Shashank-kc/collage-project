"""
CodeGuard AI - Authentication Service (Argon2id & Secure Sessions)
==================================================================
Manages password hashing with Argon2id, cryptographically secure session
tokens, and FastAPI dependency injection for protected endpoints.
"""

from datetime import datetime, timedelta, timezone
import logging
import secrets
from typing import Optional, Tuple
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHash
from fastapi import HTTPException, Request, status

from app.config import (
    PRE_AUTH_COOKIE_NAME,
    PRE_AUTH_EXPIRE_SECONDS,
    SESSION_COOKIE_NAME,
    SESSION_EXPIRE_DAYS,
)
from app.database.session import (
    create_pre_auth_session,
    create_session,
    create_user,
    delete_session,
    get_pre_auth_session,
    get_session_user,
    get_user_by_email,
)
from app.schemas.auth import UserResponse
from app.services.csrf_service import generate_csrf_token

logger = logging.getLogger(__name__)

# Argon2id password hasher with secure default parameters
_hasher = PasswordHasher(
    time_cost=3,
    memory_cost=65536,  # 64 MB
    parallelism=4,
    hash_len=32,
    salt_len=16
)


def hash_password(password: str) -> str:
    """Hashes a plaintext password using Argon2id with unique salt."""
    return _hasher.hash(password)


def verify_password(password_hash: str, candidate_password: str) -> bool:
    """Safely verifies a candidate password against an Argon2id hash."""
    try:
        return _hasher.verify(password_hash, candidate_password)
    except (VerifyMismatchError, VerificationError, InvalidHash):
        return False
    except Exception as exc:
        logger.error("Unexpected error during password verification: %s", exc)
        return False


def create_user_session(
    user_id: int,
    remember_me: bool = False,
    two_factor_verified: bool = True,
) -> Tuple[str, str, int]:
    """
    Generates a cryptographically strong session token and persists it in SQLite.
    Returns: (session_id, expires_at_iso, max_age_seconds)
    """
    session_id, expires_iso, max_age_seconds, _ = create_user_session_with_csrf(
        user_id=user_id,
        remember_me=remember_me,
        two_factor_verified=two_factor_verified,
    )
    return session_id, expires_iso, max_age_seconds


def create_user_session_with_csrf(
    user_id: int,
    remember_me: bool = False,
    two_factor_verified: bool = True,
) -> Tuple[str, str, int, str]:
    """
    Generates a cryptographically strong session token and session-bound CSRF token.
    Returns: (session_id, expires_at_iso, max_age_seconds, csrf_token)
    """
    session_id = secrets.token_urlsafe(32)
    csrf_token = generate_csrf_token(binding=f"sess:{session_id}")
    # Default: 7 days; Remember-me: 30 days
    days = 30 if remember_me else SESSION_EXPIRE_DAYS
    expires_dt = datetime.now(timezone.utc) + timedelta(days=days)
    expires_iso = expires_dt.isoformat()
    max_age_seconds = days * 24 * 60 * 60

    create_session(
        session_id=session_id,
        user_id=user_id,
        expires_at=expires_iso,
        two_factor_verified=two_factor_verified,
        csrf_token=csrf_token,
    )
    return session_id, expires_iso, max_age_seconds, csrf_token


def create_pre_auth_challenge(
    user_id: int,
    purpose: str,
    remember_me: bool = False,
) -> Tuple[str, str, int, str]:
    """
    Creates a short-lived, restricted pre-authentication session for 2FA completion.
    This token CANNOT authenticate protected dashboard or API endpoints.
    Returns: (pre_auth_id, expires_at_iso, max_age_seconds, csrf_token)
    """
    pre_auth_id = secrets.token_urlsafe(32)
    csrf_token = generate_csrf_token(binding=f"pre:{pre_auth_id}")
    expires_dt = datetime.now(timezone.utc) + timedelta(seconds=PRE_AUTH_EXPIRE_SECONDS)
    expires_iso = expires_dt.isoformat()

    create_pre_auth_session(
        pre_auth_id=pre_auth_id,
        user_id=user_id,
        purpose=purpose,
        remember_me=remember_me,
        csrf_token=csrf_token,
        expires_at=expires_iso,
    )
    return pre_auth_id, expires_iso, PRE_AUTH_EXPIRE_SECONDS, csrf_token


def invalidate_user_session(session_id: str) -> None:
    """Destroys an active session in the database."""
    delete_session(session_id)


def get_session_token_from_request(request: Request) -> Optional[str]:
    """
    Extracts session token prioritizing HTTP-only cookie, with fallback
    to Authorization Bearer header for programmatic API clients and automated tests.
    """
    # 1. Cookie
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if token:
        return token

    # 2. Authorization Header fallback: Bearer <token>
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        bearer_token = auth_header[7:].strip()
        if bearer_token:
            return bearer_token

    return None


def get_pre_auth_token_from_request(request: Request) -> Optional[str]:
    """Extracts short-lived pre-auth token from HTTP-only cookie or X-Pre-Auth-Token header."""
    token = request.cookies.get(PRE_AUTH_COOKIE_NAME)
    if token:
        return token
    header_token = request.headers.get("X-Pre-Auth-Token")
    if header_token:
        return header_token.strip() or None
    return None


def _build_user_response(user_data: dict) -> UserResponse:
    return UserResponse(
        id=user_data["id"],
        email=user_data["email"],
        full_name=user_data["full_name"],
        created_at=user_data["created_at"],
        theme_preference=user_data.get("theme_preference", "system"),
        role=user_data.get("role", "user"),
        two_factor_enabled=bool(user_data.get("two_factor_enabled", False)),
        two_factor_confirmed_at=user_data.get("two_factor_confirmed_at"),
    )


async def get_current_user(request: Request) -> UserResponse:
    """
    FastAPI dependency: Enforces that the request comes from a fully authenticated user.
    Blocks unauthenticated callers, pre-auth-only callers, un-enrolled admins, and
    unverified 2FA sessions.
    """
    token = get_session_token_from_request(request)
    if not token:
        if get_pre_auth_token_from_request(request):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Two-factor authentication verification required before accessing this resource."
            )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Please sign in to access this resource."
        )

    user_data = get_session_user(token)
    if not user_data:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired or invalid. Please sign in again."
        )

    if user_data.get("role") == "admin" and not user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator accounts require Two-Factor Authentication enrollment."
        )

    if user_data.get("two_factor_enabled") and not user_data.get("two_factor_verified"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Two-factor authentication verification required."
        )

    return _build_user_response(user_data)


async def get_current_admin(request: Request) -> UserResponse:
    """
    FastAPI dependency: Strictly enforces authenticated administrator access
    with completed Two-Factor Authentication.
    """
    user = await get_current_user(request)
    if user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required."
        )
    if not user.two_factor_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator Two-Factor Authentication enrollment required."
        )
    return user


async def get_optional_user(request: Request) -> Optional[UserResponse]:
    """
    FastAPI dependency: Resolves user identity if an active full session exists,
    otherwise returns None for anonymous guests.
    Blocks incomplete pre-auth sessions from accessing dashboard/history endpoints.
    """
    token = get_session_token_from_request(request)
    if not token:
        if get_pre_auth_token_from_request(request):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Two-factor authentication verification required before accessing dashboard data."
            )
        return None

    user_data = get_session_user(token)
    if not user_data:
        return None

    if user_data.get("role") == "admin" and not user_data.get("two_factor_enabled"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator accounts require Two-Factor Authentication enrollment."
        )

    if user_data.get("two_factor_enabled") and not user_data.get("two_factor_verified"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Two-factor authentication verification required."
        )

    return _build_user_response(user_data)


async def get_auth_context_for_2fa_setup(request: Request) -> dict:
    """
    Resolves either a fully authenticated user (optional 2FA setup in Security Settings)
    OR a valid pre-auth session with purpose == '2fa_enroll_admin' (mandatory admin enrollment).
    """
    token = get_session_token_from_request(request)
    if token:
        user_data = get_session_user(token)
        if user_data:
            if user_data.get("two_factor_enabled") and not user_data.get("two_factor_verified"):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Complete two-factor verification first."
                )
            return {"mode": "authenticated", "user": user_data, "pre_auth": None}

    pre_auth_token = get_pre_auth_token_from_request(request)
    if pre_auth_token:
        pre_auth = get_pre_auth_session(pre_auth_token)
        if not pre_auth:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication session expired or invalid. Please sign in again."
            )
        if pre_auth["purpose"] != "2fa_enroll_admin":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Pre-authentication session is not authorized for 2FA enrollment."
            )
        return {
            "mode": "pre_auth_enroll",
            "user": {
                "id": pre_auth["user_id"],
                "email": pre_auth["email"],
                "full_name": pre_auth["full_name"],
                "role": pre_auth["role"],
                "two_factor_enabled": pre_auth["two_factor_enabled"],
            },
            "pre_auth": pre_auth,
        }

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required to configure Two-Factor Authentication."
    )
