"""Native Anthropic Messages API streaming adapter (with prompt caching & tool_use)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from typing import Any, AsyncGenerator, Optional

from app.ai.config import PROVIDER_DEFAULT_MODELS, load_ai_settings, sanitize_model_name
from app.ai.prompt import (
    _build_system_prompt,
    _resolve_reply_language,
    _sse,
    build_anthropic_tool_schemas,
    is_plan_intent,
)
from app.ai.providers.common import (
    DisconnectFn,
    _prepare_tool_result,
    _truncate_tool_payload,
    borrow_safe_async_client,
    extract_http_error,
    normalize_history,
    resolve_model_override,
    timeout_kwargs,
)
from app.ai.tools import TOOL_REGISTRY, build_compact_snapshot
from app.ai.url_guard import create_safe_async_client

logger = logging.getLogger(__name__)

ANTHROPIC_BASE_URL = "https://api.anthropic.com"
ANTHROPIC_VERSION = "2023-06-01"


def _headers(api_key: str) -> dict[str, str]:
    return {
        "Content-Type": "application/json",
        "x-api-key": api_key,
        "anthropic-version": ANTHROPIC_VERSION,
    }


def _extract_error(status_code: int, raw_text: str) -> str:
    return extract_http_error(status_code, raw_text, prefix="HTTP")


async def stream_anthropic_reply(
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    model_override: Optional[str] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    ai_cfg = load_ai_settings("anthropic")
    api_key = ai_cfg["api_key"]
    response_style = ai_cfg.get("response_style", "concise")
    try:
        model_name = resolve_model_override(ai_cfg["model"] or "claude-sonnet-4-20250514", model_override)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    if not api_key:
        msg = (
            "### Ключ Anthropic API не настроен\n\nОткройте настройки провайдера и вставьте ваш ключ Anthropic API."
            if lang == "ru"
            else "### Anthropic API Key Not Configured\n\nOpen AI provider settings and enter your Anthropic API key."
        )
        yield _sse("delta", {"text": msg})
        yield _sse("done", {"content": msg, "tool_calls": []})
        return

    effective_lang = _resolve_reply_language(user_message, history, lang)
    snapshot_text = await asyncio.to_thread(build_compact_snapshot, context, lang=effective_lang)
    snapshot_block = f"\n\n[Live Telemetry Snapshot]\n{snapshot_text}" if snapshot_text else ""

    sys_prompt = _build_system_prompt(
        effective_lang,
        response_style=response_style,
        include_plan_schema=is_plan_intent(user_message),
    )

    messages: list[dict[str, Any]] = []
    for item in normalize_history(history, max_items=6, max_chars=1200, assistant_role="assistant"):
        role = item["role"]
        txt = item["content"]
        if messages and messages[-1]["role"] == role:
            messages[-1]["content"] += "\n\n" + txt
        else:
            messages.append({"role": role, "content": txt})
    if messages and messages[0]["role"] != "user":
        messages.pop(0)
    final_user_text = user_message + snapshot_block
    if messages and messages[-1]["role"] == "user":
        messages[-1]["content"] += "\n\n" + final_user_text
    else:
        messages.append({"role": "user", "content": final_user_text})

    max_tokens = 8192 if response_style == "detailed" else 4096
    tools_schema = build_anthropic_tool_schemas()
    recorded_tools: list[dict[str, Any]] = []
    full_text_parts: list[str] = []
    api_calls = 0
    total_in_tokens = 0
    total_out_tokens = 0
    aborted = False

    try:
        async with borrow_safe_async_client(create_safe_async_client, timeout=120.0) as client:
            for round_idx in range(5):
                if is_disconnected and await is_disconnected():
                    aborted = True
                    break
                body: dict[str, Any] = {
                    "model": model_name,
                    "max_tokens": max_tokens,
                    "stream": True,
                    "system": [
                        {
                            "type": "text",
                            "text": sys_prompt,
                            "cache_control": {"type": "ephemeral"},
                        }
                    ],
                    "messages": messages,
                }
                if round_idx < 4:
                    body["tools"] = tools_schema

                api_calls += 1
                assistant_blocks: list[dict[str, Any]] = []
                tool_blocks: dict[int, dict[str, Any]] = {}
                text_blocks: dict[int, list[str]] = {}
                cur_event = ""

                async with client.stream(
                    "POST",
                    f"{ANTHROPIC_BASE_URL}/v1/messages",
                    headers=_headers(api_key),
                    json=body,
                    **timeout_kwargs(client, 120.0),
                ) as resp:
                    if 300 <= resp.status_code < 400:
                        yield _sse("error", {"message": f"Redirect blocked (HTTP {resp.status_code})."})
                        return
                    if resp.status_code >= 400:
                        raw_err = (await resp.aread()).decode("utf-8", errors="replace")
                        yield _sse("error", {"message": _extract_error(resp.status_code, raw_err)})
                        return

                    async with contextlib.aclosing(resp.aiter_lines()) as lines:
                        async for line in lines:
                            if is_disconnected and await is_disconnected():
                                aborted = True
                                break
                            if line.startswith("event:"):
                                cur_event = line[6:].strip()
                                continue
                            if not line.startswith("data:"):
                                continue
                            try:
                                data = json.loads(line[5:].strip())
                            except json.JSONDecodeError:
                                continue
                            if cur_event == "error":
                                err = (data.get("error") or {}).get("message") or "Anthropic streaming error"
                                yield _sse("error", {"message": str(err)})
                                return
                            elif cur_event == "message_start":
                                usage = (data.get("message") or {}).get("usage") or {}
                                total_in_tokens += int(usage.get("input_tokens") or 0)
                            elif cur_event == "message_delta":
                                usage = data.get("usage") or {}
                                total_out_tokens += int(usage.get("output_tokens") or 0)
                            elif cur_event == "content_block_start":
                                idx = int(data.get("index", 0))
                                cb = data.get("content_block") or {}
                                if cb.get("type") == "tool_use":
                                    tool_blocks[idx] = {
                                        "type": "tool_use",
                                        "id": str(cb.get("id") or f"tool_{round_idx}_{idx}"),
                                        "name": str(cb.get("name") or ""),
                                        "json_buf": "",
                                    }
                                elif cb.get("type") == "text":
                                    text_blocks[idx] = []
                            elif cur_event == "content_block_delta":
                                idx = int(data.get("index", 0))
                                delta = data.get("delta") or {}
                                if delta.get("type") == "text_delta":
                                    txt = str(delta.get("text") or "")
                                    if txt:
                                        text_blocks.setdefault(idx, []).append(txt)
                                        full_text_parts.append(txt)
                                        yield _sse("delta", {"text": txt})
                                elif delta.get("type") == "input_json_delta" and idx in tool_blocks:
                                    tool_blocks[idx]["json_buf"] += str(delta.get("partial_json") or "")
                            elif cur_event == "message_stop":
                                break

                if aborted:
                    return

                for idx in sorted(set(text_blocks) | set(tool_blocks)):
                    if idx in text_blocks:
                        joined = "".join(text_blocks[idx])
                        if joined:
                            assistant_blocks.append({"type": "text", "text": joined})
                    elif idx in tool_blocks:
                        tb = tool_blocks[idx]
                        parsed: dict[str, Any] = {}
                        if tb["json_buf"]:
                            try:
                                loaded = json.loads(tb["json_buf"])
                                if isinstance(loaded, dict):
                                    parsed = loaded
                            except json.JSONDecodeError:
                                parsed = {}
                        assistant_blocks.append(
                            {
                                "type": "tool_use",
                                "id": tb["id"],
                                "name": tb["name"],
                                "input": parsed,
                            }
                        )

                pending_tools = [b for b in assistant_blocks if b["type"] == "tool_use"]
                if not pending_tools or round_idx == 4:
                    break

                messages.append({"role": "assistant", "content": assistant_blocks})
                tool_results: list[dict[str, Any]] = []
                for tb in pending_tools:
                    if is_disconnected and await is_disconnected():
                        return
                    name = tb["name"]
                    args = tb["input"]
                    yield _sse("tool", {"name": name, "args": args, "status": "running"})
                    fn = TOOL_REGISTRY.get(name)
                    if fn is None:
                        result: Any = {"error": f"Unknown tool '{name}'"}
                    else:
                        call_kwargs = dict(args)
                        if name in ("get_journal_entries", "get_period_report"):
                            call_kwargs["lang"] = effective_lang
                        try:
                            result = await asyncio.to_thread(fn, **call_kwargs)
                        except Exception as exc:
                            result = {"error": str(exc)}
                    recorded_tools.append({"name": name, "args": args})
                    yield _sse("tool", {"name": name, "args": args, "status": "done"})
                    raw_tool_json = json.dumps(
                        _prepare_tool_result(name, result),
                        default=str,
                        ensure_ascii=False,
                    )
                    tool_results.append(
                        {
                            "type": "tool_result",
                            "tool_use_id": tb["id"],
                            "content": _truncate_tool_payload(raw_tool_json, 6000),
                        }
                    )
                messages.append({"role": "user", "content": tool_results})

        if aborted:
            return

        final_content = (
            "".join(full_text_parts).strip()
            or ("Анализ не сформирован." if effective_lang == "ru" else "No analysis generated.")
        )
        yield _sse(
            "done",
            {
                "content": final_content,
                "tool_calls": recorded_tools,
                "usage": {
                    "api_calls": api_calls,
                    "input_tokens": total_in_tokens,
                    "output_tokens": total_out_tokens,
                },
            },
        )
    except Exception as exc:
        logger.exception("Anthropic streaming error: %s", exc)
        yield _sse("error", {"message": f"Anthropic API error: {exc}"})


async def test_anthropic_connection(
    *,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
) -> dict[str, Any]:
    ai_cfg = load_ai_settings("anthropic")
    eff_key = (api_key or "").strip() or ai_cfg["api_key"]
    eff_model = (model or "").strip() or ai_cfg["model"] or "claude-sonnet-4-20250514"
    if not eff_key:
        return {"ok": False, "model": eff_model, "error": "Anthropic API key is not configured."}
    try:
        eff_model = sanitize_model_name(eff_model)
    except ValueError as exc:
        return {"ok": False, "model": eff_model, "error": str(exc)}

    t0 = time.monotonic()
    try:
        async with borrow_safe_async_client(create_safe_async_client, timeout=25.0) as client:
            resp = await client.post(
                f"{ANTHROPIC_BASE_URL}/v1/messages",
                headers=_headers(eff_key),
                json={
                    "model": eff_model,
                    "max_tokens": 16,
                    "messages": [{"role": "user", "content": "Reply with OK."}],
                },
                **timeout_kwargs(client, 25.0),
            )
            if resp.status_code >= 400:
                return {"ok": False, "model": eff_model, "error": _extract_error(resp.status_code, resp.text)}
            data = resp.json()
            reply = (((data.get("content") or [{}])[0]).get("text") or "OK").strip()
            return {
                "ok": True,
                "model": eff_model,
                "latency_ms": int((time.monotonic() - t0) * 1000),
                "reply": reply,
            }
    except Exception as exc:
        return {"ok": False, "model": eff_model, "error": str(exc)}


async def list_anthropic_models(*, api_key: Optional[str] = None) -> dict[str, Any]:
    ai_cfg = load_ai_settings("anthropic")
    eff_key = (api_key or "").strip() or ai_cfg["api_key"]
    fallback = PROVIDER_DEFAULT_MODELS["anthropic"]
    fallback_ids = [m["id"] for m in fallback]
    if not eff_key:
        return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}
    try:
        async with borrow_safe_async_client(create_safe_async_client, timeout=15.0) as client:
            resp = await client.get(
                f"{ANTHROPIC_BASE_URL}/v1/models",
                headers=_headers(eff_key),
                **timeout_kwargs(client, 15.0),
            )
            if resp.status_code != 200:
                return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}
            items = resp.json().get("data") or []
            models: list[dict[str, str]] = []
            for item in items:
                mid = str(item.get("id") or "").strip()
                if not mid:
                    continue
                low = mid.lower()
                tier = "flash" if "haiku" in low else "pro"
                models.append({"id": mid, "label": str(item.get("display_name") or mid).strip(), "tier": tier})
            if not models:
                return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}
            return {"source": "live", "models": models, "default_enabled": [m["id"] for m in models[:4]]}
    except Exception as exc:
        logger.warning("Failed to list Anthropic models: %s", exc)
        return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids, "error": str(exc)}
