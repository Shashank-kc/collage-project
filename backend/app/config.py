"""
CodeGuard AI - Backend Configuration
====================================
Contains application settings, limits, security controls, and tool paths.
"""

from pathlib import Path
import os
import shutil
import sys
from typing import List

try:
    from dotenv import load_dotenv
    # Base directories
    BACKEND_DIR = Path(__file__).resolve().parent.parent
    load_dotenv(BACKEND_DIR / ".env")
    load_dotenv(BACKEND_DIR.parent / ".env")
except ImportError:
    BACKEND_DIR = Path(__file__).resolve().parent.parent

# Database configuration
DATABASE_PATH = BACKEND_DIR / "codeguard.db"

# Security & payload limits
# Configurable backend safeguard for memory, execution time, and system stability (default: 10 MB)
DEFAULT_MAX_CODE_SIZE_BYTES = 10 * 1024 * 1024
MAX_CODE_SIZE_BYTES = int(os.getenv("CODEGUARD_MAX_CODE_SIZE_BYTES", str(DEFAULT_MAX_CODE_SIZE_BYTES)))

# Subprocess execution timeout in seconds to prevent resource exhaustion/hanging
ANALYSIS_TIMEOUT_SECONDS = 15

# Rate limiting controls (per client IP)
# 30 requests per 60 seconds
RATE_LIMIT_REQUESTS = int(os.getenv("CODEGUARD_RATE_LIMIT_REQUESTS", "30"))
RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("CODEGUARD_RATE_LIMIT_WINDOW_SECONDS", "60"))

# Auth & Session Configuration
SESSION_COOKIE_NAME = "codeguard_session"
PRE_AUTH_COOKIE_NAME = "codeguard_pre_auth"
CSRF_COOKIE_NAME = "codeguard_csrf"
CSRF_HEADER_NAME = "X-CSRF-Token"
CSRF_TOKEN_EXPIRE_SECONDS = int(os.getenv("CODEGUARD_CSRF_EXPIRE_SECONDS", "3600"))
CSRF_KEY_FILE_PATH = BACKEND_DIR / ".codeguard_csrf.key"
SESSION_EXPIRE_DAYS = int(os.getenv("CODEGUARD_SESSION_EXPIRE_DAYS", "7"))
PRE_AUTH_EXPIRE_SECONDS = int(os.getenv("CODEGUARD_PRE_AUTH_EXPIRE_SECONDS", "300"))
SESSION_COOKIE_SECURE = os.getenv("CODEGUARD_SESSION_SECURE", "false").lower() == "true"
AUTH_RATE_LIMIT_REQUESTS = int(os.getenv("CODEGUARD_AUTH_RATE_LIMIT", "10"))
AUTH_RATE_LIMIT_WINDOW_SECONDS = 60

# Two-Factor Authentication (SecureAuth v3.0)
TWO_FACTOR_ISSUER = os.getenv("CODEGUARD_2FA_ISSUER", "CodeGuard AI")
TWO_FACTOR_MAX_ATTEMPTS = int(os.getenv("CODEGUARD_2FA_MAX_ATTEMPTS", "5"))
TWO_FACTOR_LOCKOUT_MINUTES = int(os.getenv("CODEGUARD_2FA_LOCKOUT_MINUTES", "15"))
TWO_FACTOR_RATE_LIMIT_REQUESTS = int(os.getenv("CODEGUARD_2FA_RATE_LIMIT", "10"))
TWO_FACTOR_RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("CODEGUARD_2FA_RATE_LIMIT_WINDOW_SECONDS", "60"))
TOTP_KEY_FILE_PATH = BACKEND_DIR / ".codeguard_totp.key"

# AI Assistant Configuration (LM Studio Local Inference)
AI_PROVIDER = os.getenv("AI_PROVIDER", "lm_studio").lower().strip()
LM_STUDIO_BASE_URL = os.getenv("LM_STUDIO_BASE_URL", "http://127.0.0.1:1234/v1").rstrip("/")
LM_STUDIO_MODEL = os.getenv("LM_STUDIO_MODEL", "qwen2.5-coder-3b-instruct")
LM_STUDIO_TIMEOUT_SECONDS = int(os.getenv("LM_STUDIO_TIMEOUT", "120"))

AI_RATE_LIMIT_REQUESTS = int(os.getenv("CODEGUARD_AI_RATE_LIMIT", "10"))
AI_RATE_LIMIT_WINDOW_SECONDS = int(os.getenv("CODEGUARD_AI_RATE_LIMIT_WINDOW_SECONDS", "60"))
AI_MAX_PROMPT_CHARS = 10000
AI_MAX_RESPONSE_TOKENS = 1500

# Allowed CORS origins for frontend-backend communication
# In production, specify exact origins via CODEGUARD_CORS_ORIGINS (comma-separated).
# Wildcards are strictly avoided by default.
def get_cors_origins() -> List[str]:
    raw_env = os.getenv("CODEGUARD_CORS_ORIGINS", "")
    if raw_env.strip():
        return [origin.strip() for origin in raw_env.split(",") if origin.strip()]
    return [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

CORS_ORIGINS = get_cors_origins()

def get_executable_path(name: str) -> str:
    """
    Locates an executable (e.g., 'ruff' or 'bandit') in the current Python
    virtual environment or the system PATH.
    """
    # Check current virtual environment's Scripts (Windows) or bin (Linux/Mac)
    venv_dir = Path(sys.prefix)
    windows_bin = venv_dir / "Scripts" / f"{name}.exe"
    posix_bin = venv_dir / "bin" / name

    if windows_bin.exists():
        return str(windows_bin)
    if posix_bin.exists():
        return str(posix_bin)

    # Fallback to system PATH
    system_path = shutil.which(name)
    if system_path:
        return system_path

    # Default to just the command name
    return name

RUFF_PATH = get_executable_path("ruff")
BANDIT_PATH = get_executable_path("bandit")
