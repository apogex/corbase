"""Tests for OS-native paths, XDG directories, CORBASE_DATA_DIR override, legacy migration, and timezone autodetect."""

from __future__ import annotations

import os
from pathlib import Path
from unittest.mock import patch

import app.ingest.sync_config as sync_cfg_mod
from app.config import Settings, detect_system_timezone, migrate_legacy_os_dirs, resolve_os_paths
from app.storage import (
    get_athlete_config_path,
    get_journal_entries_path,
    get_journal_tags_path,
    get_training_plan_path,
)


def test_resolve_os_paths_macos(tmp_path: Path):
    home = tmp_path / "mac_home"
    paths = resolve_os_paths(platform_name="darwin", home_dir=home, env={})

    app_support = home / "Library" / "Application Support" / "Corbase"
    assert paths.data_dir == app_support
    assert paths.config_dir == app_support / "config"
    assert paths.duckdb_path == app_support / "db" / "health.duckdb"
    assert paths.backups_dir == app_support / "backups"
    assert paths.inbox_dir == app_support / "inbox"
    assert paths.export_xml_path == app_support / "export.xml"
    assert paths.downloads_dir == home / "Downloads"
    assert paths.icloud_root_dir == home / "Library" / "Mobile Documents" / "com~apple~CloudDocs"
    assert (
        paths.corbase_icloud_dir
        == home / "Library" / "Mobile Documents" / "iCloud~com~apogex~corbase~companion" / "Documents"
    )
    assert paths.sync_root_label == "iCloud Drive"
    assert paths.custom_storage_dir == home
    assert paths.custom_storage_enabled == "true"


def test_resolve_os_paths_linux_xdg_defaults_and_custom_xdg(tmp_path: Path):
    home = tmp_path / "linux_home"

    # Default XDG paths when XDG_* env vars are unset
    default_paths = resolve_os_paths(platform_name="linux", home_dir=home, env={})
    assert default_paths.data_dir == home / ".local" / "share" / "corbase"
    assert default_paths.config_dir == home / ".config" / "corbase"
    assert default_paths.duckdb_path == home / ".local" / "share" / "corbase" / "db" / "health.duckdb"
    assert default_paths.backups_dir == home / ".local" / "share" / "corbase" / "backups"
    assert default_paths.inbox_dir == home / ".local" / "share" / "corbase" / "inbox"
    assert default_paths.downloads_dir == home / "Downloads"
    assert default_paths.icloud_root_dir == default_paths.data_dir / "icloud"
    assert default_paths.sync_root_label == "iCloud Drive"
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
    assert custom_paths.data_dir == xdg_data / "corbase"
    assert custom_paths.config_dir == xdg_cfg / "corbase"
    assert custom_paths.duckdb_path == xdg_data / "corbase" / "db" / "health.duckdb"


def test_resolve_os_paths_corbase_data_dir_override_and_legacy_fallback(tmp_path: Path):
    data_override = tmp_path / "custom_corbase_data"
    paths = resolve_os_paths(
        platform_name="darwin",
        home_dir=tmp_path / "home",
        env={"CORBASE_DATA_DIR": str(data_override)},
    )
    assert paths.data_dir == data_override
    assert paths.config_dir == data_override / "config"
    assert paths.duckdb_path == data_override / "db" / "health.duckdb"
    assert paths.backups_dir == data_override / "backups"
    assert paths.inbox_dir == data_override / "inbox"
    assert paths.export_xml_path == data_override / "export.xml"
    assert paths.downloads_dir == data_override / "downloads"
    assert paths.icloud_root_dir == data_override / "icloud"
    assert paths.corbase_icloud_dir == data_override / "corbase-sync"
    assert paths.custom_storage_enabled == ""

    legacy_override = tmp_path / "legacy_hm_data"
    legacy_paths = resolve_os_paths(
        platform_name="darwin",
        home_dir=tmp_path / "home",
        env={"HEALTH_MONITOR_DATA_DIR": str(legacy_override)},
    )
    assert legacy_paths.data_dir == legacy_override


