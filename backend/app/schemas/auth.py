"""
CodeGuard AI - Authentication Request & Response Schemas
========================================================
Validates user registration, login payloads, and returns sanitized user identities.
"""

import re
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field, field_validator, model_validator

EMAIL_REGEX = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+$")


class UserRegisterRequest(BaseModel):
    """Payload for user account creation."""
    full_name: str = Field(..., min_length=2, max_length=100, description="User's real or display name")
    email: str = Field(..., description="Valid personal or work email address")
    password: str = Field(..., min_length=8, max_length=128, description="Strong password (at least 8 chars)")

    @field_validator("full_name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("Full name cannot be empty or whitespace.")
        return trimmed

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        clean = v.strip().lower()
        if not clean or not EMAIL_REGEX.match(clean):
            raise ValueError("Invalid email address format.")
        return clean

    @field_validator("password")
    @classmethod
    def validate_password_strength(cls, v: str) -> str:
        if len(v) < 8:
            raise ValueError("Password must be at least 8 characters long.")
        if v.isdigit() or v.isalpha():
            raise ValueError("Password must contain both letters and numbers/symbols.")
        return v


class UserLoginRequest(BaseModel):
    """Payload for account credential authentication."""
    email: str = Field(..., description="Registered email address")
    password: str = Field(..., min_length=1, max_length=128, description="Account password")
    remember_me: bool = Field(default=False, description="Persist session for extended period")

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        clean = v.strip().lower()
        if not clean or not EMAIL_REGEX.match(clean):
            raise ValueError("Invalid email address format.")
        return clean


class UserResponse(BaseModel):
    """Sanitized public user profile. Password hash and 2FA secrets are never exposed."""
    id: int
    email: str
    full_name: str
    created_at: str
    theme_preference: str = Field(default="system", description="User UI theme preference: light, dark, or system")
    role: str = Field(default="user", description="Account role: user or admin")
    two_factor_enabled: bool = Field(default=False, description="Whether Two-Factor Authentication is enabled")
    two_factor_confirmed_at: Optional[str] = Field(default=None, description="ISO timestamp when 2FA was confirmed")


class ThemeUpdateRequest(BaseModel):
    """Request payload to update user theme preference."""
    theme_preference: str = Field(..., description="Theme setting: 'light', 'dark', or 'system'")

    @field_validator("theme_preference")
    @classmethod
    def validate_theme(cls, v: str) -> str:
        clean = v.strip().lower()
        if clean not in ("light", "dark", "system"):
            raise ValueError("Theme preference must be 'light', 'dark', or 'system'.")
        return clean


class AuthSuccessResponse(BaseModel):
    """Successful authentication or 2FA challenge response payload."""
    user: Optional[UserResponse] = None
    message: str
    status: str = Field(default="authenticated")
    requires_2fa: bool = Field(default=False)
    requires_2fa_setup: bool = Field(default=False)
    role: Optional[str] = None
    expires_in_seconds: Optional[int] = None


class TwoFactorSetupResponse(BaseModel):
    """Response containing QR code image data URL and manual key for initial enrollment."""
    qr_code_data_url: str
    manual_entry_key: str
    issuer: str
    account_name: str
    message: str


class TwoFactorVerifySetupRequest(BaseModel):
    """Payload to verify initial 6-digit TOTP and activate 2FA."""
    otp_code: str = Field(..., min_length=6, max_length=10, description="Six-digit TOTP verification code")

    @field_validator("otp_code")
    @classmethod
    def validate_otp(cls, v: str) -> str:
        clean = re.sub(r"\s+", "", v)
        if not re.fullmatch(r"\d{6}", clean):
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return clean


class TwoFactorVerifySetupResponse(BaseModel):
    """Response after completing 2FA setup, including one-time recovery codes."""
    user: UserResponse
    backup_codes: List[str]
    message: str


class TwoFactorVerifyLoginRequest(BaseModel):
    """Payload to complete login using either a 6-digit TOTP or a single-use backup code."""
    otp_code: Optional[str] = Field(default=None, description="Six-digit authenticator OTP code")
    backup_code: Optional[str] = Field(default=None, description="Single-use recovery backup code")

    @field_validator("otp_code")
    @classmethod
    def validate_otp(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = re.sub(r"\s+", "", v)
        if not clean:
            return None
        if not re.fullmatch(r"\d{6}", clean):
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return clean

    @field_validator("backup_code")
    @classmethod
    def validate_backup_code(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip().upper()
        if not clean:
            return None
        stripped = clean.replace("-", "").replace(" ", "")
        if not re.fullmatch(r"[A-Z0-9]{6,20}", stripped):
            raise ValueError("Invalid recovery code format.")
        return clean

    @model_validator(mode="after")
    def validate_choice(self) -> "TwoFactorVerifyLoginRequest":
        if not self.otp_code and not self.backup_code:
            raise ValueError("Either otp_code or backup_code must be provided.")
        if self.otp_code and self.backup_code:
            raise ValueError("Provide either otp_code or backup_code, not both.")
        return self


class TwoFactorDisableRequest(BaseModel):
    """Payload to disable optional 2FA for normal users (requires current password)."""
    password: str = Field(..., min_length=1, max_length=128)
    otp_code: Optional[str] = Field(default=None)

    @field_validator("otp_code")
    @classmethod
    def validate_otp(cls, v: Optional[str]) -> Optional[str]:
        if v is None or not v.strip():
            return None
        clean = re.sub(r"\s+", "", v)
        if not re.fullmatch(r"\d{6}", clean):
            raise ValueError("OTP code must be a 6-digit numeric code.")
        return clean


class TwoFactorRegenerateBackupCodesRequest(BaseModel):
    """Payload to regenerate single-use backup codes (requires password confirmation)."""
    password: str = Field(..., min_length=1, max_length=128)


class TwoFactorBackupCodesResponse(BaseModel):
    """Newly generated one-time recovery codes."""
    backup_codes: List[str]
    remaining_count: int
    message: str


class SecurityActivityItem(BaseModel):
    """Sanitized authentication & 2FA audit event."""
    id: int
    action: str
    ip_address: Optional[str] = None
    details: Dict[str, Any] = Field(default_factory=dict)
    timestamp: str


class TwoFactorStatusResponse(BaseModel):
    """Current 2FA status, policy enforcement, and recent security activity."""
    enabled: bool
    mandatory: bool
    can_disable: bool
    role: str
    confirmed_at: Optional[str] = None
    backup_codes_remaining: int
    locked_until: Optional[str] = None
    failed_attempts: int = 0
    recent_activity: List[SecurityActivityItem] = Field(default_factory=list)

