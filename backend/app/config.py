"""Application configuration via environment variables and OS-native path defaults."""

from __future__ import annotations

import logging
import os
import sys
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping, Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import AliasChoices, Field, PrivateAttr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)


def _is_valid_timezone(tz_name: str) -> bool:
    if not tz_name:
        return False
    try:
        ZoneInfo(tz_name)
        return True
    except (ZoneInfoNotFoundError, KeyError, ValueError):
        return False


def detect_system_timezone() -> str:
    """Detect the local OS IANA timezone name (macOS/Linux), falling back to UTC."""
    env_tz = os.environ.get("TZ", "").strip()
    if env_tz.startswith(":"):
        env_tz = env_tz[1:].strip()
    if _is_valid_timezone(env_tz):
        return env_tz

    localtime_path = Path("/etc/localtime")
    try:
        if localtime_path.exists():
            resolved = os.path.realpath(localtime_path).replace("\\", "/")
            if "/zoneinfo/" in resolved:
                candidate = resolved.split("/zoneinfo/", 1)[1].strip("/")
                if _is_valid_timezone(candidate):
                    return candidate
    except OSError:
        pass

    timezone_file = Path("/etc/timezone")
    try:
        if timezone_file.is_file():
            candidate = timezone_file.read_text(encoding="utf-8").strip()
            if _is_valid_timezone(candidate):
                return candidate
    except OSError:
        pass

    try:
        tzinfo = datetime.now().astimezone().tzinfo
        key = getattr(tzinfo, "key", None)
        if isinstance(key, str) and _is_valid_timezone(key):
            return key
    except Exception:
        pass

    try:
        import tzlocal  # type: ignore[import-not-found]

        candidate = str(tzlocal.get_localzone_name() or "").strip()
        if _is_valid_timezone(candidate):
            return candidate
    except Exception:
        pass

    return "UTC"


@dataclass(frozen=True)
class ResolvedAppPaths:
    data_dir: Path
    config_dir: Path
    duckdb_path: Path
    backups_dir: Path
    inbox_dir: Path
    downloads_dir: Path
    icloud_root_dir: Path
    corbase_icloud_dir: Path
    sync_root_label: str
    export_xml_path: Path
    custom_storage_dir: Path
    custom_storage_enabled: str
    custom_storage_label: str


