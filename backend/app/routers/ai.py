"""Multi-provider AI Analyst chat, settings, hardware advisor, and session management endpoints."""

from __future__ import annotations

import contextlib
import json
import logging
from typing import Any, Callable, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator

from app.ai.config import get_public_ai_settings, load_ai_settings, save_ai_settings
from app.ai.dispatcher import list_ai_provider_models, stream_ai_reply, test_ai_connection
from app.ai.hardware import detect_local_llm_hardware
from app.ai.providers.ollama import delete_ollama_models, stream_ollama_pull
from app.ai.url_guard import (
    classify_endpoint_privacy,
    normalize_ollama_base_url,
    validate_provider_url_async,
)
from app.config_store.preferences import (
    reset_ai_builtin_quick_prompts,
    save_ai_quick_prompts,
)
from app.config_store.storage import StorageConflictError
from app.db import get_ro_pool, get_writer_pool

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/ai", tags=["ai"])


async def _validate_ollama_override(
    base_url: Optional[str],
    allow_lan: Optional[bool],
    *,
    model: Optional[str] = None,
) -> None:
    ai_cfg = load_ai_settings("ollama")
    raw_url = (base_url or "").strip() or ai_cfg.get("base_url") or "http://127.0.0.1:11434"
    eff_allow_lan = bool(allow_lan) if allow_lan is not None else bool(ai_cfg.get("allow_lan", False))
    norm_url = normalize_ollama_base_url(raw_url)
    validated = await validate_provider_url_async(
        norm_url,
        provider_id="ollama",
        allow_lan=eff_allow_lan,
        resolve_dns=True,
    )
    if ai_cfg.get("local_only_lock"):
        if classify_endpoint_privacy("ollama", validated, model_id=model or "") != "local":
            raise ValueError(
                "Local-only lock is enabled. Non-loopback or cloud Ollama endpoints are blocked."
            )


class ChatRequest(BaseModel):
    session_id: Optional[UUID] = None
    message: str = Field(..., max_length=16000)
    context: Optional[dict[str, Any]] = None
    lang: Literal["en", "ru"] = "en"
    provider: Optional[str] = None
    model: Optional[str] = None


class AiSettingsUpdate(BaseModel):
    provider: Optional[str] = None
    active_provider: Optional[str] = None
    set_active: bool = False
    api_key: Optional[str] = None
    clear_api_key: bool = False
    base_url: Optional[str] = None
    num_ctx: Optional[int] = None
    clear_num_ctx: bool = False
    allow_lan: Optional[bool] = None
    local_only_lock: Optional[bool] = None
    model: Optional[str] = None
    enabled_models: Optional[list[str]] = None
    response_style: Optional[Literal["concise", "detailed"]] = None
    share_journal_with_ai: Optional[bool] = None


class AiTestRequest(BaseModel):
    provider: Optional[str] = None
    api_key: Optional[str] = None
    base_url: Optional[str] = None
    model: Optional[str] = None
    allow_lan: Optional[bool] = None


class OllamaPullRequest(BaseModel):
    model: str
    base_url: Optional[str] = None
    allow_lan: Optional[bool] = None


class OllamaDeleteRequest(BaseModel):
    models: list[str]
    base_url: Optional[str] = None
    allow_lan: Optional[bool] = None


class AiQuickPromptsUpdate(BaseModel):
    version: int = 1
    base_pack: Optional[Any] = None
    hidden_builtin_ids: list[Any] = Field(default_factory=list, max_length=64)
    builtin_overrides: dict[str, Any] = Field(default_factory=dict, max_length=64)
    custom: list[Any] = Field(default_factory=list, max_length=20)
    order_by_scope: dict[str, Any] = Field(default_factory=dict, max_length=16)

    @field_validator("order_by_scope")
    @classmethod
    def _validate_order_scope_sizes(cls, value: dict[str, Any]) -> dict[str, Any]:
        for scope_key, raw_ids in value.items():
            if isinstance(raw_ids, list) and len(raw_ids) > 64:
                raise ValueError(
                    f"order_by_scope[{scope_key!r}] exceeds maximum of 64 prompt IDs."
                )
        return value


