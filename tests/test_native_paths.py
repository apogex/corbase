"""Tests for OS-native paths, XDG directories, HEALTH_MONITOR_DATA_DIR override, and timezone autodetect."""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import patch

import app.ingest.sync_config as sync_cfg_mod
from app.config import Settings, detect_system_timezone, resolve_os_paths
from app.storage import (
    get_athlete_config_path,
    get_journal_entries_path,
    get_journal_tags_path,
    get_training_plan_path,
)


def test_resolve_os_paths_macos(tmp_path: Path):
    home = tmp_path / "mac_home"
    paths = resolve_os_paths(platform_name="darwin", home_dir=home, env={})

    app_support = home / "Library" / "Application Support" / "Health Monitor"
    assert paths.data_dir == app_support
    assert paths.config_dir == app_support / "config"
    assert paths.duckdb_path == app_support / "db" / "health.duckdb"
    assert paths.backups_dir == app_support / "backups"
    assert paths.inbox_dir == app_support / "inbox"
    assert paths.export_xml_path == app_support / "export.xml"
    assert paths.downloads_dir == home / "Downloads"
    assert paths.icloud_root_dir == home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
    assert paths.sync_root_label == "iCloud Drive"
    assert paths.custom_storage_dir == home
    assert paths.custom_storage_enabled == "true"


def test_resolve_os_paths_linux_xdg_defaults_and_custom_xdg(tmp_path: Path):
    home = tmp_path / "linux_home"

    # Default XDG paths when XDG_* env vars are unset
    default_paths = resolve_os_paths(platform_name="linux", home_dir=home, env={})
    assert default_paths.data_dir == home / ".local" / "share" / "health-monitor"
    assert default_paths.config_dir == home / ".config" / "health-monitor"
    assert default_paths.duckdb_path == home / ".local" / "share" / "health-monitor" / "db" / "health.duckdb"
    assert default_paths.backups_dir == home / ".local" / "share" / "health-monitor" / "backups"
    assert default_paths.inbox_dir == home / ".local" / "share" / "health-monitor" / "inbox"
    assert default_paths.downloads_dir == home / "Downloads"
    assert default_paths.icloud_root_dir == home / "Sync"
    assert default_paths.sync_root_label == "Syncthing"
    assert default_paths.custom_storage_dir == home
    assert default_paths.custom_storage_enabled == "true"

    # Custom XDG_DATA_HOME / XDG_CONFIG_HOME
    xdg_data = tmp_path / "xdg_data"
    xdg_cfg = tmp_path / "xdg_cfg"
    custom_paths = resolve_os_paths(
        platform_name="linux",
        home_dir=home,
        env={"XDG_DATA_HOME": str(xdg_data), "XDG_CONFIG_HOME": str(xdg_cfg)},
    )
    assert custom_paths.data_dir == xdg_data / "health-monitor"
    assert custom_paths.config_dir == xdg_cfg / "health-monitor"
    assert custom_paths.duckdb_path == xdg_data / "health-monitor" / "db" / "health.duckdb"


def test_resolve_os_paths_health_monitor_data_dir_override(tmp_path: Path):
    data_override = tmp_path / "custom_hm_data"
    paths = resolve_os_paths(
        platform_name="darwin",
        home_dir=tmp_path / "home",
        env={"HEALTH_MONITOR_DATA_DIR": str(data_override)},
    )
    assert paths.data_dir == data_override
    assert paths.config_dir == data_override / "config"
    assert paths.duckdb_path == data_override / "db" / "health.duckdb"
    assert paths.backups_dir == data_override / "backups"
    assert paths.inbox_dir == data_override / "inbox"
    assert paths.export_xml_path == data_override / "export.xml"
    assert paths.downloads_dir == data_override / "downloads"
    assert paths.icloud_root_dir == data_override / "icloud"
    assert paths.custom_storage_enabled == ""


