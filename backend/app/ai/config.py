"""Persistent AI settings backed by secrets.json (API key) and preferences.json (UI prefs)."""

from __future__ import annotations

import re
from typing import Any, Optional

from app.config import get_settings
from app.config_store.preferences import load_ai_preferences, save_ai_preferences
from app.config_store.secrets import load_gemini_key_info, save_gemini_api_key

_MODEL_RE = re.compile(r"^(?:models/)?[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
VALID_RESPONSE_STYLES = ("concise", "detailed")


def sanitize_response_style(raw: str) -> str:
    """Validate AI response style preference ('concise' or 'detailed')."""
    s = (raw or "").strip().lower()
    if s not in VALID_RESPONSE_STYLES:
        raise ValueError("Invalid response_style. Use 'concise' or 'detailed'.")
    return s


AVAILABLE_MODELS: list[dict[str, str]] = [
    {"id": "gemini-3.1-pro-preview", "label": "Gemini 3.1 Pro Preview", "tier": "pro"},
    {"id": "gemini-3-flash-preview", "label": "Gemini 3 Flash Preview", "tier": "flash"},
    {"id": "gemini-2.5-pro", "label": "Gemini 2.5 Pro", "tier": "pro"},
    {"id": "gemini-2.5-flash", "label": "Gemini 2.5 Flash", "tier": "flash"},
    {"id": "gemini-2.5-flash-lite", "label": "Gemini 2.5 Flash-Lite", "tier": "lite"},
]


def sanitize_model_name(raw: str) -> str:
    """Validate a Gemini model identifier."""
    s = raw.strip()
    if not s or len(s) > 80 or ".." in s or not _MODEL_RE.match(s):
        raise ValueError(
            "Invalid Gemini model name. Use 1-80 characters of letters, digits, '.', '_', or '-'."
        )
    return s


def sanitize_enabled_models(raw: list[str]) -> list[str]:
    """Validate and deduplicate a list of Gemini model identifiers."""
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
    """Return a non-sensitive preview of an API key."""
    s = key.strip()
    if not s:
        return None
    if len(s) < 8:
        return "••••"
    return f"{s[:4]}...{s[-4:]}"


def load_ai_settings() -> dict[str, Any]:
    """Load effective Gemini API key (secrets.json/.env) and prefs (preferences.json)."""
    cfg = get_settings()
    key_info = load_gemini_key_info()
    prefs = load_ai_preferences()

    default_model = (cfg.gemini_model or "gemini-2.5-pro").strip() or "gemini-2.5-pro"
    ui_model = prefs.get("model")
    if isinstance(ui_model, str) and ui_model.strip():
        try:
            model = sanitize_model_name(ui_model)
        except ValueError:
            model = default_model
    else:
        model = default_model

    enabled_models: list[str] = []
    raw_enabled = prefs.get("enabled_models")
    if isinstance(raw_enabled, list):
        seen_enabled: set[str] = set()
        for item in raw_enabled:
            if isinstance(item, str) and item.strip():
                try:
                    norm = sanitize_model_name(item)
                except ValueError:
                    continue
                if norm not in seen_enabled:
                    seen_enabled.add(norm)
                    enabled_models.append(norm)

    raw_style = prefs.get("response_style")
    if isinstance(raw_style, str) and raw_style.strip().lower() in VALID_RESPONSE_STYLES:
        response_style = raw_style.strip().lower()
    else:
        response_style = "concise"

    raw_share_journal = prefs.get("share_journal_with_ai")
    share_journal_with_ai = raw_share_journal if isinstance(raw_share_journal, bool) else True

    return {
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


def get_public_ai_settings() -> dict[str, Any]:
    """Return UI-safe AI settings without exposing the raw API key."""
    resolved = load_ai_settings()
    return {
        "configured": bool(resolved["api_key"]),
        "key_source": resolved["key_source"],
        "key_storage": resolved["key_storage"],
        "key_masked": mask_api_key(resolved["api_key"]),
        "has_ui_key": resolved["has_ui_key"],
        "has_env_key": resolved["has_env_key"],
        "model": resolved["model"],
        "response_style": resolved["response_style"],
        "share_journal_with_ai": resolved["share_journal_with_ai"],
        "enabled_models": resolved["enabled_models"],
        "available_models": AVAILABLE_MODELS,
    }


def save_ai_settings(
    api_key: Optional[str] = None,
    clear_api_key: bool = False,
    model: Optional[str] = None,
    enabled_models: Optional[list[str]] = None,
    response_style: Optional[str] = None,
    share_journal_with_ai: Optional[bool] = None,
) -> dict[str, Any]:
    """Persist API key in secrets.json (0o600) and preferences in synced preferences.json."""
    if clear_api_key:
        save_gemini_api_key(clear=True)
    elif api_key is not None:
        save_gemini_api_key(api_key=api_key)

    current_prefs = load_ai_preferences()
    next_enabled: Optional[list[str]] = None
    next_model: Optional[str] = None
    next_style: Optional[str] = None

    if enabled_models is not None:
        cleaned_enabled = sanitize_enabled_models(enabled_models)
        next_enabled = cleaned_enabled
        if cleaned_enabled and model is None:
            current_model = current_prefs.get("model") or load_ai_settings()["model"]
            if current_model not in cleaned_enabled:
                next_model = cleaned_enabled[0]

    if model is not None:
        clean_model = sanitize_model_name(model)
        next_model = clean_model
        existing_enabled = next_enabled if next_enabled is not None else current_prefs.get("enabled_models")
        if isinstance(existing_enabled, list) and len(existing_enabled) > 0 and clean_model not in existing_enabled:
            next_enabled = [*existing_enabled, clean_model]

    if response_style is not None:
        next_style = sanitize_response_style(response_style)

    if any(
        val is not None
        for val in (next_model, next_enabled, next_style, share_journal_with_ai)
    ):
        save_ai_preferences(
            model=next_model,
            enabled_models=next_enabled,
            response_style=next_style,
            share_journal_with_ai=share_journal_with_ai,
        )

    return get_public_ai_settings()
