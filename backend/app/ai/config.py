"""Persistent multi-provider AI settings backed by OS Keychain, device.json, and preferences.json."""

from __future__ import annotations

import re
from typing import Any, Optional

from app.ai.url_guard import classify_endpoint_privacy, validate_provider_url
from app.config import get_settings
from app.config_store.device import VALID_AI_PROVIDERS, load_device_ai_config, save_device_ai_config
from app.config_store.preferences import load_ai_preferences, save_ai_preferences
from app.config_store.secrets import load_provider_key_info, save_provider_api_key

# Allow Ollama tags (qwen2.5:7b) and OpenRouter slugs (anthropic/claude-sonnet-4) while blocking '..' and spaces.
_MODEL_RE = re.compile(r"^(?:models/)?[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$")
VALID_RESPONSE_STYLES = ("concise", "detailed")
PROVIDER_IDS: tuple[str, ...] = VALID_AI_PROVIDERS

AVAILABLE_MODELS: list[dict[str, str]] = [
    {"id": "gemini-3.8-flash", "label": "Gemini 3.8 Flash", "tier": "flash"},
    {"id": "gemini-3.7-flash", "label": "Gemini 3.7 Flash", "tier": "flash"},
    {"id": "gemini-3.5-flash-lite", "label": "Gemini 3.5 Flash-Lite", "tier": "lite"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash", "tier": "flash"},
]

PROVIDER_DEFAULT_MODELS: dict[str, list[dict[str, str]]] = {
    "gemini": AVAILABLE_MODELS,
    "ollama": [],
    "openai": [
        {"id": "gpt-5", "label": "GPT-5", "tier": "pro"},
        {"id": "gpt-5-mini", "label": "GPT-5 Mini", "tier": "flash"},
        {"id": "gpt-5-nano", "label": "GPT-5 Nano", "tier": "lite"},
    ],
    "anthropic": [
        {"id": "claude-sonnet-5-6", "label": "Claude Sonnet 5.6", "tier": "pro"},
        {"id": "claude-opus-5-6", "label": "Claude Opus 5.6", "tier": "pro"},
        {"id": "claude-haiku-5-5", "label": "Claude Haiku 5.5", "tier": "flash"},
    ],
    "openrouter": [
        {"id": "anthropic/claude-sonnet-5-6", "label": "Claude Sonnet 5.6", "tier": "pro"},
        {"id": "openai/gpt-5-mini", "label": "GPT-5 Mini", "tier": "flash"},
        {"id": "qwen/qwen3-14b:free", "label": "Qwen3 14B (Free)", "tier": "lite"},
    ],
    "custom": [],
}

PROVIDER_BASE_URLS: dict[str, str] = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "openrouter": "https://openrouter.ai/api/v1",
}


def sanitize_provider_id(raw: Optional[str]) -> str:
    pid = (raw or "").strip().lower()
    if pid not in PROVIDER_IDS:
        raise ValueError(f"Invalid AI provider '{raw}'. Expected one of: {', '.join(PROVIDER_IDS)}.")
    return pid


def sanitize_response_style(raw: str) -> str:
    s = (raw or "").strip().lower()
    if s not in VALID_RESPONSE_STYLES:
        raise ValueError("Invalid response_style. Use 'concise' or 'detailed'.")
    return s


def sanitize_model_name(raw: str) -> str:
    """Validate a model identifier across Gemini, Ollama (:tag), OpenRouter (org/model), and custom."""
    s = raw.strip()
    if (
        not s
        or len(s) > 120
        or ".." in s
        or "//" in s
        or s.endswith("/")
        or s.endswith(":")
        or s.count("/") > 1
        or not _MODEL_RE.match(s)
    ):
        raise ValueError(
            "Invalid model name. Use 1-120 characters of letters, digits, '.', '_', ':', '/', or '-'."
        )
    return s


def sanitize_enabled_models(raw: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, str):
            raise ValueError("Each enabled model must be a string.")
        norm = sanitize_model_name(item)
        if norm not in seen:
            seen.add(norm)
            cleaned.append(norm)
    return cleaned


def mask_api_key(key: str) -> Optional[str]:
    s = (key or "").strip()
    if not s:
        return None
    if len(s) < 8:
        return "••••"
    return f"{s[:4]}...{s[-4:]}"


def _default_model_for(provider_id: str) -> str:
    if provider_id == "gemini":
        cfg = get_settings()
        return (cfg.gemini_model or "gemini-3.8-flash").strip() or "gemini-3.8-flash"
    defaults = PROVIDER_DEFAULT_MODELS.get(provider_id) or []
    return defaults[0]["id"] if defaults else ""


