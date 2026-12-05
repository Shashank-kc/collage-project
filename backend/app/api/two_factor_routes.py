"""
CodeGuard AI v3.0 - Two-Factor Authentication API Endpoints
===========================================================
Provides endpoints for TOTP enrollment, activation, login challenge
verification, backup code regeneration, status inspection, and disabling
(for non-admin accounts only).
"""

from collections import defaultdict
import time
from typing import Callable
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.config import (
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME,
    PRE_AUTH_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    SESSION_COOKIE_SECURE,
    TWO_FACTOR_RATE_LIMIT_REQUESTS,
    TWO_FACTOR_RATE_LIMIT_WINDOW_SECONDS,
)
from app.database.session import (
    consume_pre_auth_session,
    get_pre_auth_session,
    get_user_by_id,
)
from app.schemas.auth import (
    AuthSuccessResponse,
    TwoFactorBackupCodesResponse,
    TwoFactorDisableRequest,
    TwoFactorRegenerateBackupCodesRequest,
    TwoFactorSetupResponse,
    TwoFactorStatusResponse,
    TwoFactorVerifyLoginRequest,
    TwoFactorVerifySetupRequest,
    TwoFactorVerifySetupResponse,
    UserResponse,
)
from app.services.auth_service import (
    create_user_session_with_csrf,
    get_auth_context_for_2fa_setup,
    get_current_user,
    get_pre_auth_token_from_request,
)
from app.services.two_factor_service import (
    disable_2fa_for_user,
    get_two_factor_status,
    initiate_2fa_setup,
    regenerate_backup_codes_for_user,
    verify_2fa_login_challenge,
    verify_and_activate_2fa_setup,
)

router = APIRouter(prefix="/api/v1/auth/2fa", tags=["Two-Factor Authentication"])
alias_router = APIRouter(prefix="/auth/2fa", tags=["Two-Factor Authentication"], include_in_schema=False)

# Sliding-window rate limiter dedicated to 2FA endpoints
_two_factor_attempt_history: dict[str, list[float]] = defaultdict(list)


def check_2fa_rate_limit(client_ip: str) -> None:
    """Enforces sliding-window rate limiting on 2FA verification and setup endpoints."""
    now = time.time()
    cutoff = now - TWO_FACTOR_RATE_LIMIT_WINDOW_SECONDS
    attempts = [t for t in _two_factor_attempt_history[client_ip] if t > cutoff]
    if len(attempts) >= TWO_FACTOR_RATE_LIMIT_REQUESTS:
        oldest = attempts[0]
        retry_after = max(1, int(oldest + TWO_FACTOR_RATE_LIMIT_WINDOW_SECONDS - now))
        _two_factor_attempt_history[client_ip] = attempts
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many two-factor authentication attempts. Please wait before trying again.",
            headers={"Retry-After": str(retry_after)},
        )
    attempts.append(now)
    _two_factor_attempt_history[client_ip] = attempts


def _set_full_session_cookies(response: Response, token: str, csrf_token: str, max_age: int) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=max_age,
        expires=max_age,
        path="/",
        httponly=True,
        samesite="lax",
        secure=SESSION_COOKIE_SECURE,
    )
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
    response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")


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


