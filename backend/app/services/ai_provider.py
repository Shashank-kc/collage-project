"""
CodeGuard AI - AI Provider Manager
==================================
Manages the local LM Studio AI service as the sole, dedicated AI provider.
All inference is executed locally through LM Studio with zero cloud fallback.
"""

import os
from typing import Any, Dict, List, Optional, Tuple, Protocol

from app.config import (
    AI_PROVIDER,
    LM_STUDIO_BASE_URL,
    LM_STUDIO_MODEL,
)
from app.services.lm_studio_service import lm_studio_service, LMStudioService


class AIServiceProtocol(Protocol):
    """Protocol defining the standard interface for CodeGuard AI provider."""

    @property
    def model(self) -> str:
        ...

    @property
    def is_configured(self) -> bool:
        ...

    def check_availability(self) -> Tuple[bool, str]:
        ...

    def generate_chat_response(
        self,
        user_message: str,
        conversation_history: List[Dict[str, str]],
        finding_context: Optional[Dict[str, Any]] = None,
        include_code: bool = False,
    ) -> str:
        ...

    def generate_chat_completion(
        self,
        messages: List[Dict[str, str]],
    ) -> str:
        ...


def get_active_provider_name() -> str:
    """Returns the active AI provider name ('lm_studio')."""
    return "lm_studio"


def get_ai_service(provider_override: Optional[str] = None) -> LMStudioService:
    """
    Returns the active AI service instance.
    LM Studio is the exclusive local provider; no cloud fallback is permitted.
    """
    return lm_studio_service


def get_ai_status() -> Dict[str, Any]:
    """
    Returns public status information for the active LM Studio AI provider.
    Never leaks internal credentials or server paths.
    """
    service = lm_studio_service
    is_available, message = service.check_availability()

    return {
        "provider": "lm_studio",
        "model": service.model,
        "available": is_available,
        "message": message,
        "base_url": service.base_url,
    }
