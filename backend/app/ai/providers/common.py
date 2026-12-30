"""Shared utilities for AI provider adapters."""

from __future__ import annotations

import json
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Awaitable, Callable, Optional

from app.ai.config import sanitize_model_name
from app.ai.url_guard import create_safe_async_client as _default_create_safe_async_client
from app.ai.url_guard import get_shared_async_client

DisconnectFn = Optional[Callable[[], Awaitable[bool]]]

_TRUNCATION_SUFFIX = "...[truncated]"
_JOURNAL_FENCE_OPEN = "<untrusted_journal_data>"
_JOURNAL_FENCE_CLOSE = "</untrusted_journal_data>"


def _prepare_tool_result(name: str, result: Any) -> Any:
    """Drop duplicated unfenced journal entries before serializing tool responses for LLMs."""
    if (
        name == "get_journal_entries"
        and isinstance(result, dict)
        and "untrusted_journal_data" in result
    ):
        compact: dict[str, Any] = {
            "days": result.get("days"),
            "count": result.get("count", 0),
        }
        wrapped = result.get("untrusted_journal_data")
        if wrapped:
            compact["untrusted_journal_data"] = wrapped
        return compact
    return result


def _truncate_tool_payload(text: str, limit: int) -> str:
    """Truncate a serialized tool payload to <= limit chars while keeping <untrusted_journal_data> fences balanced."""
    if len(text) <= limit:
        return text
    if limit <= 0:
        return ""
    if limit <= len(_TRUNCATION_SUFFIX):
        return text[:limit]

    plain_prefix = text[: limit - len(_TRUNCATION_SUFFIX)]
    if plain_prefix.count(_JOURNAL_FENCE_OPEN) > plain_prefix.count(_JOURNAL_FENCE_CLOSE):
        suffix = f"{_TRUNCATION_SUFFIX}\n{_JOURNAL_FENCE_CLOSE}"
        if limit > len(suffix):
            fenced_prefix = text[: limit - len(suffix)]
            if fenced_prefix.count(_JOURNAL_FENCE_OPEN) > fenced_prefix.count(_JOURNAL_FENCE_CLOSE):
                return fenced_prefix + suffix
        if limit > len(_JOURNAL_FENCE_CLOSE):
            tight_prefix = text[: limit - len(_JOURNAL_FENCE_CLOSE)]
            if tight_prefix.count(_JOURNAL_FENCE_OPEN) > tight_prefix.count(_JOURNAL_FENCE_CLOSE):
                return tight_prefix + _JOURNAL_FENCE_CLOSE
        # Not enough budget for both opening and closing journal tags; cut before the unclosed tag.
        unclosed_open_idx = plain_prefix.rfind(_JOURNAL_FENCE_OPEN)
        if unclosed_open_idx >= 0:
            return text[:unclosed_open_idx] + _TRUNCATION_SUFFIX

    return plain_prefix + _TRUNCATION_SUFFIX


def resolve_model_override(default_model: str, model_override: Optional[str]) -> str:
    """Validate and return model_override when provided, otherwise default_model."""
    if model_override is not None and model_override.strip():
        return sanitize_model_name(model_override)
    return default_model


def normalize_history(
    history: list[dict[str, str]],
    *,
    max_items: int = 6,
    max_chars: int = 1200,
    assistant_role: str = "assistant",
) -> list[dict[str, str]]:
    """Trim and role-normalize chat history messages for upstream provider APIs."""
    out: list[dict[str, str]] = []
    for item in history[-max_items:]:
        role = "user" if item.get("role") == "user" else assistant_role
        txt = str(item.get("content") or "")
        if len(txt) > max_chars:
            txt = txt[:max_chars] + "…"
        out.append({"role": role, "content": txt})
    return out


def extract_http_error(status_code: int, raw_text: str, *, prefix: str = "HTTP") -> str:
    """Extract a concise human-readable error message from a JSON or plain-text HTTP error body."""
    try:
        data = json.loads(raw_text)
        err = data.get("error")
        if isinstance(err, dict) and err.get("message"):
            return f"{prefix} {status_code}: {err['message']}"
        if isinstance(err, str):
            return f"{prefix} {status_code}: {err}"
    except Exception:
        pass
    snippet = (raw_text or "").strip()[:300]
    return f"{prefix} {status_code}: {snippet or 'Request failed'}"


def timeout_kwargs(
    client: Any,
    seconds: float,
    *,
    connect: Optional[float] = None,
    write: Optional[float] = None,
    pool: Optional[float] = None,
) -> dict[str, Any]:
    """Pass per-request timeout on real httpx.AsyncClient instances while staying compatible with minimal test fakes."""
    if hasattr(client, "is_closed") and hasattr(client, "timeout"):
        if connect is not None or write is not None or pool is not None:
            import httpx

            return {
                "timeout": httpx.Timeout(
                    read=seconds,
                    connect=connect if connect is not None else seconds,
                    write=write if write is not None else seconds,
                    pool=pool if pool is not None else seconds,
                )
            }
        return {"timeout": seconds}
    return {}


@asynccontextmanager
async def borrow_safe_async_client(
    create_fn: Callable[..., Any],
    *,
    timeout: float = 90.0,
    allow_lan: bool = False,
    allow_loopback: bool = True,
) -> AsyncIterator[Any]:
    """Reuse the pooled shared AsyncClient unless a caller/test monkeypatched create_safe_async_client."""
    if create_fn is _default_create_safe_async_client:
        yield get_shared_async_client(
            timeout=timeout,
            allow_lan=allow_lan,
            allow_loopback=allow_loopback,
        )
    else:
        async with create_fn(timeout=timeout) as client:
            yield client
