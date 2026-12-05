"""
CodeGuard AI - AI Assistant API Endpoints
=========================================
Provides endpoints for AI conversations, message history, status,
and per-user rate limiting, strictly isolated to the authenticated user.
"""

from collections import defaultdict
import json
import logging
import math
import os
import threading
import time
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse

from app.config import (
    AI_RATE_LIMIT_REQUESTS,
    AI_RATE_LIMIT_WINDOW_SECONDS,
)
from app.database.session import (
    create_conversation,
    delete_conversation,
    delete_message,
    get_conversation,
    get_conversation_messages,
    get_user_conversations,
    save_message,
)
from app.schemas.assistant import (
    AIStatusResponse,
    ChatMessageRequest,
    ChatMessageResponse,
    ConversationDetail,
    ConversationSummary,
    FindingContextModel,
)
from app.schemas.auth import UserResponse
from app.services.auth_service import get_current_user
from app.services.ai_provider import get_ai_service, get_ai_status

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/assistant", tags=["AI Assistant"])


class AIRateLimiter:
    """
    Thread-safe, sliding-window rate limiter per authenticated user.
    Tracks requests per user without leaking memory, without penalizing
    users for rejected requests, and provides exact cooldown periods.
    """
    def __init__(self, max_requests: Optional[int] = None, window_seconds: Optional[int] = None):
        self._custom_max_requests = max_requests
        self._custom_window_seconds = window_seconds
        self._history: dict[int, list[float]] = defaultdict(list)
        self._lock = threading.Lock()

    @property
    def max_requests(self) -> int:
        if self._custom_max_requests is not None:
            return self._custom_max_requests
        return int(os.getenv("CODEGUARD_AI_RATE_LIMIT", str(AI_RATE_LIMIT_REQUESTS)))

    @property
    def window_seconds(self) -> int:
        if self._custom_window_seconds is not None:
            return self._custom_window_seconds
        return int(os.getenv("CODEGUARD_AI_RATE_LIMIT_WINDOW_SECONDS", str(AI_RATE_LIMIT_WINDOW_SECONDS)))

    def check(self, user_id: int) -> tuple[bool, int, int]:
        """
        Evaluates whether a request from user_id is permitted under the sliding window.
        Returns:
            (allowed: bool, retry_after_seconds: int, remaining_requests: int)
        """
        now = time.time()
        cutoff = now - self.window_seconds

        with self._lock:
            # 1. Periodic cleanup of expired users to prevent memory leaks
            self._cleanup_expired(cutoff)

            # 2. Prune old timestamps for this user
            timestamps = [t for t in self._history.get(user_id, []) if t > cutoff]

            if len(timestamps) >= self.max_requests:
                # Calculate remaining cooldown until the oldest request leaves the window
                oldest = timestamps[0]
                retry_after = max(1, min(self.window_seconds, math.ceil(oldest + self.window_seconds - now)))
                self._history[user_id] = timestamps  # Do NOT append now! Do not penalize for rejected retries!
                return False, retry_after, 0

            # Request is allowed: record timestamp
            timestamps.append(now)
            self._history[user_id] = timestamps
            remaining = max(0, self.max_requests - len(timestamps))
            return True, 0, remaining

    def reset(self, user_id: Optional[int] = None) -> None:
        """Resets rate limit counter for a specific user, or all users if user_id is None."""
        with self._lock:
            if user_id is None:
                self._history.clear()
            else:
                self._history.pop(user_id, None)

    def _cleanup_expired(self, cutoff: float) -> None:
        """Removes users who have no timestamps within the active sliding window."""
        expired_users = [
            u for u, ts in list(self._history.items())
            if not ts or ts[-1] <= cutoff
        ]
        for u in expired_users:
            del self._history[u]


ai_rate_limiter = AIRateLimiter()
# Backward compatibility alias for conftest.py test fixture
_ai_user_request_history = ai_rate_limiter._history


def check_ai_rate_limit(user_id: int) -> None:
    """Enforces rate limiting on AI requests per user to prevent quota exhaustion."""
    allowed, retry_after, remaining = ai_rate_limiter.check(user_id)
    if not allowed:
        headers = {
            "Retry-After": str(retry_after),
            "X-RateLimit-Limit": str(ai_rate_limiter.max_requests),
            "X-RateLimit-Remaining": "0",
            "X-RateLimit-Reset": str(int(time.time() + retry_after)),
        }
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded: You can make up to {ai_rate_limiter.max_requests} AI requests per minute. Please pause for {retry_after} second{'s' if retry_after != 1 else ''} before trying again.",
            headers=headers
        )


@router.get("/status", response_model=AIStatusResponse)
async def get_assistant_status():
    """
    Returns public status of the active AI Assistant integration (LM Studio).
    Never exposes API secrets or internal keys.
    """
    status_info = get_ai_status()
    return AIStatusResponse(**status_info)


@router.get("/conversations", response_model=List[ConversationSummary])
async def list_conversations(current_user: UserResponse = Depends(get_current_user)):
    """
    Returns all AI conversation threads belonging exclusively to the authenticated user.
    """
    rows = get_user_conversations(current_user.id)
    return [
        ConversationSummary(
            id=r["id"],
            title=r["title"],
            created_at=r["created_at"],
            updated_at=r["updated_at"]
        )
        for r in rows
    ]