def test_migrate_legacy_os_dirs_macos_and_linux(tmp_path: Path):
    mac_home = tmp_path / "mac_home"
    mac_app_support = mac_home / "Library" / "Application Support"
    mac_legacy = mac_app_support / "Health Monitor"
    mac_target = mac_app_support / "Corbase"
    (mac_legacy / "db").mkdir(parents=True)
    (mac_legacy / "db" / "health.duckdb").write_bytes(b"duck")
    mac_target.mkdir(parents=True)  # Empty target directory should be replaced safely

    migrated = migrate_legacy_os_dirs(platform_name="darwin", home_dir=mac_home, env={})
    assert migrated == [(mac_legacy, mac_target)]
    assert not mac_legacy.exists()
    assert (mac_target / "db" / "health.duckdb").read_bytes() == b"duck"

    # Non-empty target must never be overwritten
    (mac_legacy / "extra.txt").mkdir(parents=True)
    assert migrate_legacy_os_dirs(platform_name="darwin", home_dir=mac_home, env={}) == []
    assert mac_legacy.is_dir()

    # Linux migrates both XDG data and config dirs, and skips when override is set
    linux_home = tmp_path / "linux_home"
    old_data = linux_home / ".local" / "share" / "health-monitor"
    old_cfg = linux_home / ".config" / "health-monitor"
    old_data.mkdir(parents=True)
    old_cfg.mkdir(parents=True)
    (old_data / "marker").write_text("d", encoding="utf-8")
    (old_cfg / "marker").write_text("c", encoding="utf-8")

    assert (
        migrate_legacy_os_dirs(
            platform_name="linux",
            home_dir=linux_home,
            env={"CORBASE_DATA_DIR": str(tmp_path / "override")},
        )
        == []
    )
    assert old_data.is_dir()

    linux_migrated = migrate_legacy_os_dirs(platform_name="linux", home_dir=linux_home, env={})
    assert len(linux_migrated) == 2
    assert (linux_home / ".local" / "share" / "corbase" / "marker").read_text(encoding="utf-8") == "d"
    assert (linux_home / ".config" / "corbase" / "marker").read_text(encoding="utf-8") == "c"


def test_settings_respects_data_dir_and_blank_optional_paths(tmp_path: Path, monkeypatch):
    data_dir = tmp_path / "env_data"
    monkeypatch.setenv("CORBASE_DATA_DIR", str(data_dir))
    monkeypatch.setenv("CORBASE_STATIC_DIR", "   ")
    monkeypatch.setenv("CORBASE_CONFIG_DIR", "")
    monkeypatch.delenv("HEALTH_MONITOR_DATA_DIR", raising=False)
    monkeypatch.delenv("HEALTH_MONITOR_STATIC_DIR", raising=False)
    monkeypatch.delenv("HEALTH_MONITOR_CONFIG_DIR", raising=False)
    monkeypatch.delenv("USER_TZ", raising=False)

    s = Settings(_env_file=None)
    assert s.corbase_data_dir == data_dir
    assert s.corbase_static_dir is None
    assert s.corbase_config_dir is None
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
    monkeypatch.setenv("CORBASE_DATA_DIR", str(data_dir))
    monkeypatch.delenv("ATHLETE_CONFIG_PATH", raising=False)
    monkeypatch.delenv("INBOX_DIR", raising=False)
    monkeypatch.delenv("DOWNLOADS_DIR", raising=False)

    fresh_cfg = Settings(_env_file=None)

    # Create native Downloads and iCloud Sync Data inside the override root
    fresh_cfg.downloads_dir.mkdir(parents=True, exist_ok=True)
    sync_sub = fresh_cfg.icloud_root_dir / "Corbase" / "Sync Data"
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
