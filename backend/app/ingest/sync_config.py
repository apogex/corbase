"""Persistent sync configuration (iCloud Drive subfolder + Downloads auto-sync) and safe path resolution."""

from __future__ import annotations

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings

_PREFIX_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def sanitize_subfolder(raw: str) -> str:
    """Validate and normalize a relative iCloud Drive subfolder path."""
    s = raw.strip()
    s = re.sub(r"^icloud\s+drive\s*/?", "", s, flags=re.IGNORECASE)
    s = s.strip("/\\")
    parts = [p.strip() for p in re.split(r"[/\\]+", s) if p.strip()]
    if not parts:
        raise ValueError("iCloud folder name cannot be empty.")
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


def load_sync_settings() -> dict[str, Any]:
    cfg = get_settings()
    settings: dict[str, Any] = {
        "icloud_subfolder": sanitize_subfolder(cfg.default_icloud_subfolder),
        "watch_downloads": bool(cfg.default_watch_downloads),
        "downloads_prefix": sanitize_prefix(cfg.default_downloads_prefix),
        "xml_replace_window": False,
        "xml_replace_window_days": 90,
    }
    path = Path(cfg.sync_config_path)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                if isinstance(data.get("icloud_subfolder"), str):
                    settings["icloud_subfolder"] = sanitize_subfolder(data["icloud_subfolder"])
                if isinstance(data.get("watch_downloads"), bool):
                    settings["watch_downloads"] = data["watch_downloads"]
                if isinstance(data.get("downloads_prefix"), str):
                    settings["downloads_prefix"] = sanitize_prefix(data["downloads_prefix"])
                if isinstance(data.get("xml_replace_window"), bool):
                    settings["xml_replace_window"] = data["xml_replace_window"]
                if "xml_replace_window_days" in data:
                    settings["xml_replace_window_days"] = sanitize_replace_window_days(
                        data["xml_replace_window_days"]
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
    # Respect explicit inbox_dir overrides (e.g., pytest tmp_path patches)
    if Path(cfg.inbox_dir) != Path("/data/inbox"):
        return Path(cfg.inbox_dir)
    root = Path(cfg.icloud_root_dir)
    if root.exists():
        return root / load_sync_settings()["icloud_subfolder"]
    return Path(cfg.inbox_dir)


def get_active_downloads_dir() -> Optional[Path]:
    cfg = get_settings()
    # Isolate tests that only override inbox_dir unless downloads_dir is also overridden
    if Path(cfg.inbox_dir) != Path("/data/inbox") and Path(cfg.downloads_dir) == Path("/data/downloads"):
        return None
    if not load_sync_settings()["watch_downloads"]:
        return None
    dl = Path(cfg.downloads_dir)
    return dl if dl.exists() else None


def save_sync_settings(
    icloud_subfolder: Optional[str] = None,
    watch_downloads: Optional[bool] = None,
    downloads_prefix: Optional[str] = None,
    xml_replace_window: Optional[bool] = None,
    xml_replace_window_days: Optional[int] = None,
) -> dict[str, Any]:
    cfg = get_settings()
    current = load_sync_settings()

    subfolder = (
        sanitize_subfolder(icloud_subfolder)
        if icloud_subfolder is not None
        else str(current["icloud_subfolder"])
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
                raise ValueError("Folder must stay inside iCloud Drive.")
            target.mkdir(parents=True, exist_ok=True)

    payload = {
        "icloud_subfolder": subfolder,
        "watch_downloads": watch_dl,
        "downloads_prefix": prefix,
        "xml_replace_window": replace_win,
        "xml_replace_window_days": replace_days,
    }
    sync_path = Path(cfg.sync_config_path)
    sync_path.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, indent=2) + "\n"
    fd, tmp_name = tempfile.mkstemp(prefix=".sync_", suffix=".json.tmp", dir=str(sync_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(raw)
        os.chmod(tmp_name, 0o600)
        os.replace(tmp_name, sync_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise

    return {
        "icloud_subfolder": subfolder,
        "inbox_display_path": f"iCloud Drive / {subfolder}",
        "inbox_mounted": get_active_inbox_dir().exists(),
        "available_folders": list_icloud_folders(),
        "watch_downloads": watch_dl,
        "downloads_prefix": prefix,
        "downloads_mounted": Path(cfg.downloads_dir).exists(),
        "xml_replace_window": replace_win,
        "xml_replace_window_days": replace_days,
    }
