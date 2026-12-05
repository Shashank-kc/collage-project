"""
CodeGuard AI - Authentication API Endpoints
===========================================
Handles user registration, login with Argon2id password verification,
session lifecycle (cookie-based & Bearer fallback), current user queries,
and anti-brute-force rate limiting.
"""

from collections import defaultdict
import time
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.config import (
    AUTH_RATE_LIMIT_REQUESTS,
    AUTH_RATE_LIMIT_WINDOW_SECONDS,
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    CSRF_TOKEN_EXPIRE_SECONDS,
    PRE_AUTH_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    SESSION_COOKIE_SECURE,
)
from app.database.session import (
    consume_pre_auth_session,
    create_user,
    get_pre_auth_session,
    get_session_user,
    get_user_by_email,
    get_user_by_id,
    log_security_audit_event,
    update_pre_auth_csrf_token,
    update_session_csrf_token,
    update_user_theme,
)
from app.schemas.auth import (
    AuthSuccessResponse,
    ThemeUpdateRequest,
    UserLoginRequest,
    UserRegisterRequest,
    UserResponse,
)
from app.services.auth_service import (
    create_pre_auth_challenge,
    create_user_session_with_csrf,
    get_current_user,
    get_pre_auth_token_from_request,
    get_session_token_from_request,
    hash_password,
    invalidate_user_session,
    verify_password,
)
from app.services.csrf_service import generate_csrf_token, verify_csrf_token

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])

# In-memory sliding-window rate limiter for sensitive authentication endpoints
_auth_attempt_history: dict[str, list[float]] = defaultdict(list)


def check_auth_rate_limit(client_ip: str) -> None:
    """Enforces rate limits on authentication requests to prevent credential stuffing."""
    now = time.time()
    cutoff = now - AUTH_RATE_LIMIT_WINDOW_SECONDS

    # Clean old records
    attempts = [t for t in _auth_attempt_history[client_ip] if t > cutoff]
    attempts.append(now)
    _auth_attempt_history[client_ip] = attempts

    if len(attempts) > AUTH_RATE_LIMIT_REQUESTS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many authentication attempts. Please wait a minute before trying again."
        )


def set_auth_cookie(response: Response, token: str, max_age: int) -> None:
    """Configures secure HTTP-only session cookie on the response."""
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=max_age,
        expires=max_age,
        path="/",
        httponly=True,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE
    )


def set_csrf_cookie(response: Response, csrf_token: str, max_age: int) -> None:
    """Configures SameSite CSRF double-submit cookie readable by the SPA and mirrors header."""
    response.set_cookie(
        key=CSRF_COOKIE_NAME,
        value=csrf_token,
        max_age=max_age,
        expires=max_age,
        path="/",
        httponly=False,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE,
    )
    response.headers[CSRF_HEADER_NAME] = csrf_token


@router.get("/csrf")
async def get_csrf_token_endpoint(
    request: Request,
    response: Response,
    refresh: bool = False,
):
    """
    Issues or synchronizes a signed CSRF token cookie (codeguard_csrf) before login,
    registration, or during an active session, and clears stale invalid auth cookies.
    """
    existing_csrf = request.cookies.get(CSRF_COOKIE_NAME, "")
    session_id = request.cookies.get(SESSION_COOKIE_NAME, "")
    pre_auth_id = request.cookies.get(PRE_AUTH_COOKIE_NAME, "")

    if session_id:
        session_user = get_session_user(session_id)
        if session_user:
            current_csrf = session_user.get("csrf_token", "")
            if (
                not refresh
                and current_csrf
                and existing_csrf == current_csrf
                and verify_csrf_token(current_csrf, expected_binding=f"sess:{session_id}")
            ):
                set_csrf_cookie(response, current_csrf, CSRF_TOKEN_EXPIRE_SECONDS)
                return {"csrf_token": current_csrf, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}

            rotated = generate_csrf_token(binding=f"sess:{session_id}")
            update_session_csrf_token(session_id, rotated)
            set_csrf_cookie(response, rotated, CSRF_TOKEN_EXPIRE_SECONDS)
            return {"csrf_token": rotated, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}
        # Clear stale or expired session cookie so pre-login CSRF works cleanly
        response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax")

    if pre_auth_id:
        pre_auth = get_pre_auth_session(pre_auth_id)
        if pre_auth:
            current_csrf = pre_auth.get("csrf_token", "")
            if (
                not refresh
                and current_csrf
                and existing_csrf == current_csrf
                and verify_csrf_token(current_csrf, expected_binding=f"pre:{pre_auth_id}")
            ):
                set_csrf_cookie(response, current_csrf, CSRF_TOKEN_EXPIRE_SECONDS)
                return {"csrf_token": current_csrf, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}

            rotated = generate_csrf_token(binding=f"pre:{pre_auth_id}")
            update_pre_auth_csrf_token(pre_auth_id, rotated)
            set_csrf_cookie(response, rotated, CSRF_TOKEN_EXPIRE_SECONDS)
            return {"csrf_token": rotated, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}
        response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")

    if not refresh and existing_csrf and verify_csrf_token(existing_csrf, expected_binding="anon"):
        set_csrf_cookie(response, existing_csrf, CSRF_TOKEN_EXPIRE_SECONDS)
        return {"csrf_token": existing_csrf, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}

    token = generate_csrf_token(binding="anon")
    set_csrf_cookie(response, token, CSRF_TOKEN_EXPIRE_SECONDS)
    return {"csrf_token": token, "expires_in_seconds": CSRF_TOKEN_EXPIRE_SECONDS}


