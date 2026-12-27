"""Gemini AI streaming analyst with read-only function calling."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import time
from typing import Any, AsyncGenerator, Optional

from app.ai.config import AVAILABLE_MODELS, load_ai_settings, sanitize_model_name
from app.ai.prompt import (
    _build_system_prompt,
    _resolve_reply_language,
    _sse,
    is_plan_intent,
)
from app.ai.providers.common import DisconnectFn, normalize_history, resolve_model_override
from app.ai.tools import (
    TOOL_REGISTRY,
    build_compact_snapshot,
    get_journal_entries,
    get_metric_timeseries,
    get_period_report,
    get_readiness_summary,
    get_sleep_breakdown,
    get_training_load_history,
    get_training_plan,
    get_workouts_detail,
    run_readonly_sql,
)

logger = logging.getLogger(__name__)


def _coalesce_model_parts(parts: list[Any], types_mod: Any) -> list[Any]:
    """Merge consecutive streamed text chunks and drop empty/unsigned thought parts before replaying history."""
    out: list[Any] = []
    text_buf: list[str] = []

    def flush_text() -> None:
        if text_buf:
            merged = "".join(text_buf)
            text_buf.clear()
            if merged:
                out.append(types_mod.Part.from_text(text=merged))

    for part in parts:
        is_thought = bool(getattr(part, "thought", False))
        has_fc = getattr(part, "function_call", None) is not None
        has_sig = bool(getattr(part, "thought_signature", None))
        txt = getattr(part, "text", None)

        if has_fc:
            flush_text()
            out.append(part)
        elif is_thought:
            if has_sig:
                flush_text()
                out.append(part)
        elif txt:
            if has_sig:
                flush_text()
                out.append(part)
            else:
                text_buf.append(txt)
        elif has_sig:
            flush_text()
            out.append(part)

    flush_text()
    return out


async def stream_gemini_reply(
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    model_override: Optional[str] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    ai_cfg = load_ai_settings("gemini")
    api_key = ai_cfg["api_key"]
    response_style = ai_cfg.get("response_style", "concise")
    try:
        model_name = resolve_model_override(ai_cfg["model"], model_override)
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    if not api_key:
        msg = (
            "### Ключ Gemini API не настроен\n\n"
            "Нажмите на иконку шестерёнки в правом верхнем углу панели ИИ и вставьте ваш ключ Gemini API - "
            "он сохранится локально в системном хранилище ключей (или `secrets.json` при отсутствии) и заработает сразу без перезапуска.\n\n"
            "Либо задайте `GEMINI_API_KEY` в переменных окружения или `.env` и перезапустите сервер.\n\n"
            "Все аналитические read-only инструменты (`get_readiness_summary`, `get_metric_timeseries`, "
            "`get_sleep_breakdown`, `get_workouts_detail`, `get_training_load_history`) уже готовы к работе."
            if lang == "ru"
            else (
                "### Gemini API Key Not Configured\n\n"
                "Click the gear icon in the top-right corner of the AI panel and enter your Gemini API key - "
                "it is saved locally in your system keychain (or `secrets.json` as fallback) and takes effect immediately without a restart.\n\n"
                "Alternatively, set `GEMINI_API_KEY` in the environment or `.env` and restart the server.\n\n"
                "All read-only analytical tools (`get_readiness_summary`, `get_metric_timeseries`, "
                "`get_sleep_breakdown`, `get_workouts_detail`, `get_training_load_history`) are already ready."
            )
        )
        yield _sse("delta", {"text": msg})
        yield _sse("done", {"content": msg, "tool_calls": []})
        return

    from google import genai
    from google.genai import types

    http_options = types.HttpOptions(
        timeout=60_000,
        client_args={"trust_env": False, "follow_redirects": False},
        async_client_args={"trust_env": False, "follow_redirects": False},
    )
    client = genai.Client(api_key=api_key, http_options=http_options)

    effective_lang = _resolve_reply_language(user_message, history, lang)
    snapshot_text = await asyncio.to_thread(build_compact_snapshot, context, lang=effective_lang)
    snapshot_block = f"\n\n[Live Telemetry Snapshot]\n{snapshot_text}" if snapshot_text else ""

    contents: list[types.Content] = []
    for item in normalize_history(history, max_items=6, max_chars=1200, assistant_role="model"):
        contents.append(
            types.Content(role=item["role"], parts=[types.Part.from_text(text=item["content"])])
        )
    contents.append(
        types.Content(role="user", parts=[types.Part.from_text(text=user_message + snapshot_block)])
    )

    sys_prompt = _build_system_prompt(
        effective_lang,
        response_style=response_style,
        include_plan_schema=is_plan_intent(user_message),
    )
    max_tokens = 16384 if response_style == "detailed" else 8192

    tools = [
        get_period_report,
        get_readiness_summary,
        get_metric_timeseries,
        get_sleep_breakdown,
        get_workouts_detail,
        get_training_load_history,
        get_journal_entries,
        get_training_plan,
        run_readonly_sql,
    ]
    gen_config_with_tools = types.GenerateContentConfig(
        system_instruction=sys_prompt,
        tools=tools,
        automatic_function_calling=types.AutomaticFunctionCallingConfig(disable=True),
        temperature=0.3,
        max_output_tokens=max_tokens,
    )
    gen_config_final = types.GenerateContentConfig(
        system_instruction=sys_prompt,
        temperature=0.3,
        max_output_tokens=max_tokens,
    )

    recorded_tools: list[dict[str, Any]] = []
    full_text_parts: list[str] = []
    api_calls = 0
    total_in_tokens = 0
    total_out_tokens = 0
    total_thoughts_tokens = 0
    aborted = False

    try:
        # Tool-calling loop capped at 5 rounds (max 4 tool rounds + 1 final synthesis round)
        for round_idx in range(5):
            if is_disconnected and await is_disconnected():
                aborted = True
                break
            active_config = gen_config_final if round_idx == 4 else gen_config_with_tools
            api_calls += 1
            round_parts: list[types.Part] = []
            round_fn_calls: list[Any] = []
            round_usage: Any = None
            async with asyncio.timeout(90.0):
                stream = await client.aio.models.generate_content_stream(
                    model=model_name,
                    contents=contents,
                    config=active_config,
                )
                try:
                    async for chunk in stream:
                        if is_disconnected and await is_disconnected():
                            aborted = True
                            break
                        um = getattr(chunk, "usage_metadata", None)
                        if um is not None:
                            round_usage = um
                        cand_parts = (
                            chunk.candidates[0].content.parts
                            if (
                                chunk.candidates
                                and chunk.candidates[0].content
                                and chunk.candidates[0].content.parts
                            )
                            else []
                        )
                        for part in cand_parts:
                            round_parts.append(part)
                            if getattr(part, "function_call", None):
                                round_fn_calls.append(part.function_call)
                            elif getattr(part, "text", None) and not getattr(part, "thought", False):
                                full_text_parts.append(part.text)
                                yield _sse("delta", {"text": part.text})
                finally:
                    aclose_stream = getattr(stream, "aclose", None)
                    if callable(aclose_stream):
                        try:
                            await aclose_stream()
                        except Exception:
                            pass

            if aborted:
                return

            if round_usage is not None:
                total_in_tokens += int(getattr(round_usage, "prompt_token_count", 0) or 0)
                total_out_tokens += int(getattr(round_usage, "candidates_token_count", 0) or 0)
                total_thoughts_tokens += int(getattr(round_usage, "thoughts_token_count", 0) or 0)

            if not round_fn_calls or round_idx == 4:
                break

            coalesced = _coalesce_model_parts(round_parts, types)
            if coalesced:
                contents.append(types.Content(role="model", parts=coalesced))

            fn_response_parts: list[types.Part] = []
            for fc in round_fn_calls:
                if is_disconnected and await is_disconnected():
                    return
                name = fc.name or ""
                args = dict(fc.args or {})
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
                fn_response_parts.append(
                    types.Part.from_function_response(name=name, response={"result": result})
                )

            contents.append(types.Content(role="user", parts=fn_response_parts))

        if aborted:
            return

        # Fallback: if tool calls succeeded but visible output is still empty, request a direct synthesis.
        if recorded_tools and not "".join(full_text_parts).strip():
            if is_disconnected and await is_disconnected():
                return
            api_calls += 1
            prompt_hint = (
                "Сформируй итоговый ответ на основе полученных данных выше."
                if effective_lang == "ru"
                else "Synthesize the final answer directly from the tool data above."
            )
            fallback_contents = [
                *contents,
                types.Content(role="user", parts=[types.Part.from_text(text=prompt_hint)]),
            ]
            fallback_resp = await asyncio.wait_for(
                client.aio.models.generate_content(
                    model=model_name,
                    contents=fallback_contents,
                    config=gen_config_final,
                ),
                timeout=60.0,
            )
            um_fb = getattr(fallback_resp, "usage_metadata", None)
            if um_fb is not None:
                total_in_tokens += int(getattr(um_fb, "prompt_token_count", 0) or 0)
                total_out_tokens += int(getattr(um_fb, "candidates_token_count", 0) or 0)
                total_thoughts_tokens += int(getattr(um_fb, "thoughts_token_count", 0) or 0)
            fb_text = (getattr(fallback_resp, "text", None) or "").strip()
            if fb_text:
                full_text_parts.append(fb_text)
                yield _sse("delta", {"text": fb_text})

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
                    "thoughts_tokens": total_thoughts_tokens,
                },
            },
        )
    except Exception as exc:
        logger.exception("Gemini streaming error: %s", exc)
        yield _sse("error", {"message": f"Gemini API error: {exc}"})
    finally:
        try:
            aio_client = getattr(client, "aio", None)
            aclose_fn = getattr(aio_client, "aclose", None)
            if callable(aclose_fn):
                await aclose_fn()
        except Exception:
            pass
        try:
            close_fn = getattr(client, "close", None)
            if callable(close_fn):
                close_fn()
        except Exception:
            pass


async def test_gemini_connection(
    api_key: Optional[str] = None,
    model: Optional[str] = None,
) -> dict[str, Any]:
    """Validate a Gemini API key + model with a minimal non-tool request."""
    ai_cfg = load_ai_settings("gemini")
    effective_key = (api_key or "").strip() or ai_cfg["api_key"]
    try:
        effective_model = (
            sanitize_model_name(model) if (model is not None and model.strip()) else ai_cfg["model"]
        )
    except ValueError as exc:
        return {"ok": False, "model": model or ai_cfg["model"], "error": str(exc)}

    if not effective_key:
        return {"ok": False, "model": effective_model, "error": "Gemini API key is not configured."}

    from google import genai
    from google.genai import types

    t0 = time.monotonic()
    client = None
    try:
        http_options = types.HttpOptions(
            client_args={"trust_env": False, "follow_redirects": False},
            async_client_args={"trust_env": False, "follow_redirects": False},
        )
        client = genai.Client(api_key=effective_key, http_options=http_options)
        resp = await asyncio.wait_for(
            client.aio.models.generate_content(
                model=effective_model,
                contents="Reply with OK.",
                config=types.GenerateContentConfig(max_output_tokens=16, temperature=0.0),
            ),
            timeout=20.0,
        )
        latency_ms = int((time.monotonic() - t0) * 1000)
        return {
            "ok": True,
            "model": effective_model,
            "latency_ms": latency_ms,
            "reply": (resp.text or "OK").strip(),
        }
    except Exception as exc:
        logger.warning("Gemini connection test failed for model=%s: %s", effective_model, exc)
        return {"ok": False, "model": effective_model, "error": str(exc)}
    finally:
        if client is not None:
            try:
                aio_c = getattr(client, "aio", None)
                if callable(getattr(aio_c, "aclose", None)):
                    await aio_c.aclose()
            except Exception:
                pass
            try:
                if callable(getattr(client, "close", None)):
                    client.close()
            except Exception:
                pass


_NON_CHAT_MODEL_TOKENS = (
    "image",
    "tts",
    "audio",
    "live",
    "embedding",
    "robotics",
    "computer-use",
    "deep-research",
    "veo",
    "imagen",
    "lyria",
    "nano-banana",
    "banana",
    "vision",
)
_GEM_VER_RE = re.compile(r"^gemini-(\d+)(?:\.(\d+))?")
_DATED_MODEL_RE = re.compile(r"(?:-\d{4}-\d{2}-\d{2}|-\d{2}-\d{2}|-exp-|-00\d)$")


def _model_major_version(model_id: str) -> int:
    m = _GEM_VER_RE.match(model_id)
    return int(m.group(1)) if m else 0


def _model_variant_family(model_id: str) -> tuple[int, str]:
    major = _model_major_version(model_id)
    rest = re.sub(r"^gemini-\d+(?:\.\d+)?-?", "", model_id)
    rest = re.sub(r"-(?:preview|latest)$", "", rest)
    return (major, rest or "base")


def _model_sort_key(model_id: str) -> tuple[int, int, int, int, int, int, str]:
    m = _GEM_VER_RE.match(model_id)
    major = int(m.group(1)) if m else 0
    minor = int(m.group(2)) if (m and m.group(2)) else 0
    if "pro" in model_id:
        tier_rank = 0
    elif "lite" in model_id:
        tier_rank = 2
    else:
        tier_rank = 1
    is_dated = 1 if _DATED_MODEL_RE.search(model_id) else 0
    is_preview = 1 if "preview" in model_id else 0
    return (-major, -minor, tier_rank, is_dated, is_preview, len(model_id), model_id)


def _compute_default_enabled(sorted_models: list[dict[str, str]]) -> list[str]:
    versioned = [item for item in sorted_models if _model_major_version(item["id"]) > 0]
    if not versioned:
        return [item["id"] for item in sorted_models[:6]]
    max_major = max(_model_major_version(item["id"]) for item in versioned)
    recent = [item for item in versioned if _model_major_version(item["id"]) >= max_major - 1]
    enabled: list[str] = []
    seen_families: set[tuple[int, str]] = set()
    for item in recent:
        fam = _model_variant_family(item["id"])
        if fam in seen_families:
            continue
        seen_families.add(fam)
        enabled.append(item["id"])
    return enabled


_MODELS_CACHE_TTL_SEC = 6 * 3600
_MODELS_CACHE_MAX_ENTRIES = 8
_MODELS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}


def _prune_models_cache(now: float) -> None:
    expired = [k for k, (ts, _) in _MODELS_CACHE.items() if now - ts >= _MODELS_CACHE_TTL_SEC]
    for k in expired:
        _MODELS_CACHE.pop(k, None)
    while len(_MODELS_CACHE) > _MODELS_CACHE_MAX_ENTRIES:
        oldest_key = min(_MODELS_CACHE, key=lambda k: _MODELS_CACHE[k][0])
        _MODELS_CACHE.pop(oldest_key, None)


async def list_live_gemini_models(
    api_key: Optional[str] = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Fetch all Gemini chat models via the user's API key (6h in-memory TTL cache)."""
    ai_cfg = load_ai_settings("gemini")
    effective_key = (api_key or "").strip() or ai_cfg["api_key"]
    fallback_ids = [m["id"] for m in AVAILABLE_MODELS]
    if not effective_key:
        return {"source": "fallback", "models": AVAILABLE_MODELS, "default_enabled": fallback_ids}

    now = time.monotonic()
    _prune_models_cache(now)
    cache_key = hashlib.sha256(effective_key.encode("utf-8")).hexdigest()[:16]
    if not force_refresh and cache_key in _MODELS_CACHE:
        cached_at, cached_payload = _MODELS_CACHE[cache_key]
        if now - cached_at < _MODELS_CACHE_TTL_SEC:
            return cached_payload

    from google import genai
    from google.genai import types

    client = None
    try:
        http_options = types.HttpOptions(
            client_args={"trust_env": False, "follow_redirects": False},
            async_client_args={"trust_env": False, "follow_redirects": False},
        )
        client = genai.Client(api_key=effective_key, http_options=http_options)

        async def _collect() -> list[dict[str, str]]:
            pager = await client.aio.models.list()
            found: list[dict[str, str]] = []
            seen: set[str] = set()
            async for m in pager:
                raw_name = getattr(m, "name", "") or ""
                model_id = raw_name.removeprefix("models/").strip()
                if not model_id or not model_id.startswith("gemini-") or model_id in seen:
                    continue
                low = model_id.lower()
                if any(tok in low for tok in _NON_CHAT_MODEL_TOKENS):
                    continue
                actions = getattr(m, "supported_actions", None) or []
                if actions and "generateContent" not in actions:
                    continue
                seen.add(model_id)
                tier = "pro" if "pro" in low else ("lite" if "lite" in low else "flash")
                label = (getattr(m, "display_name", None) or model_id).strip()
                found.append({"id": model_id, "label": label, "tier": tier})
            return found

        collected = await asyncio.wait_for(_collect(), timeout=15.0)
        if not collected:
            return {"source": "fallback", "models": AVAILABLE_MODELS, "default_enabled": fallback_ids}

        collected.sort(key=lambda item: _model_sort_key(item["id"]))
        default_enabled = _compute_default_enabled(collected)
        result = {"source": "live", "models": collected, "default_enabled": default_enabled}
        _MODELS_CACHE[cache_key] = (time.monotonic(), result)
        _prune_models_cache(time.monotonic())
        return result
    except Exception as exc:
        logger.warning("Failed to list live Gemini models: %s", exc)
        return {
            "source": "fallback",
            "models": AVAILABLE_MODELS,
            "default_enabled": fallback_ids,
            "error": str(exc),
        }
    finally:
        if client is not None:
            try:
                aio_c = getattr(client, "aio", None)
                if callable(getattr(aio_c, "aclose", None)):
                    await aio_c.aclose()
            except Exception:
                pass
            try:
                if callable(getattr(client, "close", None)):
                    client.close()
            except Exception:
                pass