def test_settings_respects_data_dir_and_blank_optional_paths(tmp_path: Path, monkeypatch):
    data_dir = tmp_path / "env_data"
    monkeypatch.setenv("HEALTH_MONITOR_DATA_DIR", str(data_dir))
    monkeypatch.setenv("HEALTH_MONITOR_STATIC_DIR", "   ")
    monkeypatch.setenv("HEALTH_MONITOR_CONFIG_DIR", "")
    monkeypatch.delenv("USER_TZ", raising=False)

    s = Settings(_env_file=None)
    assert s.health_monitor_data_dir == data_dir
    assert s.health_monitor_static_dir is None
    assert s.health_monitor_config_dir is None
    assert s.duckdb_path == data_dir / "db" / "health.duckdb"
    assert s.backups_dir == data_dir / "backups"
    assert s.athlete_config_path == data_dir / "config" / "athlete.yaml"
    assert s.default_path("athlete_config_path") == data_dir / "config" / "athlete.yaml"
    assert s.user_tz != ""


def test_detect_system_timezone_sources(tmp_path: Path, monkeypatch):
    # 1. Explicit TZ env var (including colon prefix)
    monkeypatch.setenv("TZ", ":America/New_York")
    assert detect_system_timezone() == "America/New_York"

    # 2. Invalid TZ falls through to /etc/localtime or /etc/timezone or UTC
    monkeypatch.setenv("TZ", "Not/A_Real_Zone")
    detected = detect_system_timezone()
    assert detected != "Not/A_Real_Zone"
    assert len(detected) > 0

    # 3. Settings treats blank / 'auto' / invalid USER_TZ cleanly
    monkeypatch.setenv("TZ", "Europe/Berlin")
    s_auto = Settings(_env_file=None, user_tz="auto")
    assert s_auto.user_tz == "Europe/Berlin"

    s_invalid = Settings(_env_file=None, user_tz="Invalid/Zone")
    assert s_invalid.user_tz == "Europe/Berlin"


def test_storage_and_sync_config_work_with_native_settings(tmp_path: Path, monkeypatch):
    data_dir = tmp_path / "hm_native"
    monkeypatch.setenv("HEALTH_MONITOR_DATA_DIR", str(data_dir))
    monkeypatch.delenv("ATHLETE_CONFIG_PATH", raising=False)
    monkeypatch.delenv("INBOX_DIR", raising=False)
    monkeypatch.delenv("DOWNLOADS_DIR", raising=False)

    fresh_cfg = Settings(_env_file=None)

    # Create native Downloads and iCloud Sync Data inside the override root
    fresh_cfg.downloads_dir.mkdir(parents=True, exist_ok=True)
    sync_sub = fresh_cfg.icloud_root_dir / "Health Monitor" / "Sync Data"
    sync_sub.mkdir(parents=True, exist_ok=True)

    with (
        patch("app.storage.get_settings", return_value=fresh_cfg),
        patch("app.ingest.sync_config.get_settings", return_value=fresh_cfg),
        patch.object(sync_cfg_mod, "_DEFAULT_INBOX_DIR", None),
        patch.object(sync_cfg_mod, "_DEFAULT_DOWNLOADS_DIR", None),
    ):
        # Storage paths resolve under fresh_cfg.storage_config_path.parent in local mode
        assert get_athlete_config_path() == data_dir / "config" / "athlete.yaml"
        assert get_journal_tags_path() == data_dir / "config" / "journal_tags.json"
        assert get_journal_entries_path() == data_dir / "config" / "journal.json"
        assert get_training_plan_path() == data_dir / "config" / "training_plan.json"

        # Explicit override on athlete_config_path is still honored
        custom_athlete = tmp_path / "override_athlete.yaml"
        fresh_cfg.athlete_config_path = custom_athlete
        assert get_athlete_config_path() == custom_athlete

        # Sync config resolves native sync subfolder and downloads dir
        assert sync_cfg_mod.get_active_inbox_dir() == sync_sub
        assert sync_cfg_mod.get_active_downloads_dir() == fresh_cfg.downloads_dir

        # Explicit inbox_dir override isolates downloads watcher unless downloads_dir is also overridden
        custom_inbox = tmp_path / "custom_inbox"
        custom_inbox.mkdir()
        fresh_cfg.inbox_dir = custom_inbox
        assert sync_cfg_mod.get_active_inbox_dir() == custom_inbox
        assert sync_cfg_mod.get_active_downloads_dir() is None