def set_pre_auth_cookie(response: Response, token: str, max_age: int) -> None:
    """Configures short-lived HTTP-only cookie for restricted pre-authentication 2FA flow."""
    response.set_cookie(
        key=PRE_AUTH_COOKIE_NAME,
        value=token,
        max_age=max_age,
        expires=max_age,
        path="/",
        httponly=True,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE,
    )


def _to_user_response(user_data: dict) -> UserResponse:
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


@router.post("/register", response_model=AuthSuccessResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: UserRegisterRequest, request: Request, response: Response):
    """
    Registers a new developer account using Argon2id password hashing.
    Always assigns standard 'user' role (never trusts client-supplied roles).
    Issues a secure HTTP-only session upon successful creation.
    """
    client_ip = request.client.host if request.client else "127.0.0.1"
    check_auth_rate_limit(client_ip)

    # Check for existing email address
    existing_user = get_user_by_email(payload.email)
    if existing_user:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists. Please sign in instead."
        )

    # Hash password with Argon2id
    pwd_hash = hash_password(payload.password)

    # Store user in database (always standard 'user' role)
    created = create_user(
        email=payload.email,
        password_hash=pwd_hash,
        full_name=payload.full_name,
        role="user",
    )

    # Create active session + CSRF token
    token, _, max_age, csrf_token = create_user_session_with_csrf(
        user_id=created["id"],
        remember_me=False,
        two_factor_verified=True,
    )
    set_auth_cookie(response, token, max_age)
    set_csrf_cookie(response, csrf_token, max_age)
    response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")

    log_security_audit_event(
        action="user_registered",
        user_email=created["email"],
        user_id=created["id"],
        ip_address=client_ip,
    )

    return AuthSuccessResponse(
        user=_to_user_response(created),
        message="Account created successfully.",
        status="authenticated",
        requires_2fa=False,
        requires_2fa_setup=False,
        role="user",
    )


