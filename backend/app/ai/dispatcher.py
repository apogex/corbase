"""Unified multi-provider AI dispatcher enforcing fail-closed local_only_lock."""

from __future__ import annotations

from typing import Any, AsyncGenerator, Awaitable, Callable, Optional

from app.ai.config import load_ai_settings, sanitize_provider_id
from app.ai.gemini import list_live_gemini_models, stream_gemini_reply, test_gemini_connection
from app.ai.prompt import _sse
from app.ai.providers.anthropic import (
    list_anthropic_models,
    stream_anthropic_reply,
    test_anthropic_connection,
)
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

DisconnectFn = Optional[Callable[[], Awaitable[bool]]]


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
        async for chunk in stream_gemini_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
        ):
            if is_disconnected and await is_disconnected():
                break
            yield chunk
        return

    if pid == "ollama":
        async for chunk in stream_ollama_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        ):
            yield chunk
        return

    if pid == "anthropic":
        async for chunk in stream_anthropic_reply(
            user_message,
            history,
            context,
            lang=lang,
            model_override=model_override,
            is_disconnected=is_disconnected,
        ):
            yield chunk
        return

    # openai, openrouter, custom
    async for chunk in stream_openai_compat_reply(
        pid,
        user_message,
        history,
        context,
        lang=lang,
        model_override=model_override,
        is_disconnected=is_disconnected,
    ):
        yield chunk


async def test_ai_connection(
    *,
    provider: Optional[str] = None,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
    model: Optional[str] = None,
    allow_lan: Optional[bool] = None,
) -> dict[str, Any]:
    pid = sanitize_provider_id(provider) if provider else load_ai_settings()["active_provider"]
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
    pid = sanitize_provider_id(provider) if provider else load_ai_settings()["active_provider"]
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
