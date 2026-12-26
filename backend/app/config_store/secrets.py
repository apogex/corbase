"""Local-only secret credentials backed by OS Keychain / libsecret with secrets.json (0o600) fallback."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store import keychain
from app.config_store.device import get_local_config_dir
from app.config_store.registry import CONFIG_VERSION
from app.fs_atomic import atomic_write_json

logger = logging.getLogger(__name__)


def get_secrets_config_path() -> Path:
    """Return path to local-only secrets.json."""
    return get_local_config_dir() / "secrets.json"


def _read_secrets_file(path: Path) -> dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception as exc:
        logger.warning("Failed to parse secrets config from %s: %s", path, exc)
        return {}


def _write_keychain_marker() -> None:
    atomic_write_json(
        get_secrets_config_path(),
        {"version": CONFIG_VERSION, "storage": "keychain"},
        mode=0o600,
    )


def _write_file_secret(api_key: str) -> None:
    atomic_write_json(
        get_secrets_config_path(),
        {"version": CONFIG_VERSION, "storage": "file", "gemini_api_key": api_key},
        mode=0o600,
    )


def load_secrets() -> dict[str, Any]:
    """Load effective secrets, migrating plain-text secrets.json into OS Keychain when available."""
    raw = _read_secrets_file(get_secrets_config_path())
    raw_key = raw.get("gemini_api_key")
    file_key = raw_key.strip() if isinstance(raw_key, str) else ""

    try:
        kc_key = keychain.get_secret(
            keychain.KEYCHAIN_SERVICE,
            keychain.GEMINI_API_KEY_ACCOUNT,
        )
    except keychain.KeychainUnavailableError:
        return {
            "version": CONFIG_VERSION,
            "gemini_api_key": file_key,
            "storage": "file",
        }

    # Auto-migrate any plain-text key found in secrets.json into the OS keychain and scrub disk.
    if file_key:
        try:
            keychain.set_secret(
                keychain.KEYCHAIN_SERVICE,
                keychain.GEMINI_API_KEY_ACCOUNT,
                file_key,
            )
            verified = keychain.get_secret(
                keychain.KEYCHAIN_SERVICE,
                keychain.GEMINI_API_KEY_ACCOUNT,
            )
            if verified == file_key:
                _write_keychain_marker()
                logger.info("Migrated Gemini API key from secrets.json into OS keychain.")
                return {
                    "version": CONFIG_VERSION,
                    "gemini_api_key": file_key,
                    "storage": "keychain",
                }
        except keychain.KeychainUnavailableError as exc:
            logger.warning("Could not migrate Gemini API key to OS keychain: %s", exc)
        return {
            "version": CONFIG_VERSION,
            "gemini_api_key": file_key,
            "storage": "file",
        }

    return {
        "version": CONFIG_VERSION,
        "gemini_api_key": (kc_key or "").strip(),
        "storage": "keychain",
    }


def migrate_file_secrets_to_keychain() -> bool:
    """Attempt to migrate any plain-text secret on disk into OS Keychain and scrub disk."""
    raw = _read_secrets_file(get_secrets_config_path())
    raw_key = raw.get("gemini_api_key")
    if not isinstance(raw_key, str) or not raw_key.strip():
        return False
    loaded = load_secrets()
    return loaded.get("storage") == "keychain"


def clear_all_secrets() -> None:
    """Delete secrets from OS Keychain (if available) and remove local secrets.json."""
    try:
        keychain.delete_secret(
            keychain.KEYCHAIN_SERVICE,
            keychain.GEMINI_API_KEY_ACCOUNT,
        )
    except keychain.KeychainUnavailableError:
        pass
    path = get_secrets_config_path()
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def load_gemini_key_info() -> dict[str, Any]:
    """Resolve effective Gemini API key (UI keychain/file overrides .env GEMINI_API_KEY)."""
    cfg = get_settings()
    resolved = load_secrets()
    ui_key_clean = resolved["gemini_api_key"]
    ui_storage = resolved["storage"]
    env_key_clean = (cfg.gemini_api_key or "").strip()

    if ui_key_clean:
        api_key = ui_key_clean
        key_source = "ui"
        key_storage = ui_storage
    elif env_key_clean:
        api_key = env_key_clean
        key_source = "env"
        key_storage = "env"
    else:
        api_key = ""
        key_source = "none"
        key_storage = "none"

    return {
        "api_key": api_key,
        "key_source": key_source,
        "key_storage": key_storage,
        "has_ui_key": bool(ui_key_clean),
        "has_env_key": bool(env_key_clean),
    }


def save_gemini_api_key(api_key: Optional[str] = None, *, clear: bool = False) -> dict[str, Any]:
    """Persist or clear gemini_api_key in OS Keychain (fallback: secrets.json 0o600)."""
    if clear:
        try:
            keychain.delete_secret(
                keychain.KEYCHAIN_SERVICE,
                keychain.GEMINI_API_KEY_ACCOUNT,
            )
            _write_keychain_marker()
        except keychain.KeychainUnavailableError:
            _write_file_secret("")
        return load_gemini_key_info()

    if api_key is not None:
        cleaned = api_key.strip()
        if not cleaned:
            raise ValueError("API key cannot be empty.")
        try:
            keychain.set_secret(
                keychain.KEYCHAIN_SERVICE,
                keychain.GEMINI_API_KEY_ACCOUNT,
                cleaned,
            )
            verified = keychain.get_secret(
                keychain.KEYCHAIN_SERVICE,
                keychain.GEMINI_API_KEY_ACCOUNT,
            )
            if verified == cleaned:
                _write_keychain_marker()
                return load_gemini_key_info()
            logger.warning("OS keychain read-back mismatch; falling back to secrets.json (0o600).")
        except keychain.KeychainUnavailableError as exc:
            logger.warning("OS keychain unavailable (%s); falling back to secrets.json (0o600).", exc)
        _write_file_secret(cleaned)

    return load_gemini_key_info()