def resolve_os_paths(
    *,
    platform_name: Optional[str] = None,
    home_dir: Optional[Path] = None,
    env: Optional[Mapping[str, str]] = None,
    data_dir_override: Optional[Path] = None,
    config_dir_override: Optional[Path] = None,
    read_env_data_override: bool = True,
) -> ResolvedAppPaths:
    """Resolve OS-native data, config, and sync directories with optional override."""
    plat = platform_name or sys.platform
    env_map = env if env is not None else os.environ
    home = (home_dir or Path.home()).expanduser()

    raw_data_dir = (
        str(data_dir_override).strip()
        if data_dir_override is not None
        else (
            (
                str(env_map.get("CORBASE_DATA_DIR", "")).strip()
                or str(env_map.get("HEALTH_MONITOR_DATA_DIR", "")).strip()
            )
            if read_env_data_override
            else ""
        )
    )
    raw_config_dir = (
        str(config_dir_override).strip()
        if config_dir_override is not None
        else (
            (
                str(env_map.get("CORBASE_CONFIG_DIR", "")).strip()
                or str(env_map.get("HEALTH_MONITOR_CONFIG_DIR", "")).strip()
            )
            if read_env_data_override
            else ""
        )
    )

    if raw_data_dir:
        data_dir = Path(raw_data_dir).expanduser()
        config_dir = Path(raw_config_dir).expanduser() if raw_config_dir else (data_dir / "config")
        downloads_dir = data_dir / "downloads"
        icloud_root_dir = data_dir / "icloud"
        corbase_icloud_dir = data_dir / "corbase-sync"
        sync_root_label = "Sync Folder"
        custom_storage_dir = data_dir / "custom-storage"
        custom_storage_enabled = ""
        custom_storage_label = "Custom Folder"
    elif plat == "darwin":
        data_dir = home / "Library" / "Application Support" / "Corbase"
        config_dir = Path(raw_config_dir).expanduser() if raw_config_dir else (data_dir / "config")
        downloads_dir = home / "Downloads"
        icloud_root_dir = home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
        corbase_icloud_dir = (
            home / "Library" / "Mobile Documents" / "iCloud~com~apogex~corbase~companion" / "Documents"
        )
        sync_root_label = "iCloud Drive"
        custom_storage_dir = home
        custom_storage_enabled = "true"
        custom_storage_label = str(home)
    elif plat == "win32":
        local_appdata = str(env_map.get("LOCALAPPDATA", "")).strip()
        data_base = Path(local_appdata).expanduser() if local_appdata else (home / "AppData" / "Local")
        data_dir = data_base / "Corbase"
        config_dir = Path(raw_config_dir).expanduser() if raw_config_dir else (data_dir / "config")
        downloads_dir = home / "Downloads"
        icloud_root_dir = data_dir / "icloud"
        corbase_icloud_dir = data_dir / "corbase-sync"
        sync_root_label = "iCloud Drive"
        custom_storage_dir = home
        custom_storage_enabled = "true"
        custom_storage_label = str(home)
    else:
        xdg_data = str(env_map.get("XDG_DATA_HOME", "")).strip()
        xdg_config = str(env_map.get("XDG_CONFIG_HOME", "")).strip()
        data_base = Path(xdg_data).expanduser() if xdg_data else (home / ".local" / "share")
        config_base = Path(xdg_config).expanduser() if xdg_config else (home / ".config")
        data_dir = data_base / "corbase"
        config_dir = Path(raw_config_dir).expanduser() if raw_config_dir else (config_base / "corbase")
        downloads_dir = home / "Downloads"
        icloud_root_dir = data_dir / "icloud"
        corbase_icloud_dir = data_dir / "corbase-sync"
        sync_root_label = "iCloud Drive"
        custom_storage_dir = home
        custom_storage_enabled = "true"
        custom_storage_label = str(home)

    return ResolvedAppPaths(
        data_dir=data_dir,
        config_dir=config_dir,
        duckdb_path=data_dir / "db" / "health.duckdb",
        backups_dir=data_dir / "backups",
        inbox_dir=data_dir / "inbox",
        downloads_dir=downloads_dir,
        icloud_root_dir=icloud_root_dir,
        corbase_icloud_dir=corbase_icloud_dir,
        sync_root_label=sync_root_label,
        export_xml_path=data_dir / "export.xml",
        custom_storage_dir=custom_storage_dir,
        custom_storage_enabled=custom_storage_enabled,
        custom_storage_label=custom_storage_label,
    )


