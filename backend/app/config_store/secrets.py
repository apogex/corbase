"""Local-only secret credentials backed by OS Keychain / libsecret with secrets.json (0o600) fallback.

Supports per-provider API keys while preserving 100% backward compatibility with the
existing macOS Keychain account (`gemini_api_key`) and legacy `secrets.json` format.
"""

from __future__ import annotations

import json
import logging
import os
import re
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store import keychain
from app.config_store.device import get_local_config_dir
from app.config_store.registry import CONFIG_VERSION
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)

_PROVIDER_ID_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
SUPPORTED_SECRET_PROVIDERS = ("gemini", "openai", "anthropic", "openrouter", "custom")
_ENV_KEY_MAP: dict[str, str] = {
    "gemini": "GEMINI_API_KEY",
    "openai": "OPENAI_API_KEY",
    "anthropic": "ANTHROPIC_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
}


def get_secrets_config_path() -> Path:
    """Return path to local-only secrets.json."""
    return get_local_config_dir() / "secrets.json"


def _validate_provider_id(provider_id: str) -> str:
    pid = (provider_id or "").strip().lower()
    if not _PROVIDER_ID_RE.match(pid):
        raise ValueError(f"Invalid provider identifier: {provider_id!r}.")
    return pid


def _keychain_account_for(provider_id: str) -> str:
    pid = _validate_provider_id(provider_id)
    if pid == "gemini":
        return keychain.GEMINI_API_KEY_ACCOUNT
    return f"api_key:{pid}"


def _read_secrets_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Failed to parse secrets config from %s: %s", path, exc)
        return {}


def _extract_file_keys(raw: dict[str, Any]) -> dict[str, str]:
    keys: dict[str, str] = {}
    legacy_gem = raw.get("gemini_api_key")
    if isinstance(legacy_gem, str) and legacy_gem.strip():
        keys["gemini"] = legacy_gem.strip()
    raw_map = raw.get("provider_keys")
    if isinstance(raw_map, dict):
        for pid, val in raw_map.items():
            if isinstance(pid, str) and _PROVIDER_ID_RE.match(pid) and isinstance(val, str) and val.strip():
                keys[pid] = val.strip()
    return keys


def _write_secrets_file_map(file_keys: dict[str, str], *, storage: str) -> None:
    payload: dict[str, Any] = {"version": CONFIG_VERSION, "storage": storage}
    clean_keys = {k: v.strip() for k, v in file_keys.items() if isinstance(v, str) and v.strip()}
    if "gemini" in clean_keys:
        payload["gemini_api_key"] = clean_keys["gemini"]
    other = {k: v for k, v in clean_keys.items() if k != "gemini"}
    if other:
        payload["provider_keys"] = other
    atomic_write_json(get_secrets_config_path(), payload, mode=0o600)


def _env_key_for(provider_id: str) -> str:
    if provider_id == "gemini":
        cfg_val = (get_settings().gemini_api_key or "").strip()
        if cfg_val:
            return cfg_val
    env_name = _ENV_KEY_MAP.get(provider_id)
    if not env_name:
        return ""
    return os.environ.get(env_name, "").strip()


def load_provider_key_info(provider_id: str) -> dict[str, Any]:
    """Resolve effective API key for a single provider (OS Keychain/file overrides env var)."""
    pid = _validate_provider_id(provider_id)
    env_key_clean = _env_key_for(pid)

    if pid not in SUPPORTED_SECRET_PROVIDERS:
        return {
            "provider": pid,
            "api_key": "",
            "key_source": "none",
            "key_storage": "none",
            "has_ui_key": False,
            "has_env_key": False,
        }

    raw = _read_secrets_file(get_secrets_config_path())
    file_keys = _extract_file_keys(raw)
    file_key = file_keys.get(pid, "")
    account = _keychain_account_for(pid)

    ui_key_clean = ""
    ui_storage = "file"
    try:
        kc_key = (keychain.get_secret(keychain.KEYCHAIN_SERVICE, account) or "").strip()
        if file_key:
            try:
                keychain.set_secret(keychain.KEYCHAIN_SERVICE, account, file_key)
                verified = (keychain.get_secret(keychain.KEYCHAIN_SERVICE, account) or "").strip()
                if verified == file_key:
                    remaining = {k: v for k, v in file_keys.items() if k != pid}
                    _write_secrets_file_map(remaining, storage="file" if remaining else "keychain")
                    logger.info("Migrated %s API key from secrets.json into OS keychain.", pid)
                    ui_key_clean = file_key
                    ui_storage = "keychain"
                else:
                    ui_key_clean = file_key
                    ui_storage = "file"
            except keychain.KeychainUnavailableError:
                ui_key_clean = file_key
                ui_storage = "file"
        else:
            ui_key_clean = kc_key
            ui_storage = "keychain"
    except keychain.KeychainUnavailableError:
        ui_key_clean = file_key
        ui_storage = "file"

    if ui_key_clean:
        return {
            "provider": pid,
            "api_key": ui_key_clean,
            "key_source": "ui",
            "key_storage": ui_storage,
            "has_ui_key": True,
            "has_env_key": bool(env_key_clean),
        }
    if env_key_clean:
        return {
            "provider": pid,
            "api_key": env_key_clean,
            "key_source": "env",
            "key_storage": "env",
            "has_ui_key": False,
            "has_env_key": True,
        }
    return {
        "provider": pid,
        "api_key": "",
        "key_source": "none",
        "key_storage": "none",
        "has_ui_key": False,
        "has_env_key": False,
    }