def _resolve_provider_models(provider_id: str, prefs: dict[str, Any]) -> tuple[str, list[str]]:
    pm = prefs.get("provider_models") or {}
    entry = pm.get(provider_id) if isinstance(pm.get(provider_id), dict) else {}
    default_model = _default_model_for(provider_id)

    raw_model = entry.get("model") if isinstance(entry.get("model"), str) else None
    if raw_model is None and provider_id == "gemini":
        raw_model = prefs.get("model")
    if isinstance(raw_model, str) and raw_model.strip():
        try:
            model = sanitize_model_name(raw_model)
        except ValueError:
            model = default_model
    else:
        model = default_model

    raw_enabled = entry.get("enabled_models") if isinstance(entry.get("enabled_models"), list) else None
    if raw_enabled is None and provider_id == "gemini":
        raw_enabled = prefs.get("enabled_models")
    enabled_models: list[str] = []
    if isinstance(raw_enabled, list):
        seen: set[str] = set()
        for item in raw_enabled:
            if isinstance(item, str) and item.strip():
                try:
                    norm = sanitize_model_name(item)
                except ValueError:
                    continue
                if norm not in seen:
                    seen.add(norm)
                    enabled_models.append(norm)
    return model, enabled_models


def _load_ai_settings_from(
    pid: str,
    dev_ai: dict[str, Any],
    prefs: dict[str, Any],
) -> dict[str, Any]:
    key_info = load_provider_key_info(pid)
    model, enabled_models = _resolve_provider_models(pid, prefs)

    raw_style = prefs.get("response_style")
    response_style = raw_style.strip().lower() if isinstance(raw_style, str) and raw_style.strip().lower() in VALID_RESPONSE_STYLES else "concise"
    share_journal_with_ai = prefs.get("share_journal_with_ai") if isinstance(prefs.get("share_journal_with_ai"), bool) else True

    base_url = PROVIDER_BASE_URLS.get(pid, "")
    num_ctx: Optional[int] = None
    allow_lan = False
    if pid in ("ollama", "custom"):
        p_dev = dev_ai["providers"][pid]
        base_url = p_dev["base_url"]
        allow_lan = bool(p_dev.get("allow_lan", False))
        if pid == "ollama":
            num_ctx = p_dev.get("num_ctx")

    privacy_mode = classify_endpoint_privacy(pid, base_url, model_id=model)
    configured = bool(key_info["api_key"]) if pid not in ("ollama", "custom") else bool(base_url.strip())

    return {
        "provider": pid,
        "active_provider": dev_ai["active_provider"],
        "local_only_lock": bool(dev_ai.get("local_only_lock", False)),
        "privacy_mode": privacy_mode,
        "configured": configured,
        "base_url": base_url,
        "num_ctx": num_ctx,
        "allow_lan": allow_lan,
        "api_key": key_info["api_key"],
        "key_source": key_info["key_source"],
        "key_storage": key_info["key_storage"],
        "has_ui_key": key_info["has_ui_key"],
        "has_env_key": key_info["has_env_key"],
        "model": model,
        "response_style": response_style,
        "share_journal_with_ai": share_journal_with_ai,
        "enabled_models": enabled_models,
    }


def load_ai_settings(provider: Optional[str] = None) -> dict[str, Any]:
    """Load effective AI settings for the requested (or active) provider."""
    dev_ai = load_device_ai_config()
    prefs = load_ai_preferences(include_quick_prompts=False)
    pid = sanitize_provider_id(provider) if provider is not None else dev_ai["active_provider"]
    return _load_ai_settings_from(pid, dev_ai, prefs)


def get_public_ai_settings() -> dict[str, Any]:
    """Return UI-safe multi-provider AI settings without exposing any raw API keys."""
    dev_ai = load_device_ai_config()
    prefs = load_ai_preferences(include_quick_prompts=True)
    active_pid = dev_ai["active_provider"]

    providers_map: dict[str, dict[str, Any]] = {}
    for pid in PROVIDER_IDS:
        resolved = _load_ai_settings_from(pid, dev_ai, prefs)
        providers_map[pid] = {
            "id": pid,
            "configured": resolved["configured"],
            "privacy_mode": resolved["privacy_mode"],
            "key_source": resolved["key_source"],
            "key_storage": resolved["key_storage"],
            "key_masked": mask_api_key(resolved["api_key"]),
            "has_ui_key": resolved["has_ui_key"],
            "has_env_key": resolved["has_env_key"],
            "base_url": resolved["base_url"],
            "num_ctx": resolved["num_ctx"],
            "allow_lan": resolved["allow_lan"],
            "model": resolved["model"],
            "enabled_models": resolved["enabled_models"],
            "available_models": PROVIDER_DEFAULT_MODELS.get(pid, []),
        }

    active = providers_map[active_pid]
    raw_style = prefs.get("response_style")
    response_style = raw_style.strip().lower() if isinstance(raw_style, str) and raw_style.strip().lower() in VALID_RESPONSE_STYLES else "concise"
    share_journal_with_ai = prefs.get("share_journal_with_ai") if isinstance(prefs.get("share_journal_with_ai"), bool) else True

    return {
        "active_provider": active_pid,
        "privacy_mode": active["privacy_mode"],
        "local_only_lock": bool(dev_ai.get("local_only_lock", False)),
        "configured": active["configured"],
        "key_source": active["key_source"],
        "key_storage": active["key_storage"],
        "key_masked": active["key_masked"],
        "has_ui_key": active["has_ui_key"],
        "has_env_key": active["has_env_key"],
        "model": active["model"],
        "response_style": response_style,
        "share_journal_with_ai": share_journal_with_ai,
        "enabled_models": active["enabled_models"],
        "available_models": active["available_models"],
        "providers": providers_map,
        "quick_prompts": prefs["quick_prompts"],
    }