def migrate_legacy_os_dirs(
    *,
    platform_name: Optional[str] = None,
    home_dir: Optional[Path] = None,
    env: Optional[Mapping[str, str]] = None,
) -> list[tuple[Path, Path]]:
    """Migrate legacy Health Monitor OS folders to Corbase once when the target is missing/empty."""
    plat = platform_name or sys.platform
    env_map = env if env is not None else os.environ
    for var_name in (
        "CORBASE_DATA_DIR",
        "HEALTH_MONITOR_DATA_DIR",
        "CORBASE_CONFIG_DIR",
        "HEALTH_MONITOR_CONFIG_DIR",
    ):
        if str(env_map.get(var_name, "")).strip():
            return []

    home = (home_dir or Path.home()).expanduser()
    pairs: list[tuple[Path, Path]] = []
    if plat == "darwin":
        app_support = home / "Library" / "Application Support"
        pairs.append((app_support / "Health Monitor", app_support / "Corbase"))
    elif plat == "win32":
        local_appdata = str(env_map.get("LOCALAPPDATA", "")).strip()
        data_base = Path(local_appdata).expanduser() if local_appdata else (home / "AppData" / "Local")
        pairs.append((data_base / "Health Monitor", data_base / "Corbase"))
    else:
        xdg_data = str(env_map.get("XDG_DATA_HOME", "")).strip()
        xdg_config = str(env_map.get("XDG_CONFIG_HOME", "")).strip()
        data_base = Path(xdg_data).expanduser() if xdg_data else (home / ".local" / "share")
        config_base = Path(xdg_config).expanduser() if xdg_config else (home / ".config")
        pairs.append((data_base / "health-monitor", data_base / "corbase"))
        pairs.append((config_base / "health-monitor", config_base / "corbase"))

    migrated: list[tuple[Path, Path]] = []
    for legacy_dir, new_dir in pairs:
        if not legacy_dir.is_dir():
            continue
        try:
            if new_dir.exists():
                if not new_dir.is_dir() or any(new_dir.iterdir()):
                    continue
                new_dir.rmdir()
            new_dir.parent.mkdir(parents=True, exist_ok=True)
            legacy_dir.rename(new_dir)
            migrated.append((legacy_dir, new_dir))
            logger.info("Migrated legacy directory %s -> %s", legacy_dir, new_dir)
        except OSError as exc:
            logger.warning("Failed to migrate legacy directory %s -> %s: %s", legacy_dir, new_dir, exc)
    return migrated


