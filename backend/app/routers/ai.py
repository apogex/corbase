"""AI Analyst chat & session management endpoints."""

from __future__ import annotations

import json
from typing import Any, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.ai.config import get_public_ai_settings, save_ai_settings
from app.ai.gemini import list_live_gemini_models, stream_gemini_reply, test_gemini_connection
from app.db import get_ro_pool, get_writer_pool

router = APIRouter(prefix="/api/ai", tags=["ai"])


class ChatRequest(BaseModel):
    session_id: Optional[UUID] = None
    message: str
    context: Optional[dict[str, Any]] = None
    lang: Literal["en", "ru"] = "en"
    model: Optional[str] = None


class AiSettingsUpdate(BaseModel):
    api_key: Optional[str] = None
    clear_api_key: bool = False
    model: Optional[str] = None
    enabled_models: Optional[list[str]] = None
    response_style: Optional[Literal["concise", "detailed"]] = None
    share_journal_with_ai: Optional[bool] = None


class AiTestRequest(BaseModel):
    api_key: Optional[str] = None
    model: Optional[str] = None


@router.get("/settings")
def get_ai_settings() -> dict[str, Any]:
    return get_public_ai_settings()


@router.put("/settings")
def update_ai_settings(req: AiSettingsUpdate) -> dict[str, Any]:
    try:
        return save_ai_settings(
            api_key=req.api_key,
            clear_api_key=req.clear_api_key,
            model=req.model,
            enabled_models=req.enabled_models,
            response_style=req.response_style,
            share_journal_with_ai=req.share_journal_with_ai,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/test")
async def test_ai_settings(req: Optional[AiTestRequest] = None) -> dict[str, Any]:
    return await test_gemini_connection(
        api_key=req.api_key if req is not None else None,
        model=req.model if req is not None else None,
    )


@router.get("/models")
async def list_ai_models(refresh: bool = False) -> dict[str, Any]:
    return await list_live_gemini_models(force_refresh=refresh)


@router.get("/sessions")
def list_sessions() -> dict[str, Any]:
    pool = get_ro_pool()
    with pool.connection() as conn:
        rows = conn.execute(
            """
            SELECT id, title, created_at, updated_at
            FROM chat_sessions
            ORDER BY updated_at DESC
            LIMIT 30
            """
        ).fetchall()
    return {"sessions": rows}


@router.get("/sessions/{session_id}")
def get_session(session_id: UUID) -> dict[str, Any]:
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
            FROM chat_messages
            WHERE session_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (session_id,),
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
async def chat_stream(req: ChatRequest) -> StreamingResponse:
    pool = get_writer_pool()
    msg_text = req.message.strip()
    if not msg_text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    with pool.connection() as conn:
        session_id = req.session_id
        if session_id is None:
            title = (msg_text[:60] + "...") if len(msg_text) > 60 else msg_text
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

        history = conn.execute(
            """
            SELECT role, content FROM chat_messages
            WHERE session_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (session_id,),
        ).fetchall()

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

        async for chunk in stream_gemini_reply(
            msg_text,
            history,
            req.context,
            lang=req.lang,
            model_override=req.model,
        ):
            if chunk.startswith("event: done\n"):
                try:
                    data_line = chunk.split("data: ", 1)[1].split("\n", 1)[0]
                    payload = json.loads(data_line)
                    final_content = payload.get("content", "")
                    final_tools = payload.get("tool_calls", [])
                except Exception:
                    pass
            yield chunk

        if final_content:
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
