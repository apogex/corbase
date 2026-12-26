"""Persistent sync configuration backed by device.json['sync'] and read-only DuckDB sync state."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.device import load_device_sync_section, save_device_sync_section

_PREFIX_RE = re.compile(r"^[A-Za-z0-9._-]+$")
_DEFAULT_INBOX_DIR: Optional[Path] = None
_DEFAULT_DOWNLOADS_DIR: Optional[Path] = None
_DEFAULT_CORBASE_ICLOUD_DIR: Optional[Path] = None


def get_sync_root_label() -> str:
    """Return display label for the mounted sync root directory."""
    return (get_settings().sync_root_label or "Sync Folder").strip() or "Sync Folder"


def sanitize_subfolder(raw: str) -> str:
    """Validate and normalize a relative sync subfolder path."""
    s = raw.strip()
    label = get_sync_root_label()
    for prefix in (label, "Sync Folder", "iCloud Drive"):
        pattern = rf"^{re.escape(prefix)}\s*[/\\]+"
        if re.match(pattern, s, flags=re.IGNORECASE):
            s = re.sub(pattern, "", s, count=1, flags=re.IGNORECASE)
            break
    s = s.strip("/\\")
    parts = [p.strip() for p in re.split(r"[/\\]+", s) if p.strip()]
    if not parts:
        raise ValueError("Sync folder name cannot be empty.")
    for part in parts:
        if part in (".", "..") or part.startswith("."):
            raise ValueError(f"Invalid folder segment: {part!r}")
    return "/".join(parts)


def sanitize_prefix(raw: str) -> str:
    """Validate filename prefix for ~/Downloads matching (minimum 3 safe characters)."""
    s = raw.strip()
    if len(s) < 3:
        raise ValueError("Downloads file prefix must be at least 3 characters.")
    if not _PREFIX_RE.match(s):
        raise ValueError("Downloads file prefix may contain only letters, digits, '.', '_', and '-'.")
    return s


def sanitize_replace_window_days(raw: Any) -> int:
    """Validate replace window in days (0 = all history, or 7..3650 days)."""
    if isinstance(raw, bool) or not isinstance(raw, int):
        raise ValueError("replace_window_days must be an integer.")
    if raw != 0 and not (7 <= raw <= 3650):
        raise ValueError("replace_window_days must be 0 (all history) or between 7 and 3650.")
    return raw


def sanitize_custom_sync_path(raw: str) -> str:
    """Validate an explicit directory path for the Custom folder sync channel."""
    s = raw.strip()
    if not s:
        return ""
    candidate = Path(s).expanduser()
    if not candidate.is_absolute():
        raise ValueError("Custom sync folder path must be an absolute path.")
    for part in candidate.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", ".."):
            raise ValueError(f"Invalid folder segment: {part!r}")
    resolved = candidate.resolve()
    for part in resolved.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", ".."):
            raise ValueError(f"Invalid resolved folder segment: {part!r}")
    if resolved == resolved.parent:
        raise ValueError("Cannot use filesystem root as custom sync folder.")
    return str(resolved)


def is_icloud_available() -> bool:
    """Return True when iCloud Drive root or the Corbase Sync iOS container is mounted."""
    cfg = get_settings()
    return Path(cfg.icloud_root_dir).exists() or Path(cfg.corbase_icloud_dir).exists()


def query_corbase_ios_last_sync_at() -> Optional[str]:
    """Read-only lookup of the latest successful Corbase Sync iOS import from DuckDB ingest_log."""
    try:
        from app.db import open_ro_connection

        with open_ro_connection(dict_rows=True) as conn:
            row = conn.execute(
                """
                SELECT MAX(ingested_at) AS last_ts
                FROM ingest_log
                WHERE status = 'success'
                  AND (
                    source_kind = 'corbase_ios'
                    OR LOWER(filename) LIKE 'corbase-%.zip'
                    OR (source_kind = 'downloads' AND LOWER(filename) LIKE 'corbase-%')
                  )
                """
            ).fetchone()
    except Exception:
        return None
    if not row or row.get("last_ts") is None:
        return None
    val = row["last_ts"]
    return val.isoformat() if hasattr(val, "isoformat") else str(val)


def load_sync_settings() -> dict[str, Any]:
    """Load persisted sync settings from device.json['sync'] (no runtime timestamps stored)."""
    cfg = get_settings()
    raw = load_device_sync_section()
    settings: dict[str, Any] = {
        "icloud_subfolder": sanitize_subfolder(cfg.default_icloud_subfolder),
        "watch_icloud": bool(cfg.default_watch_icloud),
        "watch_custom_folder": bool(cfg.default_watch_custom_folder),
        "custom_sync_path": str(cfg.default_custom_sync_path or ""),
        "watch_downloads": bool(cfg.default_watch_downloads),
        "downloads_prefix": sanitize_prefix(cfg.default_downloads_prefix),
        "xml_replace_window": False,
        "xml_replace_window_days": 90,
    }
    try:
        if isinstance(raw.get("icloud_subfolder"), str) and raw["icloud_subfolder"].strip():
            settings["icloud_subfolder"] = sanitize_subfolder(raw["icloud_subfolder"])
        if isinstance(raw.get("watch_icloud"), bool):
            settings["watch_icloud"] = raw["watch_icloud"]
        if isinstance(raw.get("watch_custom_folder"), bool):
            settings["watch_custom_folder"] = raw["watch_custom_folder"]
        if isinstance(raw.get("custom_sync_path"), str):
            settings["custom_sync_path"] = sanitize_custom_sync_path(raw["custom_sync_path"])
        if isinstance(raw.get("watch_downloads"), bool):
            settings["watch_downloads"] = raw["watch_downloads"]
        if isinstance(raw.get("downloads_prefix"), str) and raw["downloads_prefix"].strip():
            loaded_prefix = sanitize_prefix(raw["downloads_prefix"])
            if loaded_prefix.lower() == "healthsave":
                settings["downloads_prefix"] = sanitize_prefix(cfg.default_downloads_prefix)
            else:
                settings["downloads_prefix"] = loaded_prefix
        if isinstance(raw.get("xml_replace_window"), bool):
            settings["xml_replace_window"] = raw["xml_replace_window"]
        if "xml_replace_window_days" in raw:
            settings["xml_replace_window_days"] = sanitize_replace_window_days(
                raw["xml_replace_window_days"]
            )
    except Exception:
        pass
    return settings


def list_icloud_folders() -> list[str]:
    cfg = get_settings()
    root = Path(cfg.icloud_root_dir)
    if not root.exists():
        return []
    try:
        return sorted(
            entry.name
            for entry in root.iterdir()
            if entry.is_dir() and not entry.name.startswith(".")
        )
    except OSError:
        return []


def get_active_inbox_dir() -> Path:
    cfg = get_settings()
    default_inbox = _DEFAULT_INBOX_DIR if _DEFAULT_INBOX_DIR is not None else cfg.default_path("inbox_dir")
    # Respect explicit inbox_dir overrides (e.g., pytest tmp_path patches)
    if Path(cfg.inbox_dir) != default_inbox:
        return Path(cfg.inbox_dir)
    root = Path(cfg.icloud_root_dir)
    if root.exists():
        candidate = root / load_sync_settings()["icloud_subfolder"]
        if candidate.exists():
            return candidate
        inbox = Path(cfg.inbox_dir)
        try:
            if inbox.exists() and os.path.samefile(root, inbox):
                return inbox
        except OSError:
            pass
        return candidate
    return Path(cfg.inbox_dir)


def get_active_downloads_dir() -> Optional[Path]:
    cfg = get_settings()
    default_inbox = _DEFAULT_INBOX_DIR if _DEFAULT_INBOX_DIR is not None else cfg.default_path("inbox_dir")
    default_downloads = (
        _DEFAULT_DOWNLOADS_DIR
        if _DEFAULT_DOWNLOADS_DIR is not None
        else cfg.default_path("downloads_dir")
    )
    # Isolate tests that only override inbox_dir unless downloads_dir is also overridden
    if Path(cfg.inbox_dir) != default_inbox and Path(cfg.downloads_dir) == default_downloads:
        return None
    if not load_sync_settings()["watch_downloads"]:
        return None
    dl = Path(cfg.downloads_dir)
    return dl if dl.exists() else None


def get_active_corbase_icloud_dir() -> Optional[Path]:
    """Return the Corbase Sync iOS iCloud Documents container when enabled, mounted, and not isolated."""
    cfg = get_settings()
    default_inbox = _DEFAULT_INBOX_DIR if _DEFAULT_INBOX_DIR is not None else cfg.default_path("inbox_dir")
    default_corbase_icloud = (
        _DEFAULT_CORBASE_ICLOUD_DIR
        if _DEFAULT_CORBASE_ICLOUD_DIR is not None
        else cfg.default_path("corbase_icloud_dir")
    )
    # Isolate tests that only override inbox_dir unless corbase_icloud_dir is also overridden
    if Path(cfg.inbox_dir) != default_inbox and Path(cfg.corbase_icloud_dir) == default_corbase_icloud:
        return None
    if not load_sync_settings()["watch_icloud"]:
        return None
    p = Path(cfg.corbase_icloud_dir)
    return p if p.exists() else None


def get_active_custom_sync_dir() -> Optional[Path]:
    """Return the user-selected custom sync directory when enabled and existing."""
    sync_settings = load_sync_settings()
    if not sync_settings["watch_custom_folder"]:
        return None
    raw_path = str(sync_settings.get("custom_sync_path") or "").strip()
    if not raw_path:
        return None
    p = Path(raw_path)
    return p if p.is_dir() else None


def save_sync_settings(
    icloud_subfolder: Optional[str] = None,
    watch_downloads: Optional[bool] = None,
    downloads_prefix: Optional[str] = None,
    xml_replace_window: Optional[bool] = None,
    xml_replace_window_days: Optional[int] = None,
    watch_icloud: Optional[bool] = None,
    watch_custom_folder: Optional[bool] = None,
    custom_sync_path: Optional[str] = None,
) -> dict[str, Any]:
    cfg = get_settings()
    current = load_sync_settings()

    subfolder = (
        sanitize_subfolder(icloud_subfolder)
        if icloud_subfolder is not None
        else str(current["icloud_subfolder"])
    )
    watch_ic = (
        bool(watch_icloud)
        if watch_icloud is not None
        else bool(current["watch_icloud"])
    )
    watch_cf = (
        bool(watch_custom_folder)
        if watch_custom_folder is not None
        else bool(current["watch_custom_folder"])
    )
    cf_path = (
        sanitize_custom_sync_path(custom_sync_path)
        if custom_sync_path is not None
        else str(current["custom_sync_path"])
    )
    watch_dl = (
        bool(watch_downloads)
        if watch_downloads is not None
        else bool(current["watch_downloads"])
    )
    prefix = (
        sanitize_prefix(downloads_prefix)
        if downloads_prefix is not None
        else str(current["downloads_prefix"])
    )
    replace_win = (
        bool(xml_replace_window)
        if xml_replace_window is not None
        else bool(current["xml_replace_window"])
    )
    replace_days = (
        sanitize_replace_window_days(xml_replace_window_days)
        if xml_replace_window_days is not None
        else int(current["xml_replace_window_days"])
    )

    if icloud_subfolder is not None:
        root = Path(cfg.icloud_root_dir)
        if root.exists():
            root_resolved = root.resolve()
            target = (root / subfolder).resolve()
            if not target.is_relative_to(root_resolved):
                raise ValueError("Folder must stay inside the sync root directory.")
            target.mkdir(parents=True, exist_ok=True)

    payload: dict[str, Any] = {
        "icloud_subfolder": subfolder,
        "watch_icloud": watch_ic,
        "watch_custom_folder": watch_cf,
        "custom_sync_path": cf_path,
        "watch_downloads": watch_dl,
        "downloads_prefix": prefix,
        "xml_replace_window": replace_win,
        "xml_replace_window_days": replace_days,
    }
    save_device_sync_section(payload)

    root_label = get_sync_root_label()
    return {
        "icloud_subfolder": subfolder,
        "sync_root_label": root_label,
        "inbox_display_path": f"{root_label}/{subfolder}",
        "inbox_mounted": get_active_inbox_dir().exists(),
        "available_folders": list_icloud_folders(),
        "watch_icloud": watch_ic,
        "icloud_available": is_icloud_available(),
        "corbase_icloud_mounted": Path(cfg.corbase_icloud_dir).exists(),
        "watch_custom_folder": watch_cf,
        "custom_sync_path": cf_path,
        "custom_sync_mounted": bool(cf_path) and Path(cf_path).is_dir(),
        "watch_downloads": watch_dl,
        "downloads_prefix": prefix,
        "downloads_mounted": Path(cfg.downloads_dir).exists(),
        "xml_replace_window": replace_win,
        "xml_replace_window_days": replace_days,
        "corbase_ios_last_sync_at": query_corbase_ios_last_sync_at(),
    }