def _default_migrations_dir() -> Path:
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / "db" / "duckdb_migrations"
        if bundled.exists():
            return bundled
    repo_candidate = Path(__file__).resolve().parents[2] / "db" / "duckdb_migrations"
    if repo_candidate.exists():
        return repo_candidate
    return Path("db/duckdb_migrations")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", populate_by_name=True)

    corbase_data_dir: Optional[Path] = Field(
        default=None,
        validation_alias=AliasChoices("corbase_data_dir", "CORBASE_DATA_DIR", "HEALTH_MONITOR_DATA_DIR"),
    )
    corbase_config_dir: Optional[Path] = Field(
        default=None,
        validation_alias=AliasChoices("corbase_config_dir", "CORBASE_CONFIG_DIR", "HEALTH_MONITOR_CONFIG_DIR"),
    )
    corbase_static_dir: Optional[Path] = Field(
        default=None,
        validation_alias=AliasChoices("corbase_static_dir", "CORBASE_STATIC_DIR", "HEALTH_MONITOR_STATIC_DIR"),
    )
    corbase_token: str = Field(
        default="",
        validation_alias=AliasChoices("corbase_token", "CORBASE_TOKEN", "HEALTH_MONITOR_TOKEN"),
    )

    duckdb_path: Path = Path("health.duckdb")
    backups_dir: Path = Path("backups")

    user_tz: str = ""
    athlete_config_path: Path = Path("athlete.yaml")
    inbox_dir: Path = Path("inbox")
    downloads_dir: Path = Path("downloads")
    icloud_root_dir: Path = Path("icloud")
    corbase_icloud_dir: Path = Path("corbase-sync")
    export_xml_path: Path = Path("export.xml")
    sync_config_path: Path = Path("sync.json")
    storage_config_path: Path = Path("storage.json")
    ai_config_path: Path = Path("ai.json")
    journal_tags_path: Path = Path("journal_tags.json")
    journal_entries_path: Path = Path("journal.json")
    training_plan_path: Path = Path("training_plan.json")
    default_icloud_subfolder: str = "Corbase/Sync Data"
    default_watch_icloud: bool = False
    default_watch_custom_folder: bool = False
    default_custom_sync_path: str = ""
    default_watch_downloads: bool = True
    default_downloads_prefix: str = "corbase-"
    sync_root_label: str = "Sync Folder"
    custom_storage_dir: Path = Path("custom-storage")
    custom_storage_enabled: str = ""
    custom_storage_label: str = "Custom Folder"
    migrations_dir: Path = Path("db/duckdb_migrations")

    analytics_debounce_seconds: int = 15

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"
    cors_origins: str = (
        "http://localhost:8080,http://127.0.0.1:8080,"
        "http://localhost:8000,http://127.0.0.1:8000,"
        "http://localhost:5173,"
        "tauri://localhost,http://tauri.localhost,https://tauri.localhost"
    )

    watcher_poll_seconds: int = 15

    _resolved_defaults: dict[str, Path] = PrivateAttr(default_factory=dict)

    @field_validator(
        "corbase_data_dir",
        "corbase_config_dir",
        "corbase_static_dir",
        mode="before",
    )
    @classmethod
    def _clean_optional_path(cls, value: Any) -> Any:
        if value is None:
            return None
        if isinstance(value, str):
            stripped = value.strip()
            if not stripped:
                return None
            return Path(stripped).expanduser()
        if isinstance(value, Path):
            return value.expanduser()
        return value

    @field_validator(
        "duckdb_path",
        "backups_dir",
        "athlete_config_path",
        "inbox_dir",
        "downloads_dir",
        "icloud_root_dir",
        "corbase_icloud_dir",
        "export_xml_path",
        "sync_config_path",
        "storage_config_path",
        "ai_config_path",
        "journal_tags_path",
        "journal_entries_path",
        "training_plan_path",
        "custom_storage_dir",
        "migrations_dir",
        mode="before",
    )
    @classmethod
    def _expand_path(cls, value: Any) -> Any:
        if isinstance(value, str):
            return Path(value.strip()).expanduser()
        if isinstance(value, Path):
            return value.expanduser()
        return value

    def model_post_init(self, __context: Any) -> None:
        resolved = resolve_os_paths(
            data_dir_override=self.corbase_data_dir,
            config_dir_override=self.corbase_config_dir,
            read_env_data_override=False,
        )
        mig_default = _default_migrations_dir()
        defaults_map: dict[str, Path] = {
            "duckdb_path": resolved.duckdb_path,
            "backups_dir": resolved.backups_dir,
            "athlete_config_path": resolved.config_dir / "athlete.yaml",
            "inbox_dir": resolved.inbox_dir,
            "downloads_dir": resolved.downloads_dir,
            "icloud_root_dir": resolved.icloud_root_dir,
            "corbase_icloud_dir": resolved.corbase_icloud_dir,
            "export_xml_path": resolved.export_xml_path,
            "sync_config_path": resolved.config_dir / "sync.json",
            "storage_config_path": resolved.config_dir / "storage.json",
            "ai_config_path": resolved.config_dir / "ai.json",
            "journal_tags_path": resolved.config_dir / "journal_tags.json",
            "journal_entries_path": resolved.config_dir / "journal.json",
            "training_plan_path": resolved.config_dir / "training_plan.json",
            "custom_storage_dir": resolved.custom_storage_dir,
            "migrations_dir": mig_default,
        }
        self._resolved_defaults = defaults_map

        for field_name, default_val in defaults_map.items():
            if field_name not in self.model_fields_set:
                setattr(self, field_name, default_val)

        if "sync_root_label" not in self.model_fields_set:
            self.sync_root_label = resolved.sync_root_label
        if "custom_storage_enabled" not in self.model_fields_set:
            self.custom_storage_enabled = resolved.custom_storage_enabled
        if "custom_storage_label" not in self.model_fields_set:
            self.custom_storage_label = resolved.custom_storage_label

        tz_raw = (self.user_tz or "").strip()
        if not tz_raw or tz_raw.lower() == "auto":
            self.user_tz = detect_system_timezone()
        elif not _is_valid_timezone(tz_raw):
            logger.warning("Invalid USER_TZ %r; falling back to system timezone", tz_raw)
            self.user_tz = detect_system_timezone()
        else:
            self.user_tz = tz_raw

    def default_path(self, field_name: str) -> Path:
        """Return the OS-resolved default path for a Settings path field."""
        if field_name in self._resolved_defaults:
            return self._resolved_defaults[field_name]
        return Path(getattr(self, field_name))


@lru_cache
def get_settings() -> Settings:
    return Settings()
