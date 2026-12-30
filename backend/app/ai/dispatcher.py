"""Unified multi-provider AI dispatcher enforcing fail-closed local_only_lock."""

from __future__ import annotations

import contextlib
from typing import Any, AsyncGenerator, Optional

from app.ai.config import PROVIDER_DEFAULT_MODELS, load_ai_settings, sanitize_provider_id
from app.ai.gemini import list_live_gemini_models, stream_gemini_reply, test_gemini_connection
from app.ai.prompt import _sse
from app.ai.providers.anthropic import (
    list_anthropic_models,
    stream_anthropic_reply,
    test_anthropic_connection,
)
from app.ai.providers.common import DisconnectFn
from app.ai.providers.ollama import (
    list_ollama_models,
    stream_ollama_reply,
    test_ollama_connection,
)
from app.ai.providers.openai_compat import (
    list_openai_compat_models,
    stream_openai_compat_reply,
    test_openai_compat_connection,
)
from app.ai.url_guard import classify_endpoint_privacy, normalize_ollama_base_url, validate_provider_url_async


async def stream_ai_reply(
    user_message: str,
    history: list[dict[str, str]],
    context: Optional[dict[str, Any]] = None,
    lang: str = "en",
    provider_override: Optional[str] = None,
    model_override: Optional[str] = None,
    is_disconnected: DisconnectFn = None,
) -> AsyncGenerator[str, None]:
    active_cfg = load_ai_settings()
    try:
        pid = sanitize_provider_id(provider_override) if provider_override else active_cfg["active_provider"]
    except ValueError as exc:
        yield _sse("error", {"message": str(exc)})
        return

    # Fail-closed guard: never send data to a cloud/unverified provider when local_only_lock is enabled.
    target_cfg = active_cfg if pid == active_cfg["active_provider"] else load_ai_settings(pid)
    if active_cfg.get("local_only_lock") and target_cfg.get("privacy_mode") != "local":
        yield _sse(
            "error",
            {
                "message": (
                    "Включён режим «Только локально». Отправка запроса во внешний или непроверенный сервис заблокирована."
                    if lang == "ru"
                    else "Local-only lock is enabled. Sending data to a cloud or unverified provider is blocked."
                )
            },
        )
        return

    if pid == "gemini":
        provider_stream = stream_gemini_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        )
    elif pid == "ollama":
        provider_stream = stream_ollama_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        )
    elif pid == "anthropic":
        provider_stream = stream_anthropic_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        )
    else:
        # openai, openrouter, custom
        provider_stream = stream_openai_compat_reply(
            pid,
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        )

    async with contextlib.aclosing(provider_stream) as stream:
        async for chunk in stream:
            yield chunk


async def test_ai_connection(
    *,
    provider: Optional[str] = None,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    model: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    active_cfg = load_ai_settings()
    pid = sanitize_provider_id(provider) if provider else active_cfg["active_provider"]
    if active_cfg.get("local_only_lock"):
        if pid != "ollama":
            return {
                "provider": pid,
                "ok": False,
                "error": "Local-only lock is enabled. Testing cloud or unverified providers is blocked.",
            }
        ollama_cfg = load_ai_settings("ollama")
        raw_url = (base_url or "").strip() or ollama_cfg.get("base_url") or "http://127.0.0.1:11434"
        eff_allow_lan = bool(allow_lan) if allow_lan is not None else bool(ollama_cfg.get("allow_lan", False))
        eff_model = (model or "").strip() or ollama_cfg.get("model") or ""
        try:
            validated_url = await validate_provider_url_async(
                normalize_ollama_base_url(raw_url),
                provider_id="ollama",
                allow_lan=eff_allow_lan,
                resolve_dns=True,
            )
        except ValueError as exc:
            return {"provider": pid, "ok": False, "model": eff_model, "error": str(exc)}
        if classify_endpoint_privacy("ollama", validated_url, model_id=eff_model) != "local":
            return {
                "provider": pid,
                "ok": False,
                "model": eff_model,
                "error": "Local-only lock is enabled. Non-loopback or cloud Ollama endpoints are blocked.",
            }
    if pid == "gemini":
        res = await test_gemini_connection(api_key=api_key, model=model)
        return {"provider": pid, **res}
    if pid == "ollama":
        res = await test_ollama_connection(base_url=base_url, model=model, allow_lan=allow_lan)
        return {"provider": pid, **res}
    if pid == "anthropic":
        res = await test_anthropic_connection(api_key=api_key, model=model)
        return {"provider": pid, **res}
    res = await test_openai_compat_connection(
        pid,
        api_key=api_key,
        base_url=base_url,
        model=model,
        allow_lan=allow_lan,
    )
    return {"provider": pid, **res}


async def list_ai_provider_models(
    *,
    provider: Optional[str] = None,
    force_refresh: bool = False,
) -> dict[str, Any]:
    active_cfg = load_ai_settings()
    pid = sanitize_provider_id(provider) if provider else active_cfg["active_provider"]
    if active_cfg.get("local_only_lock"):
        allow_network = False
        if pid == "ollama":
            ollama_cfg = active_cfg if pid == active_cfg["active_provider"] else load_ai_settings("ollama")
            raw_url = ollama_cfg.get("base_url") or "http://127.0.0.1:11434"
            eff_allow_lan = bool(ollama_cfg.get("allow_lan", False))
            try:
                validated_url = await validate_provider_url_async(
                    normalize_ollama_base_url(raw_url),
                    provider_id="ollama",
                    allow_lan=eff_allow_lan,
                    resolve_dns=True,
                )
                allow_network = classify_endpoint_privacy("ollama", validated_url) == "local"
            except ValueError:
                allow_network = False
        if not allow_network:
            fallback = PROVIDER_DEFAULT_MODELS.get(pid, [])
            payload: dict[str, Any] = {
                "provider": pid,
                "source": "locked",
                "models": fallback,
                "default_enabled": [m["id"] for m in fallback],
            }
            if pid == "ollama":
                payload["reachable"] = False
            return payload
    if pid == "gemini":
        res = await list_live_gemini_models(force_refresh=force_refresh)
        return {"provider": pid, **res}
    if pid == "ollama":
        res = await list_ollama_models()
        return {"provider": pid, **res}
    if pid == "anthropic":
        res = await list_anthropic_models()
        return {"provider": pid, **res}
    res = await list_openai_compat_models(pid)
    return {"provider": pid, **res}