@router.post("/conversations", response_model=ConversationSummary, status_code=status.HTTP_201_CREATED)
async def start_new_conversation(
    title: Optional[str] = "New Conversation",
    current_user: UserResponse = Depends(get_current_user)
):
    """Creates a new empty conversation thread for the authenticated user."""
    conv_id = f"conv_{uuid.uuid4().hex[:16]}"
    clean_title = (title or "New Conversation").strip()[:80]
    conv = create_conversation(conv_id, current_user.id, clean_title)
    return ConversationSummary(
        id=conv["id"],
        title=conv["title"],
        created_at=conv["created_at"],
        updated_at=conv["updated_at"]
    )


@router.get("/conversations/{conversation_id}", response_model=ConversationDetail)
async def get_conversation_history(
    conversation_id: str,
    current_user: UserResponse = Depends(get_current_user)
):
    """
    Retrieves full message history for a conversation thread.
    Enforces authorization: returns 404 if conversation belongs to another user.
    """
    conv = get_conversation(conversation_id, current_user.id)
    if not conv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found or access is unauthorized."
        )

    raw_messages = get_conversation_messages(conversation_id, current_user.id) or []
    messages = []
    for m in raw_messages:
        finding_ctx = None
        if m.get("finding_context"):
            try:
                parsed = json.loads(m["finding_context"])
                finding_ctx = FindingContextModel(**parsed)
            except Exception:
                pass

        messages.append(
            ChatMessageResponse(
                id=m["id"],
                conversation_id=m["conversation_id"],
                sender=m["sender"],
                content=m["content"],
                created_at=m["created_at"],
                finding_context=finding_ctx,
                is_ai=(m["sender"] == "assistant")
            )
        )

    return ConversationDetail(
        id=conv["id"],
        title=conv["title"],
        created_at=conv["created_at"],
        updated_at=conv["updated_at"],
        messages=messages
    )


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_200_OK)
async def delete_conversation_endpoint(
    conversation_id: str,
    current_user: UserResponse = Depends(get_current_user)
):
    """
    Deletes an AI conversation thread and all contained messages.
    Enforces strict user ownership verification.
    """
    success = delete_conversation(conversation_id, current_user.id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found or access is unauthorized."
        )
    return {"message": "Conversation deleted successfully."}


@router.post("/chat", response_model=ChatMessageResponse)
async def send_chat_message(
    payload: ChatMessageRequest,
    current_user: UserResponse = Depends(get_current_user)
):
    """
    Authenticated chat endpoint: accepts user question/prompt, optionally
    enclosing scanner finding context, and returns LM Studio assistant response.
    """
    check_ai_rate_limit(current_user.id)

    # 1. Resolve or create conversation
    conv_id = payload.conversation_id
    created_new_conv = False
    if not conv_id:
        # Create fresh conversation thread with title from prompt
        title_summary = payload.message.strip()[:40]
        if len(payload.message.strip()) > 40:
            title_summary += "..."
        conv_id = f"conv_{uuid.uuid4().hex[:16]}"
        create_conversation(conv_id, current_user.id, title_summary)
        created_new_conv = True
    else:
        # Verify ownership of existing conversation
        existing = get_conversation(conv_id, current_user.id)
        if not existing:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found or access is unauthorized."
            )

    # 2. Serialize finding context if present
    finding_json_str = None
    finding_dict = None
    if payload.finding_context:
        finding_dict = payload.finding_context.model_dump()
        finding_json_str = json.dumps(finding_dict)

    # 3. Store user message in database
    user_msg_id = f"msg_{uuid.uuid4().hex[:16]}"
    save_message(
        msg_id=user_msg_id,
        conv_id=conv_id,
        sender="user",
        content=payload.message,
        finding_context=finding_json_str
    )

    # 4. Fetch recent conversation history for LLM context
    history_rows = get_conversation_messages(conv_id, current_user.id) or []
    history_context = [
        {"sender": r["sender"], "content": r["content"]}
        for r in history_rows[:-1]  # Exclude the just-added user message
    ]

    # 5. Invoke configured AI service with robust error handling and rollback on failure
    ai_service = get_ai_service()
    try:
        assistant_content = ai_service.generate_chat_response(
            user_message=payload.message,
            conversation_history=history_context,
            finding_context=finding_dict,
            include_code=payload.include_code
        )
    except ValueError as val_err:
        # Roll back orphaned user message and new conversation on error
        delete_message(user_msg_id)
        if created_new_conv:
            delete_conversation(conv_id, current_user.id)

        error_msg = str(val_err)
        if "rate limit" in error_msg.lower() or "quota" in error_msg.lower():
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=error_msg
            )
        elif any(k in error_msg.lower() for k in ("not configured", "unavailable", "unreachable", "not running", "not loaded", "not installed", "not found")):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=error_msg
            )
        elif "timed out" in error_msg.lower():
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=error_msg
            )
        else:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=error_msg
            )
    except Exception as exc:
        delete_message(user_msg_id)
        if created_new_conv:
            delete_conversation(conv_id, current_user.id)
        raise exc

    # 6. Store assistant response in database
    asst_msg_id = f"msg_{uuid.uuid4().hex[:16]}"
    saved_asst = save_message(
        msg_id=asst_msg_id,
        conv_id=conv_id,
        sender="assistant",
        content=assistant_content,
        finding_context=None
    )

    return ChatMessageResponse(
        id=asst_msg_id,
        conversation_id=conv_id,
        sender="assistant",
        content=assistant_content,
        created_at=saved_asst["created_at"],
        finding_context=payload.finding_context,
        is_ai=True
    )