def save_provider_api_key(
    provider_id: str,
    api_key: Optional[str] = None,
    *,
    clear: bool = False,
) -> dict[str, Any]:
    """Persist or clear one provider's API key in OS Keychain (fallback: per-provider secrets.json)."""
    pid = _validate_provider_id(provider_id)
    if pid not in SUPPORTED_SECRET_PROVIDERS:
        raise ValueError(f"Provider {pid!r} does not store API keys.")

    raw = _read_secrets_file(get_secrets_config_path())
    file_keys = _extract_file_keys(raw)
    account = _keychain_account_for(pid)

    if clear:
        try:
            keychain.delete_secret(keychain.KEYCHAIN_SERVICE, account)
            remaining = {k: v for k, v in file_keys.items() if k != pid}
            _write_secrets_file_map(remaining, storage="file" if remaining else "keychain")
        except keychain.KeychainUnavailableError:
            remaining = {k: v for k, v in file_keys.items() if k != pid}
            _write_secrets_file_map(remaining, storage="file")
        return load_provider_key_info(pid)

    if api_key is not None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("API key cannot be empty.")
        try:
            keychain.set_secret(keychain.KEYCHAIN_SERVICE, account, cleaned)
            verified = (keychain.get_secret(keychain.KEYCHAIN_SERVICE, account) or "").strip()
            if verified == cleaned:
                remaining = {k: v for k, v in file_keys.items() if k != pid}
                _write_secrets_file_map(remaining, storage="file" if remaining else "keychain")
                return load_provider_key_info(pid)
            logger.warning("OS keychain read-back mismatch for %s; falling back to secrets.json.", pid)
        except keychain.KeychainUnavailableError as exc:
            logger.warning("OS keychain unavailable (%s); falling back to secrets.json (0o600).", exc)
        file_keys[pid] = cleaned
        _write_secrets_file_map(file_keys, storage="file")

    return load_provider_key_info(pid)


def load_secrets() -> dict[str, Any]:
    """Load effective secrets across providers (backward-compatible gemini_api_key top-level field)."""
    gem = load_provider_key_info("gemini")
    raw = _read_secrets_file(get_secrets_config_path())
    file_keys = _extract_file_keys(raw)
    provider_keys: dict[str, str] = {}
    for pid in SUPPORTED_SECRET_PROVIDERS:
        info = gem if pid == "gemini" else load_provider_key_info(pid)
        if info["has_ui_key"]:
            provider_keys[pid] = info["api_key"]
    return {
        "version": CONFIG_VERSION,
        "gemini_api_key": gem["api_key"] if gem["has_ui_key"] else "",
        "provider_keys": provider_keys,
        "storage": "file" if file_keys else gem["key_storage"] if gem["has_ui_key"] else "keychain",
    }


def migrate_file_secrets_to_keychain() -> bool:
    """Attempt to migrate all plain-text provider secrets on disk into OS Keychain and scrub disk."""
    raw = _read_secrets_file(get_secrets_config_path())
    file_keys = _extract_file_keys(raw)
    if not file_keys:
        return False
    for pid in list(file_keys.keys()):
        load_provider_key_info(pid)
    remaining = _extract_file_keys(_read_secrets_file(get_secrets_config_path()))
    return len(remaining) == 0


def clear_all_secrets() -> None:
    """Delete all provider secrets from OS Keychain (if available) and remove local secrets.json."""
    for pid in SUPPORTED_SECRET_PROVIDERS:
        try:
            keychain.delete_secret(keychain.KEYCHAIN_SERVICE, _keychain_account_for(pid))
        except keychain.KeychainUnavailableError:
            pass
    path = get_secrets_config_path()
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def load_gemini_key_info() -> dict[str, Any]:
    """Resolve effective Gemini API key (backward-compatible wrapper)."""
    info = load_provider_key_info("gemini")
    return {
        "api_key": info["api_key"],
        "key_source": info["key_source"],
        "key_storage": info["key_storage"],
        "has_ui_key": info["has_ui_key"],
        "has_env_key": info["has_env_key"],
    }


def save_gemini_api_key(api_key: Optional[str] = None, *, clear: bool = False) -> dict[str, Any]:
    """Persist or clear gemini_api_key (backward-compatible wrapper)."""
    info = save_provider_api_key("gemini", api_key=api_key, clear=clear)
    return {
        "api_key": info["api_key"],
        "key_source": info["key_source"],
        "key_storage": info["key_storage"],
        "has_ui_key": info["has_ui_key"],
        "has_env_key": info["has_env_key"],
    }