def _run_quick_prompts_mutation(
    action_label: str,
    fn: Callable[[], dict[str, Any]],
) -> Any:
    try:
        return {"quick_prompts": fn()}
    except StorageConflictError as exc:
        return JSONResponse(
            status_code=409,
            content={"detail": str(exc), "preview": getattr(exc, "preview", None)},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        logger.exception("Failed while %s AI quick prompts", action_label)
        raise HTTPException(
            status_code=500,
            detail=f"Failed while {action_label} AI quick prompts. Check server logs for details.",
        ) from exc


@router.get("/settings")
def get_ai_settings() -> dict[str, Any]:
    return get_public_ai_settings()


@router.put("/settings")
def update_ai_settings(req: AiSettingsUpdate) -> Any:
    try:
        return save_ai_settings(
            api_key=req.api_key,
            clear_api_key=req.clear_api_key,
            model=req.model,
            enabled_models=req.enabled_models,
            response_style=req.response_style,
            share_journal_with_ai=req.share_journal_with_ai,
            provider=req.provider,
            active_provider=req.active_provider,
            set_active=req.set_active,
            base_url=req.base_url,
            num_ctx=req.num_ctx,
            clear_num_ctx=req.clear_num_ctx,
            allow_lan=req.allow_lan,
            local_only_lock=req.local_only_lock,
        )
    except StorageConflictError as exc:
        return JSONResponse(
            status_code=409,
            content={"detail": str(exc), "preview": getattr(exc, "preview", None)},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/quick-prompts")
def update_ai_quick_prompts(req: AiQuickPromptsUpdate) -> Any:
    return _run_quick_prompts_mutation(
        "saving",
        lambda: save_ai_quick_prompts(req.model_dump()),
    )


@router.post("/quick-prompts/reset")
def reset_ai_quick_prompts() -> Any:
    return _run_quick_prompts_mutation(
        "resetting",
        lambda: reset_ai_builtin_quick_prompts(),
    )


@router.get("/hardware")
def get_ai_hardware() -> dict[str, Any]:
    return detect_local_llm_hardware()


@router.post("/test")
async def test_ai_settings(req: Optional[AiTestRequest] = None) -> dict[str, Any]:
    try:
        return await test_ai_connection(
            provider=req.provider if req is not None else None,
            api_key=req.api_key if req is not None else None,
            base_url=req.base_url if req is not None else None,
            model=req.model if req is not None else None,
            allow_lan=req.allow_lan if req is not None else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/models")
async def list_ai_models(refresh: bool = False, provider: Optional[str] = None) -> dict[str, Any]:
    try:
        return await list_ai_provider_models(provider=provider, force_refresh=refresh)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/ollama/pull")
async def pull_ollama_model(req: OllamaPullRequest, request: Request) -> StreamingResponse:
    try:
        await _validate_ollama_override(req.base_url, req.allow_lan, model=req.model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return StreamingResponse(
        stream_ollama_pull(
            req.model,
            base_url=req.base_url,
            allow_lan=req.allow_lan,
            is_disconnected=request.is_disconnected,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/ollama/delete")
async def remove_ollama_models(req: OllamaDeleteRequest) -> Any:
    try:
        await _validate_ollama_override(req.base_url, req.allow_lan)
        return await delete_ollama_models(
            req.models,
            base_url=req.base_url,
            allow_lan=req.allow_lan,
        )
    except StorageConflictError as exc:
        return JSONResponse(
            status_code=409,
            content={"detail": str(exc), "preview": getattr(exc, "preview", None)},
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


_SESSION_TITLE_MAX_LEN = 180


def _format_session_title(raw: str, max_len: int = _SESSION_TITLE_MAX_LEN) -> str:
    clean = " ".join(raw.split())
    if len(clean) <= max_len:
        return clean
    cut = clean[:max_len]
    last_space = cut.rfind(" ")
    if last_space >= max_len // 2:
        cut = cut[:last_space]
    cut = cut.rstrip(" ,;:-")
    return f"{cut}…"


@router.get("/sessions")
def list_sessions() -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT
                s.id,
                s.title,
                (
                    SELECT m.content
                    FROM chat_messages m
                    WHERE m.session_id = s.id AND m.role = 'user'
                    ORDER BY m.created_at ASC, m.id ASC
                    LIMIT 1
                ) AS first_user_message,
                s.created_at,
                s.updated_at
            FROM chat_sessions s
            ORDER BY s.updated_at DESC
            LIMIT 30
            """
        ).fetchall()
    sessions: list[dict[str, Any]] = []
    for row in rows:
        title = row["title"]
        first_user_msg = row.get("first_user_message")
        if (
            isinstance(title, str)
            and len(title) == 63
            and title.endswith("...")
            and isinstance(first_user_msg, str)
            and first_user_msg.strip()
        ):
            title = _format_session_title(first_user_msg)
        sessions.append(
            {
                "id": row["id"],
                "title": title,
                "created_at": row["created_at"],
                "updated_at": row["updated_at"],
            }
        )
    return {"sessions": sessions}


@router.get("/sessions/{session_id}")
def get_session(
    session_id: UUID,
    limit: int = Query(default=500, ge=1, le=2000),
) -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        sess = conn.execute(
            "SELECT id, title, created_at, updated_at FROM chat_sessions WHERE id = ?",
            (session_id,),
        ).fetchone()
        if not sess:
            raise HTTPException(status_code=404, detail="Chat session not found")
        msgs = conn.execute(
            """
            SELECT id, role, content, tool_calls, created_at
            FROM (
                SELECT id, role, content, tool_calls, created_at
                FROM chat_messages
                WHERE session_id = ?
                ORDER BY created_at DESC, id DESC
                LIMIT ?
            ) AS recent
            ORDER BY created_at ASC, id ASC
            """,
            (session_id, limit),
        ).fetchall()
    return {"session": sess, "messages": msgs}


@router.delete("/sessions")
def delete_all_sessions() -> dict[str, Any]:
    pool = get_writer_pool()
    with pool.connection() as conn:
        conn.execute("DELETE FROM chat_messages")
        cur = conn.execute("DELETE FROM chat_sessions")
        deleted = cur.rowcount or 0
        conn.commit()
    return {"deleted": deleted}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: UUID) -> dict[str, Any]:
    pool = get_writer_pool()
    with pool.connection() as conn:
        conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))
        conn.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
        conn.commit()
    return {"deleted": True}


@router.post("/chat")
async def chat_stream(req: ChatRequest, request: Request) -> StreamingResponse:
    pool = get_writer_pool()
    msg_text = req.message.strip()
    if not msg_text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    with pool.connection() as conn:
        session_id = req.session_id
        if session_id is None:
            title = _format_session_title(msg_text)
            row = conn.execute(
                "INSERT INTO chat_sessions (title) VALUES (?) RETURNING id",
                (title,),
            ).fetchone()
            session_id = row["id"]
        else:
            exists = conn.execute(
                "SELECT id FROM chat_sessions WHERE id = ?", (session_id,)
            ).fetchone()
            if not exists:
                raise HTTPException(status_code=404, detail="Chat session not found")

        history = list(
            reversed(
                conn.execute(
                    """
                    SELECT role, content FROM chat_messages
                    WHERE session_id = ?
                    ORDER BY created_at DESC, id DESC
                    LIMIT 6
                    """,
                    (session_id,),
                ).fetchall()
            )
        )

        conn.execute(
            "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)",
            (session_id, msg_text),
        )
        conn.execute("UPDATE chat_sessions SET updated_at = NOW() WHERE id = ?", (session_id,))
        conn.commit()

    async def event_generator():
        yield f"event: session\ndata: {json.dumps({'session_id': str(session_id)})}\n\n"
        final_content = ""
        final_tools: list[dict[str, Any]] = []

        async with contextlib.aclosing(
            stream_ai_reply(
                msg_text,
                history,
                req.context,
                lang=req.lang,
                provider_override=req.provider,
                model_override=req.model,
                is_disconnected=request.is_disconnected,
            )
        ) as reply_stream:
            async for chunk in reply_stream:
                if chunk.startswith("event: done\n"):
                    try:
                        data_line = chunk.split("data: ", 1)[1].split("\n", 1)[0]
                        payload = json.loads(data_line)
                        final_content = payload.get("content", "")
                        final_tools = payload.get("tool_calls", [])
                    except Exception as exc:
                        logger.warning("Failed to parse SSE done payload for session %s: %s", session_id, exc)
                yield chunk

        if final_content and not await request.is_disconnected():
            with pool.connection() as wconn:
                wconn.execute(
                    """
                    INSERT INTO chat_messages (session_id, role, content, tool_calls)
                    VALUES (?, 'assistant', ?, ?)
                    """,
                    (session_id, final_content, json.dumps(final_tools)),
                )
                wconn.execute("UPDATE chat_sessions SET updated_at = NOW() WHERE id = ?", (session_id,))
                wconn.commit()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )
