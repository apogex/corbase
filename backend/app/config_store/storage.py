"""Active config directory resolver, storage switching, and folder browser."""

from __future__ import annotations

import logging
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from app.config import get_settings
from app.config_store.device import (
    DEFAULT_SYNC_CONFIGS_SUBFOLDER,
    DEFAULT_SYNC_DATA_SUBFOLDER,
    DEFAULT_SYNC_ROOT_BASE,
    get_local_config_dir,
    load_device_config,
    save_device_storage_section,
)
from app.config_store.registry import (
    CONFIG_SPECS_BY_NAME,
    LOCAL_ONLY_CONFIG_FILES,
    MANAGED_CONFIG_FILES,
)
from app.fs_atomic import atomic_copy_file
from app.ingest.sync_config import (
    get_sync_root_label,
    list_icloud_folders,
    sanitize_subfolder,
    save_sync_settings,
)

logger = logging.getLogger(__name__)


class StorageConflictError(Exception):
    """Raised when switching to a target folder that already contains config files."""

    def __init__(self, message: str, preview: dict[str, Any]) -> None:
        super().__init__(message)
        self.preview = preview


def get_custom_storage_label() -> str:
    """Return display label for the folder-picker root (CUSTOM_STORAGE_DIR, $HOME by default)."""
    raw = (get_settings().custom_storage_label or "Custom Folder").strip()
    if len(raw) > 1:
        raw = raw.rstrip("/\\")
    return raw or "Custom Folder"


def _looks_like_home_root(directory: Path) -> bool:
    """Detect OS user home directories so configs aren't saved straight into ~ root."""
    try:
        if directory.resolve() == Path.home().resolve():
            return True
    except OSError:
        pass
    markers = ("Desktop", "Documents", "Downloads", "Library")
    hits = 0
    for name in markers:
        try:
            if (directory / name).is_dir():
                hits += 1
        except OSError:
            continue
    return hits >= 2


def is_custom_storage_mounted() -> bool:
    """Return True when the folder-picker root is enabled and exists."""
    cfg = get_settings()
    enabled = str(cfg.custom_storage_enabled or "").strip().lower() in ("1", "true", "yes", "on")
    return enabled and Path(cfg.custom_storage_dir).is_dir()


def _iter_visible_subdirs(directory: Path) -> list[Path]:
    """Return sorted non-hidden child directories, skipping unreadable entries or broken links."""
    dirs: list[Path] = []
    for entry in directory.iterdir():
        if entry.name.startswith("."):
            continue
        try:
            if entry.is_dir():
                dirs.append(entry)
        except OSError:
            continue
    return sorted(dirs, key=lambda e: e.name.lower())


def list_custom_storage_folders() -> list[str]:
    """List top-level non-hidden directories inside the mounted custom storage folder."""
    if not is_custom_storage_mounted():
        return []
    root = Path(get_settings().custom_storage_dir)
    try:
        return [entry.name for entry in _iter_visible_subdirs(root)]
    except OSError:
        return []


def _sanitize_custom_subfolder(raw: str) -> str:
    s = raw.strip()
    label = get_custom_storage_label()
    for prefix in (label, "Custom Folder"):
        pattern = rf"^{re.escape(prefix)}\s*[/\\]+"
        if re.match(pattern, s, flags=re.IGNORECASE):
            s = re.sub(pattern, "", s, count=1, flags=re.IGNORECASE)
            break
        if s.lower() == prefix.lower():
            return ""
    s = s.strip("/\\")
    if not s:
        return ""
    return sanitize_subfolder(s)


def _sanitize_custom_abs_path(raw: str) -> Path:
    """Validate an explicit OS directory path selected via native desktop dialog."""
    s = raw.strip()
    if not s:
        raise ValueError("Custom folder path cannot be empty.")
    candidate = Path(s).expanduser()
    if not candidate.is_absolute():
        raise ValueError("Custom folder path must be an absolute path.")
    for part in candidate.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", "..") or part.startswith("."):
            raise ValueError(f"Invalid folder segment: {part!r}")
    resolved = candidate.resolve()
    for part in resolved.parts:
        if part in ("/", "\\", ""):
            continue
        if part in (".", "..") or part.startswith("."):
            raise ValueError(f"Invalid resolved folder segment: {part!r}")
    if resolved == resolved.parent:
        raise ValueError("Cannot use filesystem root as config storage folder.")
    if _looks_like_home_root(resolved):
        raise ValueError("Please choose a subfolder instead of your home root directory.")
    return resolved


def resolve_custom_configs_dir(configs_subfolder: str) -> Path:
    """Resolve and validate a config directory inside the mounted custom storage directory."""
    clean = _sanitize_custom_subfolder(configs_subfolder)
    root = Path(get_settings().custom_storage_dir).resolve()
    target = (root / clean).resolve() if clean else root
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the custom storage directory.")
    return target


def resolve_sync_configs_dir(configs_subfolder: str) -> Path:
    """Resolve and validate a config directory strictly inside the mounted sync root."""
    clean = sanitize_subfolder(configs_subfolder)
    cfg = get_settings()
    root = Path(cfg.icloud_root_dir).resolve()
    target = (root / clean).resolve()
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    return target


def load_storage_settings() -> dict[str, Any]:
    """Load persisted storage mode and sync subfolder pointer from local device.json."""
    raw = load_device_config()["storage"]
    mode = raw.get("mode") if raw.get("mode") in ("local", "sync_root", "custom_root") else "local"
    subfolder = DEFAULT_SYNC_CONFIGS_SUBFOLDER
    custom_path: Optional[str] = None

    raw_custom_path = raw.get("custom_path")
    if mode == "custom_root" and isinstance(raw_custom_path, str) and raw_custom_path.strip():
        try:
            custom_path = str(_sanitize_custom_abs_path(raw_custom_path))
        except ValueError:
            custom_path = None

    raw_sub = raw.get("configs_subfolder")
    if isinstance(raw_sub, str):
        try:
            if mode == "custom_root":
                subfolder = _sanitize_custom_subfolder(raw_sub)
            elif raw_sub.strip():
                subfolder = sanitize_subfolder(raw_sub)
        except ValueError:
            subfolder = "" if mode == "custom_root" else DEFAULT_SYNC_CONFIGS_SUBFOLDER
    elif mode == "custom_root":
        subfolder = ""

    return {
        "mode": mode,
        "configs_subfolder": subfolder,
        "custom_path": custom_path,
    }


def get_active_config_dir() -> Path:
    """Return the currently active directory holding synced user configs."""
    settings = load_storage_settings()
    cfg = get_settings()
    if settings["mode"] == "custom_root":
        raw_custom_path = settings.get("custom_path")
        if raw_custom_path:
            target = Path(raw_custom_path)
            if target.is_dir():
                return target
        if is_custom_storage_mounted():
            try:
                return resolve_custom_configs_dir(settings["configs_subfolder"])
            except ValueError:
                pass
    if settings["mode"] == "sync_root" and Path(cfg.icloud_root_dir).exists():
        try:
            return resolve_sync_configs_dir(settings["configs_subfolder"])
        except ValueError:
            pass
    return get_local_config_dir()


def resolve_config_path(filename: str) -> Path:
    """Resolve any registered config file path from CONFIG_REGISTRY."""
    spec = CONFIG_SPECS_BY_NAME.get(filename)
    if spec is None:
        raise KeyError(f"Unknown config file in CONFIG_REGISTRY: {filename!r}")
    if spec.scope == "synced":
        return get_active_config_dir() / spec.filename
    return get_local_config_dir() / spec.filename


def get_athlete_config_path() -> Path:
    """Resolve active athlete.json path."""
    return resolve_config_path("athlete.json")


def get_preferences_config_path() -> Path:
    """Resolve active preferences.json path."""
    return resolve_config_path("preferences.json")


def get_journal_tags_path() -> Path:
    """Resolve active journal_tags.json path."""
    return resolve_config_path("journal_tags.json")


def get_journal_entries_path() -> Path:
    """Resolve active journal.json path."""
    return resolve_config_path("journal.json")


def get_training_plan_path() -> Path:
    """Resolve active training_plan.json path."""
    return resolve_config_path("training_plan.json")


def get_display_config_path(filename: Optional[str] = None) -> str:
    """Return human-readable active config directory (or file) path for UI display."""
    settings = load_storage_settings()
    cfg = get_settings()
    if settings["mode"] == "custom_root":
        raw_custom_path = settings.get("custom_path")
        if raw_custom_path and Path(raw_custom_path).is_dir():
            base = str(raw_custom_path)
            return f"{base}/{filename}" if filename else base
        if is_custom_storage_mounted():
            label = get_custom_storage_label()
            sub = settings["configs_subfolder"]
            base = f"{label}/{sub}" if sub else label
            return f"{base}/{filename}" if filename else base
    if settings["mode"] == "sync_root" and Path(cfg.icloud_root_dir).exists():
        base = f"{get_sync_root_label()}/{settings['configs_subfolder']}"
        return f"{base}/{filename}" if filename else base
    return f"config/{filename}" if filename else "config"