def save_ai_settings(
    api_key: Optional[str] = None,
    clear_api_key: bool = False,
    model: Optional[str] = None,
    enabled_models: Optional[list[str]] = None,
    response_style: Optional[str] = None,
    share_journal_with_ai: Optional[bool] = None,
    provider: Optional[str] = None,
    active_provider: Optional[str] = None,
    set_active: bool = False,
    base_url: Optional[str] = None,
    num_ctx: Optional[int] = None,
    clear_num_ctx: bool = False,
    allow_lan: Optional[bool] = None,
    local_only_lock: Optional[bool] = None,
) -> dict[str, Any]:
    """Persist per-provider secrets (Keychain), machine settings (device.json), and prefs (preferences.json)."""
    dev_ai = load_device_ai_config()
    target_pid = sanitize_provider_id(provider) if provider is not None else dev_ai["active_provider"]

    next_active: Optional[str] = None
    if active_provider is not None:
        next_active = sanitize_provider_id(active_provider)
    elif set_active:
        next_active = target_pid

    # Validate & persist device-scoped endpoint settings first.
    validated_base_url: Optional[str] = None
    if target_pid in ("ollama", "custom") and base_url is not None:
        eff_allow_lan = bool(allow_lan) if allow_lan is not None else bool(dev_ai["providers"][target_pid].get("allow_lan", False))
        cleaned_url = base_url.strip()
        if cleaned_url:
            validated_base_url = validate_provider_url(
                cleaned_url,
                provider_id=target_pid,
                allow_lan=eff_allow_lan,
                resolve_dns=False,
            )
        else:
            validated_base_url = ""

    # Security: if custom endpoint host changes without explicitly supplying a new key, drop the old key.
    custom_url_changed = False
    if target_pid == "custom" and validated_base_url is not None:
        prev_url = (dev_ai["providers"]["custom"].get("base_url") or "").strip().rstrip("/")
        if prev_url and validated_base_url.rstrip("/") != prev_url and api_key is None:
            custom_url_changed = True

    if (
        next_active is not None
        or local_only_lock is not None
        or (target_pid in ("ollama", "custom") and (validated_base_url is not None or num_ctx is not None or clear_num_ctx or allow_lan is not None))
    ):
        save_device_ai_config(
            active_provider=next_active,
            local_only_lock=local_only_lock,
            provider_id=target_pid if target_pid in ("ollama", "custom") else None,
            base_url=validated_base_url,
            num_ctx=num_ctx,
            clear_num_ctx=clear_num_ctx,
            allow_lan=allow_lan,
        )

    # Secrets (never stored for ollama)
    if target_pid != "ollama":
        if clear_api_key or custom_url_changed:
            save_provider_api_key(target_pid, clear=True)
        elif api_key is not None:
            save_provider_api_key(target_pid, api_key=api_key)

    # Non-secret synced preferences
    prefs = load_ai_preferences(include_quick_prompts=False)
    cur_model, cur_enabled = _resolve_provider_models(target_pid, prefs)
    next_enabled: Optional[list[str]] = None
    next_model: Optional[str] = None
    next_style: Optional[str] = None

    if enabled_models is not None:
        cleaned_enabled = sanitize_enabled_models(enabled_models)
        next_enabled = cleaned_enabled
        if cleaned_enabled and model is None and cur_model not in cleaned_enabled:
            next_model = cleaned_enabled[0]

    if model is not None:
        clean_model = sanitize_model_name(model)
        next_model = clean_model
        existing_enabled = next_enabled if next_enabled is not None else cur_enabled
        if len(existing_enabled) > 0 and clean_model not in existing_enabled:
            next_enabled = [*existing_enabled, clean_model]

    if response_style is not None:
        next_style = sanitize_response_style(response_style)

    if any(
        val is not None
        for val in (next_model, next_enabled, next_style, share_journal_with_ai)
    ):
        save_ai_preferences(
            response_style=next_style,
            share_journal_with_ai=share_journal_with_ai,
            provider_id=target_pid if (next_model is not None or next_enabled is not None) else None,
            provider_model=next_model,
            provider_enabled_models=next_enabled,
        )

    return get_public_ai_settings()