@router.post("/login", response_model=AuthSuccessResponse)
async def login(payload: UserLoginRequest, request: Request, response: Response):
    """
    Authenticates account credentials against stored Argon2id hash.
    Enforces role-aware Two-Factor Authentication:
    - Administrators without 2FA receive a restricted pre-auth enrollment challenge.
    - Users/Admins with 2FA enabled receive a restricted pre-auth OTP challenge.
    - Normal users without 2FA complete login directly.
    Never issues a full access session before required 2FA verification.
    """
    client_ip = request.client.host if request.client else "127.0.0.1"
    check_auth_rate_limit(client_ip)

    user_data = get_user_by_email(payload.email)
    if not user_data:
        log_security_audit_event(
            action="login_failed",
            user_email=payload.email,
            ip_address=client_ip,
            details={"reason": "invalid_credentials"},
        )
        # Uniform rejection message prevents account enumeration
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your credentials."
        )

    if not verify_password(user_data["password_hash"], payload.password):
        log_security_audit_event(
            action="login_failed",
            user_email=user_data["email"],
            user_id=user_data["id"],
            ip_address=client_ip,
            details={"reason": "invalid_credentials"},
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password. Please check your credentials."
        )

    user_role = user_data.get("role", "user")
    two_factor_enabled = bool(user_data.get("two_factor_enabled", False))

    # Policy 1: Administrator without 2FA -> mandatory enrollment via restricted pre-auth session
    if user_role == "admin" and not two_factor_enabled:
        response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax")
        pre_auth_id, _, max_age, csrf_token = create_pre_auth_challenge(
            user_id=user_data["id"],
            purpose="2fa_enroll_admin",
            remember_me=payload.remember_me,
        )
        set_pre_auth_cookie(response, pre_auth_id, max_age)
        set_csrf_cookie(response, csrf_token, max_age)
        log_security_audit_event(
            action="admin_2fa_enrollment_required",
            user_email=user_data["email"],
            user_id=user_data["id"],
            ip_address=client_ip,
        )
        return AuthSuccessResponse(
            user=None,
            message="Administrator accounts require Two-Factor Authentication enrollment before accessing the dashboard.",
            status="2fa_setup_required",
            requires_2fa=True,
            requires_2fa_setup=True,
            role="admin",
            expires_in_seconds=max_age,
        )

    # Policy 2: Any user/admin with 2FA enabled -> restricted pre-auth OTP challenge
    if two_factor_enabled:
        response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax")
        pre_auth_id, _, max_age, csrf_token = create_pre_auth_challenge(
            user_id=user_data["id"],
            purpose="2fa_verify",
            remember_me=payload.remember_me,
        )
        set_pre_auth_cookie(response, pre_auth_id, max_age)
        set_csrf_cookie(response, csrf_token, max_age)
        log_security_audit_event(
            action="2fa_challenge_issued",
            user_email=user_data["email"],
            user_id=user_data["id"],
            ip_address=client_ip,
            details={"role": user_role},
        )
        return AuthSuccessResponse(
            user=None,
            message="Please enter the 6-digit verification code from your authenticator app.",
            status="2fa_required",
            requires_2fa=True,
            requires_2fa_setup=False,
            role=user_role,
            expires_in_seconds=max_age,
        )

    # Policy 3: Normal user with 2FA disabled -> issue full authenticated session
    token, _, max_age, csrf_token = create_user_session_with_csrf(
        user_id=user_data["id"],
        remember_me=payload.remember_me,
        two_factor_verified=True,
    )
    set_auth_cookie(response, token, max_age)
    set_csrf_cookie(response, csrf_token, max_age)
    response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")

    log_security_audit_event(
        action="login_succeeded",
        user_email=user_data["email"],
        user_id=user_data["id"],
        ip_address=client_ip,
        details={"role": user_role, "two_factor": False},
    )

    return AuthSuccessResponse(
        user=_to_user_response(user_data),
        message="Sign in successful.",
        status="authenticated",
        requires_2fa=False,
        requires_2fa_setup=False,
        role=user_role,
    )


@router.post("/logout")
async def logout(request: Request, response: Response):
    """
    Terminates the current session and any pre-auth session, removes them from SQLite,
    and clears all authentication cookies.
    """
    token = get_session_token_from_request(request)
    if token:
        invalidate_user_session(token)

    pre_auth_token = get_pre_auth_token_from_request(request)
    if pre_auth_token:
        consume_pre_auth_session(pre_auth_token)

    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/", samesite="lax")
    response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")
    response.delete_cookie(key=CSRF_COOKIE_NAME, path="/", samesite="lax")

    return {"message": "Signed out successfully."}


@router.get("/me", response_model=UserResponse)
async def get_current_user_profile(user: UserResponse = Depends(get_current_user)):
    """
    Protected endpoint: returns the authenticated user's profile.
    Rejects unauthorized access with HTTP 401.
    """
    return user


@router.put("/theme", response_model=UserResponse)
async def update_user_theme_preference(
    payload: ThemeUpdateRequest,
    current_user: UserResponse = Depends(get_current_user)
):
    """
    Protected endpoint: updates the authenticated user's UI theme preference (system, light, dark).
    Persists setting in database and returns updated profile.
    """
    update_user_theme(current_user.id, payload.theme_preference)
    user_data = get_user_by_id(current_user.id)
    if not user_data:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    return _to_user_response(user_data)
