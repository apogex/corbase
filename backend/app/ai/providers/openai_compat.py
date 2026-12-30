"""Universal OpenAI-compatible streaming adapter (OpenAI, OpenRouter, Custom endpoints)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import time
from typing import Any, AsyncGenerator, Optional

from app.ai.config import PROVIDER_DEFAULT_MODELS, load_ai_settings, sanitize_model_name
from app.ai.prompt import (
    ThinkStreamFilter,
    _build_system_prompt,
    _resolve_reply_language,
    _sse,
    build_openai_tool_schemas,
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
from app.ai.url_guard import create_safe_async_client, validate_provider_url_async

logger = logging.getLogger(__name__)


def _normalize_url_key(raw: str) -> str:
    return (raw or "").strip().rstrip("/").lower()


def _is_openai_reasoning_model(model_id: str) -> bool:
    low = (model_id or "").strip().lower()
    tail = low.rsplit("/", 1)[-1]
    return tail.startswith(("o1", "o3", "o4", "gpt-5"))


def _build_headers(provider_id: str, api_key: str) -> dict[str, str]:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    if provider_id == "openrouter":
        headers["HTTP-Referer"] = "https://corbase.app"
        headers["X-Title"] = "Corbase"
    return headers


def _extract_error_message(status_code: int, raw_text: str) -> str:
    return extract_http_error(status_code, raw_text, prefix="HTTP")


def _is_tools_unsupported_error(status_code: int, raw_text: str) -> bool:
    if status_code not in (400, 404, 422):
        return False
    low = (raw_text or "").lower()
    return any(
        tok in low
        for tok in (
            "does not support tools",
            "tool use is not supported",
            "tools are not supported",
            "unsupported parameter: 'tools'",
            "unknown field \"tools\"",
            "function calling is not supported",
        )
    )


async def stream_openai_compat_reply(
    provider_id: str,
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    model_override: Optional[str] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    ai_cfg = load_ai_settings(provider_id)
    api_key = ai_cfg["api_key"]
    allow_lan = bool(ai_cfg.get("allow_lan", False))
    response_style = ai_cfg.get("response_style", "concise")
    try:
        model_name = resolve_model_override(ai_cfg["model"], model_override)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    if not model_name:
        msg = (
            "Модель не указана. Откройте настройки провайдера в окне ИИ и выберите или введите идентификатор модели."
            if lang == "ru"
            else "No model selected. Open AI provider settings and pick or enter a model identifier."
        )
        yield _sse("error", {"message": msg})
        return

    raw_url = ai_cfg["base_url"]
    if not raw_url:
        yield _sse(
            "error",
            {
                "message": (
                    "Адрес сервера не настроен. Укажите URL в настройках провайдера."
                    if lang == "ru"
                    else "Server URL is not configured. Set a base URL in AI provider settings."
                )
            },
        )
        return

    try:
        base_url = await validate_provider_url_async(
            raw_url, provider_id=provider_id, allow_lan=allow_lan, resolve_dns=True
        )
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    if provider_id in ("openai", "openrouter") and not api_key:
        label = "OpenAI" if provider_id == "openai" else "OpenRouter"
        msg = (
            f"### Ключ {label} API не настроен\n\nОткройте настройки провайдера и вставьте API-ключ."
            if lang == "ru"
            else f"### {label} API Key Not Configured\n\nOpen AI provider settings and enter your API key."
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

    messages: list[dict[str, Any]] = [{"role": "system", "content": sys_prompt}]
    messages.extend(normalize_history(history, max_items=6, max_chars=1200, assistant_role="assistant"))
    messages.append({"role": "user", "content": user_message + snapshot_block})

    is_reasoning = _is_openai_reasoning_model(model_name)
    max_tokens = 8192 if response_style == "detailed" else 4096
    tools_payload: Optional[list[dict[str, Any]]] = build_openai_tool_schemas(local_compact=False)
    headers = _build_headers(provider_id, api_key)
    endpoint = f"{base_url}/chat/completions"

    recorded_tools: list[dict[str, Any]] = []
    full_text_parts: list[str] = []
    api_calls = 0
    total_in_tokens = 0
    total_out_tokens = 0
    tool_fallback = False
    aborted = False

    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=120.0, allow_lan=allow_lan
        ) as client:
            for round_idx in range(5):
                if is_disconnected and await is_disconnected():
                    aborted = True
                    break
                active_tools = None if round_idx == 4 else tools_payload
                body: dict[str, Any] = {
                    "model": model_name,
                    "messages": messages,
                    "stream": True,
                }
                if is_reasoning:
                    body["max_completion_tokens"] = max_tokens
                else:
                    body["temperature"] = 0.3
                    body["max_tokens"] = max_tokens
                if active_tools is not None:
                    body["tools"] = active_tools
                if provider_id == "openai":
                    body["stream_options"] = {"include_usage": True}

                api_calls += 1
                think_filter = ThinkStreamFilter()
                round_text_parts: list[str] = []
                tool_acc: dict[int, dict[str, str]] = {}
                retry_without_tools = False

                async with client.stream("POST", endpoint, headers=headers, json=body, **timeout_kwargs(client, 120.0)) as resp:
                    if 300 <= resp.status_code < 400:
                        yield _sse("error", {"message": f"Redirect blocked for security (HTTP {resp.status_code})."})
                        return
                    if resp.status_code >= 400:
                        raw_err = (await resp.aread()).decode("utf-8", errors="replace")
                        if active_tools is not None and _is_tools_unsupported_error(resp.status_code, raw_err):
                            retry_without_tools = True
                        else:
                            yield _sse("error", {"message": _extract_error_message(resp.status_code, raw_err)})
                            return
                    else:
                        async with contextlib.aclosing(resp.aiter_lines()) as lines:
                            async for line in lines:
                                if is_disconnected and await is_disconnected():
                                    aborted = True
                                    break
                                if not line.startswith("data:"):
                                    continue
                                payload_str = line[5:].strip()
                                if not payload_str:
                                    continue
                                if payload_str == "[DONE]":
                                    break
                                try:
                                    chunk = json.loads(payload_str)
                                except json.JSONDecodeError:
                                    continue
                                if isinstance(chunk.get("error"), dict):
                                    err_msg = chunk["error"].get("message") or "Upstream streaming error"
                                    yield _sse("error", {"message": str(err_msg)})
                                    return
                                usage = chunk.get("usage")
                                if isinstance(usage, dict):
                                    total_in_tokens += int(usage.get("prompt_tokens") or 0)
                                    total_out_tokens += int(usage.get("completion_tokens") or 0)
                                for ch in chunk.get("choices") or []:
                                    delta = ch.get("delta") or {}
                                    txt = delta.get("content")
                                    if txt:
                                        round_text_parts.append(txt)
                                        vis = think_filter.feed(txt)
                                        if vis:
                                            full_text_parts.append(vis)
                                            yield _sse("delta", {"text": vis})
                                    for tc in delta.get("tool_calls") or []:
                                        idx = int(tc.get("index", 0))
                                        slot = tool_acc.setdefault(
                                            idx, {"id": f"call_{round_idx}_{idx}", "name": "", "arguments": ""}
                                        )
                                        if tc.get("id"):
                                            slot["id"] = str(tc["id"])
                                        fn = tc.get("function") or {}
                                        if fn.get("name"):
                                            slot["name"] += str(fn["name"])
                                        if fn.get("arguments"):
                                            slot["arguments"] += str(fn["arguments"])

                if aborted:
                    return

                flushed = think_filter.flush()
                if flushed:
                    full_text_parts.append(flushed)
                    yield _sse("delta", {"text": flushed})

                if retry_without_tools:
                    tools_payload = None
                    tool_fallback = True
                    yield _sse("status", {"phase": "tool_fallback"})
                    continue

                if not tool_acc or round_idx == 4:
                    break

                assistant_tcs: list[dict[str, Any]] = []
                parsed_calls: list[tuple[str, str, dict[str, Any]]] = []
                for idx in sorted(tool_acc):
                    slot = tool_acc[idx]
                    args: dict[str, Any] = {}
                    if slot["arguments"]:
                        try:
                            loaded = json.loads(slot["arguments"])
                            if isinstance(loaded, dict):
                                args = loaded
                        except json.JSONDecodeError:
                            args = {}
                    assistant_tcs.append(
                        {
                            "id": slot["id"],
                            "type": "function",
                            "function": {"name": slot["name"], "arguments": json.dumps(args)},
                        }
                    )
                    parsed_calls.append((slot["id"], slot["name"], args))

                messages.append(
                    {
                        "role": "assistant",
                        "content": "".join(round_text_parts) or None,
                        "tool_calls": assistant_tcs,
                    }
                )
                for call_id, name, args in parsed_calls:
                    if is_disconnected and await is_disconnected():
                        return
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
                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": call_id,
                            "content": _truncate_tool_payload(raw_tool_json, 6000),
                        }
                    )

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
                "tool_fallback": tool_fallback,
                "usage": {
                    "api_calls": api_calls,
                    "input_tokens": total_in_tokens,
                    "output_tokens": total_out_tokens,
                },
            },
        )
    except Exception as exc:
        logger.exception("%s streaming error: %s", provider_id, exc)
        yield _sse("error", {"message": f"{provider_id} API error: {exc}"})


async def test_openai_compat_connection(
    provider_id: str,
    *,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    model: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    ai_cfg = load_ai_settings(provider_id)
    supplied_url = (base_url or "").strip()
    saved_url = ai_cfg["base_url"] or ""
    url_changed = bool(supplied_url) and _normalize_url_key(supplied_url) != _normalize_url_key(saved_url)
    # Never send a stored API key to a caller-supplied URL that differs from the saved endpoint.
    eff_key = (api_key or "").strip() or ("" if url_changed else ai_cfg["api_key"])
    eff_allow_lan = bool(allow_lan) if allow_lan is not None else bool(ai_cfg.get("allow_lan", False))
    eff_model = (model or "").strip() or ai_cfg["model"]
    raw_url = supplied_url or saved_url

    try:
        eff_model = sanitize_model_name(eff_model) if eff_model else ""
        eff_url = await validate_provider_url_async(
            raw_url, provider_id=provider_id, allow_lan=eff_allow_lan, resolve_dns=True
        )
    except ValueError as exc:
        return {"ok": False, "model": eff_model, "error": str(exc)}

    if not eff_model:
        return {"ok": False, "model": "", "error": "Model identifier is required."}
    if provider_id in ("openai", "openrouter") and not eff_key:
        return {"ok": False, "model": eff_model, "error": f"{provider_id} API key is not configured."}

    is_reasoning = _is_openai_reasoning_model(eff_model)
    body: dict[str, Any] = {
        "model": eff_model,
        "messages": [{"role": "user", "content": "Reply with OK."}],
    }
    if is_reasoning:
        body["max_completion_tokens"] = 16
    else:
        body["max_tokens"] = 16
        body["temperature"] = 0.0

    t0 = time.monotonic()
    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=25.0, allow_lan=eff_allow_lan
        ) as client:
            resp = await client.post(
                f"{eff_url}/chat/completions",
                headers=_build_headers(provider_id, eff_key),
                json=body,
                **timeout_kwargs(client, 25.0),
            )
            if 300 <= resp.status_code < 400:
                return {"ok": False, "model": eff_model, "error": f"Redirect blocked (HTTP {resp.status_code})."}
            if resp.status_code >= 400:
                return {"ok": False, "model": eff_model, "error": _extract_error_message(resp.status_code, resp.text)}
            data = resp.json()
            reply = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "OK").strip()
            return {
                "ok": True,
                "model": eff_model,
                "latency_ms": int((time.monotonic() - t0) * 1000),
                "reply": reply,
            }
    except Exception as exc:
        return {"ok": False, "model": eff_model, "error": str(exc)}


_NON_CHAT_TOKENS = ("embedding", "whisper", "tts", "dall-e", "image", "moderation", "audio", "realtime")


async def list_openai_compat_models(
    provider_id: str,
    *,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    ai_cfg = load_ai_settings(provider_id)
    supplied_url = (base_url or "").strip()
    saved_url = ai_cfg["base_url"] or ""
    url_changed = bool(supplied_url) and _normalize_url_key(supplied_url) != _normalize_url_key(saved_url)
    # Never send a stored API key to a caller-supplied URL that differs from the saved endpoint.
    eff_key = (api_key or "").strip() or ("" if url_changed else ai_cfg["api_key"])
    eff_allow_lan = bool(allow_lan) if allow_lan is not None else bool(ai_cfg.get("allow_lan", False))
    raw_url = supplied_url or saved_url
    fallback = PROVIDER_DEFAULT_MODELS.get(provider_id, [])
    fallback_ids = [m["id"] for m in fallback]

    if not raw_url or (provider_id in ("openai", "openrouter") and not eff_key):
        return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}

    try:
        eff_url = await validate_provider_url_async(
            raw_url, provider_id=provider_id, allow_lan=eff_allow_lan, resolve_dns=True
        )
    except ValueError as exc:
        return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids, "error": str(exc)}

    try:
        async with borrow_safe_async_client(
            create_safe_async_client, timeout=15.0, allow_lan=eff_allow_lan
        ) as client:
            resp = await client.get(
                f"{eff_url}/models",
                headers=_build_headers(provider_id, eff_key),
                **timeout_kwargs(client, 15.0),
            )
            if resp.status_code != 200:
                return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}
            items = resp.json().get("data") or []
            models: list[dict[str, str]] = []
            seen: set[str] = set()
            for item in items:
                mid = str(item.get("id") or "").strip()
                if not mid or mid in seen:
                    continue
                low = mid.lower()
                if any(tok in low for tok in _NON_CHAT_TOKENS):
                    continue
                if provider_id == "openai" and not low.startswith(("gpt-", "o1", "o3", "o4", "chatgpt-")):
                    continue
                seen.add(mid)
                tier = "lite" if (":free" in low or "mini" in low or "haiku" in low) else "pro"
                models.append({"id": mid, "label": str(item.get("name") or mid).strip(), "tier": tier})
            if not models:
                return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids}
            models.sort(key=lambda m: (0 if m["id"].endswith(":free") else 1, m["id"]))
            return {
                "source": "live",
                "models": models[:80],
                "default_enabled": fallback_ids or [m["id"] for m in models[:4]],
            }
    except Exception as exc:
        logger.warning("Failed to list %s models: %s", provider_id, exc)
        return {"source": "fallback", "models": fallback, "default_enabled": fallback_ids, "error": str(exc)}