def _list_dir_managed_files(directory: Path) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for name in MANAGED_CONFIG_FILES:
        file_path = directory / name
        if file_path.is_file():
            try:
                st = file_path.stat()
                mod_iso = datetime.fromtimestamp(st.st_mtime, tz=timezone.utc).isoformat()
                items.append(
                    {
                        "name": name,
                        "exists": True,
                        "size_bytes": int(st.st_size),
                        "modified_at": mod_iso,
                    }
                )
            except OSError:
                items.append({"name": name, "exists": True, "size_bytes": None, "modified_at": None})
        else:
            items.append({"name": name, "exists": False, "size_bytes": None, "modified_at": None})
    return items


_ICLOUD_DOWNLOAD_COOLDOWN_SEC = 60.0
_ICLOUD_DOWNLOAD_TRIGGERED_AT: dict[str, float] = {}


def _find_icloud_stubs(directory: Path) -> list[str]:
    if not directory.exists():
        return []
    stubs: list[str] = []
    for name in MANAGED_CONFIG_FILES:
        stub_path = directory / f".{name}.icloud"
        if stub_path.exists():
            stubs.append(name)
    return stubs


def trigger_icloud_download(directory: Path, filenames: Optional[list[str]] = None) -> list[str]:
    """Trigger a one-shot non-blocking macOS `brctl download` for evicted `.icloud` config stubs."""
    if sys.platform != "darwin" or not directory.is_dir():
        return []
    icloud_root = Path(get_settings().icloud_root_dir)
    if icloud_root.exists():
        try:
            if not directory.resolve().is_relative_to(icloud_root.resolve()):
                return []
        except OSError:
            return []
    brctl_bin = shutil.which("brctl") or ("/usr/bin/brctl" if Path("/usr/bin/brctl").is_file() else None)
    if not brctl_bin:
        return []

    targets = (
        _find_icloud_stubs(directory)
        if filenames is None
        else [f for f in filenames if f in MANAGED_CONFIG_FILES]
    )
    if not targets:
        return []

    now = time.monotonic()
    triggered: list[str] = []
    for name in targets:
        stub_path = directory / f".{name}.icloud"
        if not stub_path.is_file() or stub_path.is_symlink():
            continue
        key = str(stub_path)
        last_ts = _ICLOUD_DOWNLOAD_TRIGGERED_AT.get(key)
        if last_ts is not None and (now - last_ts) < _ICLOUD_DOWNLOAD_COOLDOWN_SEC:
            continue
        _ICLOUD_DOWNLOAD_TRIGGERED_AT[key] = now
        try:
            subprocess.Popen(
                [brctl_bin, "download", str(stub_path)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            triggered.append(name)
            logger.info("Triggered one-shot iCloud download for evicted config stub: %s", stub_path.name)
        except OSError as exc:
            logger.warning("Failed to trigger brctl download for %s: %s", stub_path, exc)
    return triggered


def get_storage_status() -> dict[str, Any]:
    """Return current storage mode, mounted status, managed files, and iCloud stub alerts."""
    cfg = get_settings()
    settings = load_storage_settings()
    active_dir = get_active_config_dir()
    sync_root_mounted = Path(cfg.icloud_root_dir).exists()
    stubs = _find_icloud_stubs(active_dir)
    if stubs:
        trigger_icloud_download(active_dir, stubs)

    return {
        "mode": settings["mode"],
        "configs_subfolder": settings["configs_subfolder"],
        "custom_path": settings.get("custom_path"),
        "default_configs_subfolder": DEFAULT_SYNC_CONFIGS_SUBFOLDER,
        "default_sync_data_subfolder": DEFAULT_SYNC_DATA_SUBFOLDER,
        "active_display_path": get_display_config_path(),
        "sync_root_label": get_sync_root_label(),
        "sync_root_mounted": sync_root_mounted,
        "available_folders": list_icloud_folders(),
        "custom_storage_mounted": is_custom_storage_mounted(),
        "custom_storage_label": get_custom_storage_label(),
        "custom_available_folders": list_custom_storage_folders(),
        "managed_files": _list_dir_managed_files(active_dir),
        "local_only_files": list(LOCAL_ONLY_CONFIG_FILES),
        "icloud_stubs": stubs,
    }


def _resolve_target_dir(
    mode: str,
    configs_subfolder: Optional[str],
    custom_path: Optional[str] = None,
) -> tuple[Path, str, str, Optional[str]]:
    if mode not in ("local", "sync_root", "custom_root"):
        raise ValueError("Storage mode must be 'local', 'sync_root', or 'custom_root'.")
    current_settings = load_storage_settings()
    cfg = get_settings()

    if mode == "custom_root":
        if custom_path is not None and custom_path.strip():
            target_dir = _sanitize_custom_abs_path(custom_path)
            resolved_str = str(target_dir)
            return target_dir, "", resolved_str, resolved_str
        if not is_custom_storage_mounted():
            raise ValueError("Custom storage folder is not mounted.")
        if configs_subfolder is not None:
            clean_subfolder = _sanitize_custom_subfolder(configs_subfolder)
        elif current_settings["mode"] == "custom_root":
            clean_subfolder = str(current_settings["configs_subfolder"])
        else:
            clean_subfolder = ""
        target_dir = resolve_custom_configs_dir(clean_subfolder)
        label = get_custom_storage_label()
        display_path = f"{label}/{clean_subfolder}" if clean_subfolder else label
        return target_dir, clean_subfolder, display_path, None

    if mode == "sync_root":
        if not Path(cfg.icloud_root_dir).exists():
            raise ValueError("Sync root folder is not mounted.")
        fallback_sub = (
            str(current_settings["configs_subfolder"])
            if current_settings["configs_subfolder"]
            else DEFAULT_SYNC_CONFIGS_SUBFOLDER
        )
        raw_sub = configs_subfolder if configs_subfolder is not None else fallback_sub
        clean_subfolder = sanitize_subfolder(raw_sub)
        target_dir = resolve_sync_configs_dir(clean_subfolder)
        display_path = f"{get_sync_root_label()}/{clean_subfolder}"
        return target_dir, clean_subfolder, display_path, None

    clean_subfolder = (
        sanitize_subfolder(configs_subfolder)
        if configs_subfolder is not None and configs_subfolder.strip()
        else (
            str(current_settings["configs_subfolder"])
            if current_settings["configs_subfolder"]
            else DEFAULT_SYNC_CONFIGS_SUBFOLDER
        )
    )
    return get_local_config_dir(), clean_subfolder, "config", None


def inspect_storage_target(
    mode: str,
    configs_subfolder: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> dict[str, Any]:
    """Inspect a candidate storage target and report whether existing config files conflict."""
    target_dir, clean_subfolder, display_path, resolved_custom_path = _resolve_target_dir(
        mode,
        configs_subfolder,
        custom_path=custom_path,
    )
    current_dir = get_active_config_dir()
    try:
        same_as_current = target_dir.resolve() == current_dir.resolve()
    except OSError:
        same_as_current = target_dir == current_dir

    target_exists = target_dir.exists()
    target_files = [item for item in _list_dir_managed_files(target_dir) if item["exists"]] if target_exists else []
    current_files = [item for item in _list_dir_managed_files(current_dir) if item["exists"]]
    stubs = _find_icloud_stubs(target_dir) if target_exists else []
    has_conflict = (not same_as_current) and (len(target_files) > 0 or len(stubs) > 0)

    return {
        "mode": mode,
        "configs_subfolder": clean_subfolder,
        "custom_path": resolved_custom_path,
        "target_display_path": display_path,
        "target_exists": target_exists,
        "same_as_current": same_as_current,
        "target_files": target_files,
        "current_files": current_files,
        "icloud_stubs": stubs,
        "has_conflict": has_conflict,
    }


def apply_storage_settings(
    mode: str,
    configs_subfolder: Optional[str] = None,
    strategy: str = "auto",
    set_sync_data_subfolder: Optional[str] = None,
    custom_path: Optional[str] = None,
) -> dict[str, Any]:
    """Move config storage location cleanly, removing old duplicates only after durable commit."""
    if strategy not in ("auto", "copy_to_target", "use_existing", "overwrite_target"):
        raise ValueError("Invalid migration strategy.")

    preview = inspect_storage_target(mode, configs_subfolder, custom_path=custom_path)
    if strategy == "auto" and preview["has_conflict"]:
        raise StorageConflictError(
            "Target folder already contains existing configuration files.",
            preview,
        )

    target_dir, clean_subfolder, _, resolved_custom_path = _resolve_target_dir(
        mode,
        configs_subfolder,
        custom_path=custom_path,
    )
    current_dir = get_active_config_dir()
    target_dir.mkdir(parents=True, exist_ok=True)

    copied_files: list[str] = []
    removed_source_files: list[str] = []
    should_move = False

    if preview["same_as_current"]:
        applied_strategy = "unchanged"
    elif strategy == "use_existing":
        applied_strategy = "use_existing"
    else:
        should_move = True
        applied_strategy = "overwrite_target" if strategy == "overwrite_target" else "copy_to_target"
        for name in MANAGED_CONFIG_FILES:
            src = current_dir / name
            if src.is_file():
                atomic_copy_file(src, target_dir / name, mode=0o600)
                copied_files.append(name)

    save_device_storage_section(mode, clean_subfolder, custom_path=resolved_custom_path)

    if should_move and copied_files:
        for name in copied_files:
            try:
                (current_dir / name).unlink(missing_ok=True)
                removed_source_files.append(name)
            except OSError:
                pass

    sync_res: Optional[dict[str, Any]] = None
    if set_sync_data_subfolder is not None and set_sync_data_subfolder.strip():
        sync_res = save_sync_settings(icloud_subfolder=set_sync_data_subfolder.strip())

    return {
        **get_storage_status(),
        "copied_files": copied_files,
        "removed_source_files": removed_source_files,
        "strategy_applied": applied_strategy,
        "sync_settings": sync_res,
    }


def _resolve_browse_root_and_dir(root_kind: str, subpath: str = "") -> tuple[Path, str, str, Path]:
    if root_kind not in ("sync_root", "custom_root"):
        raise ValueError("Browse root must be 'sync_root' or 'custom_root'.")
    cfg = get_settings()
    if root_kind == "custom_root":
        if not is_custom_storage_mounted():
            raise ValueError("Custom storage folder is not mounted.")
        root = Path(cfg.custom_storage_dir).resolve()
        label = get_custom_storage_label()
        clean_sub = _sanitize_custom_subfolder(subpath) if subpath.strip() else ""
    else:
        raw_root = Path(cfg.icloud_root_dir)
        if not raw_root.is_dir():
            raise ValueError("Sync root folder is not mounted.")
        root = raw_root.resolve()
        label = get_sync_root_label()
        clean_sub = sanitize_subfolder(subpath) if subpath.strip() else ""

    target = (root / clean_sub).resolve() if clean_sub else root
    if not target.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    if not target.is_dir():
        raise ValueError("Directory not found.")
    return root, label, clean_sub, target


def browse_storage_directory(root_kind: str, subpath: str = "") -> dict[str, Any]:
    """List non-hidden subfolders inside a mounted sync root or custom storage root."""
    _root, label, clean_sub, target = _resolve_browse_root_and_dir(root_kind, subpath)

    try:
        entries = _iter_visible_subdirs(target)
    except OSError as exc:
        raise ValueError(f"Unable to list directory: {exc}") from exc

    folders: list[dict[str, Any]] = []
    for entry in entries:
        child_sub = f"{clean_sub}/{entry.name}" if clean_sub else entry.name
        try:
            has_configs = any((entry / f).is_file() for f in MANAGED_CONFIG_FILES)
        except OSError:
            has_configs = False
        folders.append(
            {
                "name": entry.name,
                "subpath": child_sub,
                "has_configs": has_configs,
            }
        )

    parts = [p for p in clean_sub.split("/") if p]
    parent_subpath = "/".join(parts[:-1]) if len(parts) > 1 else ""
    current_config_files = [f for f in MANAGED_CONFIG_FILES if (target / f).is_file()]
    display_path = f"{label}/{clean_sub}" if clean_sub else label

    can_select_current = (
        not _looks_like_home_root(target)
        if (root_kind == "custom_root" and not clean_sub)
        else bool(clean_sub)
    )

    return {
        "root_kind": root_kind,
        "root_label": label,
        "subpath": clean_sub,
        "display_path": display_path,
        "parent_subpath": parent_subpath,
        "can_go_up": bool(clean_sub),
        "can_select_current": can_select_current,
        "folders": folders,
        "current_config_files": current_config_files,
    }


def create_storage_directory(root_kind: str, parent_subpath: str, folder_name: str) -> dict[str, Any]:
    """Create a new subfolder under a mounted sync root and return the refreshed listing."""
    name = folder_name.strip()
    if not name or len(name) > 100:
        raise ValueError("Folder name must be 1-100 characters.")
    if "/" in name or "\\" in name or name in (".", "..") or name.startswith("."):
        raise ValueError(f"Invalid folder name: {name!r}")

    root, _label, clean_parent, parent_dir = _resolve_browse_root_and_dir(root_kind, parent_subpath)
    new_dir = (parent_dir / name).resolve()
    if not new_dir.is_relative_to(root):
        raise ValueError("Folder must stay inside the sync root directory.")
    new_dir.mkdir(parents=True, exist_ok=True)

    new_sub = f"{clean_parent}/{name}" if clean_parent else name
    return browse_storage_directory(root_kind, new_sub)