def _register_2fa_endpoints(target_router: APIRouter) -> None:
    @target_router.post("/setup", response_model=TwoFactorSetupResponse)
    async def setup_two_factor(
        request: Request,
        auth_ctx: dict = Depends(get_auth_context_for_2fa_setup),
    ):
        """
        Generates a TOTP secret (encrypted at rest) and QR code for authenticator enrollment.
        Available to authenticated users enabling optional 2FA and to admins completing
        mandatory 2FA enrollment via a restricted pre-auth session.
        """
        client_ip = request.client.host if request.client else "127.0.0.1"
        check_2fa_rate_limit(client_ip)

        user_id = auth_ctx["user"]["id"]
        result = initiate_2fa_setup(user_id=user_id, ip_address=client_ip)
        return TwoFactorSetupResponse(**result)

    @target_router.post("/verify-setup", response_model=TwoFactorVerifySetupResponse)
    async def verify_two_factor_setup(
        payload: TwoFactorVerifySetupRequest,
        request: Request,
        response: Response,
        auth_ctx: dict = Depends(get_auth_context_for_2fa_setup),
    ):
        """
        Verifies the initial 6-digit OTP, activates 2FA, generates single-use recovery codes,
        and upgrades mandatory admin pre-auth sessions to a full authenticated session.
        """
        client_ip = request.client.host if request.client else "127.0.0.1"
        check_2fa_rate_limit(client_ip)

        user_id = auth_ctx["user"]["id"]
        updated_user, backup_codes = verify_and_activate_2fa_setup(
            user_id=user_id,
            otp_code=payload.otp_code,
            ip_address=client_ip,
        )

        if auth_ctx["mode"] == "pre_auth_enroll" and auth_ctx.get("pre_auth"):
            pre_auth = auth_ctx["pre_auth"]
            if not consume_pre_auth_session(pre_auth["pre_auth_id"]):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Authentication session already consumed or expired. Please sign in again.",
                )
            token, _, max_age, csrf_token = create_user_session_with_csrf(
                user_id=user_id,
                remember_me=bool(pre_auth.get("remember_me", False)),
                two_factor_verified=True,
            )
            _set_full_session_cookies(response, token, csrf_token, max_age)

        return TwoFactorVerifySetupResponse(
            user=_to_user_response(updated_user),
            backup_codes=backup_codes,
            message="Two-Factor Authentication is now active. Store your recovery codes in a secure place.",
        )

    @target_router.post("/verify-login", response_model=AuthSuccessResponse)
    async def verify_two_factor_login(
        payload: TwoFactorVerifyLoginRequest,
        request: Request,
        response: Response,
    ):
        """
        Completes login for 2FA-enabled accounts by verifying either a 6-digit TOTP
        or a single-use recovery backup code against a valid short-lived pre-auth session.
        """
        client_ip = request.client.host if request.client else "127.0.0.1"
        check_2fa_rate_limit(client_ip)

        pre_auth_token = get_pre_auth_token_from_request(request)
        if not pre_auth_token:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="No active two-factor authentication session. Please sign in again.",
            )

        pre_auth = get_pre_auth_session(pre_auth_token)
        if not pre_auth:
            response.delete_cookie(key=PRE_AUTH_COOKIE_NAME, path="/", samesite="lax")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication session expired or invalid. Please sign in again.",
            )

        if pre_auth["purpose"] != "2fa_verify":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Complete mandatory Two-Factor Authentication enrollment before login verification.",
            )

        verify_2fa_login_challenge(
            user_id=pre_auth["user_id"],
            otp_code=payload.otp_code,
            backup_code=payload.backup_code,
            ip_address=client_ip,
        )

        if not consume_pre_auth_session(pre_auth["pre_auth_id"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication session has already been used. Please sign in again.",
            )

        user_data = get_user_by_id(pre_auth["user_id"])
        if not user_data:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

        token, _, max_age, csrf_token = create_user_session_with_csrf(
            user_id=pre_auth["user_id"],
            remember_me=bool(pre_auth.get("remember_me", False)),
            two_factor_verified=True,
        )
        _set_full_session_cookies(response, token, csrf_token, max_age)

        return AuthSuccessResponse(
            user=_to_user_response(user_data),
            message="Sign in successful.",
            status="authenticated",
            requires_2fa=False,
            requires_2fa_setup=False,
            role=user_data.get("role", "user"),
        )

    @target_router.post("/disable")
    async def disable_two_factor(
        payload: TwoFactorDisableRequest,
        request: Request,
        current_user: UserResponse = Depends(get_current_user),
    ):
        """
        Disables optional 2FA for normal users after password confirmation.
        Blocked with HTTP 403 for administrator accounts.
        """
        client_ip = request.client.host if request.client else "127.0.0.1"
        check_2fa_rate_limit(client_ip)

        disable_2fa_for_user(
            user_id=current_user.id,
            password=payload.password,
            otp_code=payload.otp_code,
            ip_address=client_ip,
        )
        return {
            "message": "Two-Factor Authentication has been disabled for your account.",
            "enabled": False,
        }

    @target_router.post("/backup-codes/regenerate", response_model=TwoFactorBackupCodesResponse)
    async def regenerate_backup_codes(
        payload: TwoFactorRegenerateBackupCodesRequest,
        request: Request,
        current_user: UserResponse = Depends(get_current_user),
    ):
        """Generates new single-use Argon2id-hashed recovery codes, invalidating old ones."""
        client_ip = request.client.host if request.client else "127.0.0.1"
        check_2fa_rate_limit(client_ip)

        codes = regenerate_backup_codes_for_user(
            user_id=current_user.id,
            password=payload.password,
            ip_address=client_ip,
        )
        return TwoFactorBackupCodesResponse(
            backup_codes=codes,
            remaining_count=len(codes),
            message="New recovery codes generated. Previous unused codes are no longer valid.",
        )

    @target_router.get("/status", response_model=TwoFactorStatusResponse)
    async def two_factor_status(
        current_user: UserResponse = Depends(get_current_user),
    ):
        """Returns 2FA enrollment state, role policy, remaining recovery codes, and security activity."""
        status_data = get_two_factor_status(current_user.id)
        return TwoFactorStatusResponse(**status_data)


_register_2fa_endpoints(router)
_register_2fa_endpoints(alias_router)
