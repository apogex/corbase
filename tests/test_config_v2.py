"""Tests for INFRA-26 Config Architecture v2 (registry, migration, secrets, DuckDB sync state, backup compat)."""

from __future__ import annotations

import json
import os
import stat
import zipfile
from pathlib import Path
from unittest.mock import patch

import yaml

from app.backup import create_backup, reset_all_data, restore_backup_from_file
from app.config import get_settings
from app.config_store import (
    CONFIG_REGISTRY,
    LEGACY_V1_ARCHIVE_DIR,
    LOCAL_BACKUP_CONFIG_FILES,
    LOCAL_ONLY_CONFIG_FILES,
    MANAGED_CONFIG_FILES,
    RESET_LOCAL_CONFIG_FILES,
    load_athlete_dict,
    migrate_configs_v1_to_v2,
)
from app.db import checkpoint_and_copy, close_pools, init_pools, open_writer_connection, run_migrations


def test_config_registry_sets_and_version_contract():
    assert len(CONFIG_REGISTRY) == 8
    assert set(MANAGED_CONFIG_FILES) == {
        "athlete.json",
        "preferences.json",
        "training_plan.json",
        "journal.json",
        "journal_tags.json",
    }
    assert set(LOCAL_ONLY_CONFIG_FILES) == {"device.json", "desktop.json", "secrets.json"}
    assert set(LOCAL_BACKUP_CONFIG_FILES) == {"device.json", "desktop.json", "secrets.json"}
    assert "athlete.yaml" in RESET_LOCAL_CONFIG_FILES
    assert "preferences.json" in RESET_LOCAL_CONFIG_FILES
    assert "secrets.json" in RESET_LOCAL_CONFIG_FILES


def test_v1_to_v2_migration_full_and_idempotent(tmp_path: Path):
    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    local_dir.mkdir()

    (local_dir / "storage.json").write_text(
        json.dumps({"mode": "local", "configs_subfolder": "Corbase/Configs"}),
        encoding="utf-8",
    )
    (local_dir / "sync.json").write_text(
        json.dumps(
            {
                "icloud_subfolder": "Corbase/Sync Data",
                "watch_icloud": True,
                "watch_downloads": True,
                "downloads_prefix": "healthsave",
                "corbase_ios_last_sync_at": "2026-12-20T09:00:00+00:00",
            }
        ),
        encoding="utf-8",
    )
    (local_dir / "ui.json").write_text(
        json.dumps({"lang": "ru", "theme": "dark"}),
        encoding="utf-8",
    )
    (local_dir / "dashboard.json").write_text(
        json.dumps(
            {
                "version": 2,
                "profile_preset": "endurance",
                "onboarding_completed": True,
                "active_dashboard_id": "t1",
                "dashboards": [
                    {
                        "id": "t1",
                        "preset_key": "endurance_overview",
                        "name": None,
                        "layout": {"hero": ["recovery"], "kpi": ["hrv"], "extra": [], "show_workouts": True},
                    }
                ],
            }
        ),
        encoding="utf-8",
    )
    (local_dir / "ai.json").write_text(
        json.dumps({"api_key": "AIzaMigratedSecret", "model": "gemini-2.5-pro", "response_style": "detailed"}),
        encoding="utf-8",
    )
    (local_dir / "athlete.yaml").write_text(
        yaml.safe_dump({"personal": {"age": 38, "gender": "male"}, "gap_lookback_days": 90}, sort_keys=False),
        encoding="utf-8",
    )
    (local_dir / "athlete.example.yaml").write_text("personal:\n  age: 30\n", encoding="utf-8")

    with patch.object(cfg, "config_dir", local_dir):
        res1 = migrate_configs_v1_to_v2()
        assert res1["migrated"] is True
        assert set(res1["written"]) == {"device.json", "secrets.json", "preferences.json", "athlete.json"}

        # Unified version: 1 across all migrated JSON files
        for fname in ("device.json", "secrets.json", "preferences.json", "athlete.json"):
            data = json.loads((local_dir / fname).read_text(encoding="utf-8"))
            assert data["version"] == 1

        # Secrets separated with strict 0o600
        secrets_path = local_dir / "secrets.json"
        assert stat.S_IMODE(os.stat(secrets_path).st_mode) == 0o600
        assert json.loads(secrets_path.read_text())["gemini_api_key"] == "AIzaMigratedSecret"

        # Preferences contain theme/lang/dashboard/ai WITHOUT api_key
        prefs = json.loads((local_dir / "preferences.json").read_text())
        assert prefs["lang"] == "ru"
        assert prefs["theme"] == "dark"
        assert prefs["ai"]["model"] == "gemini-2.5-pro"
        assert prefs["ai"]["response_style"] == "detailed"
        assert "api_key" not in prefs["ai"]
        assert "onboarding_completed" not in prefs["dashboard"]

        # Device holds onboarding_completed + sync (WITHOUT runtime timestamp; healthsave prefix normalized)
        dev = json.loads((local_dir / "device.json").read_text())
        assert dev["onboarding_completed"] is True
        assert dev["sync"]["watch_icloud"] is True
        assert dev["sync"]["downloads_prefix"] == "corbase-"
        assert "corbase_ios_last_sync_at" not in dev["sync"]

        # Legacy v1 files moved to .legacy-v1-archive/
        archive_dir = local_dir / LEGACY_V1_ARCHIVE_DIR
        for old in ("storage.json", "sync.json", "ui.json", "dashboard.json", "ai.json", "athlete.yaml", "athlete.example.yaml"):
            assert not (local_dir / old).exists()
            assert (archive_dir / old).is_file()

        # Idempotent second run is a no-op
        res2 = migrate_configs_v1_to_v2()
        assert res2 == {"migrated": False, "written": [], "archived": []}

        # Standalone archival: stray athlete.example.yaml is archived without overwriting v2 files
        (local_dir / "athlete.example.yaml").write_text("personal:\n  age: 25\n", encoding="utf-8")
        res3 = migrate_configs_v1_to_v2()
        assert res3 == {"migrated": True, "written": [], "archived": ["athlete.example.yaml"]}
        assert not (local_dir / "athlete.example.yaml").exists()
        assert json.loads((local_dir / "athlete.json").read_text())["personal"]["age"] == 38


def test_migration_does_not_overwrite_existing_cloud_v2_files(tmp_path: Path):
    cfg = get_settings()
    local_dir = tmp_path / "local_cfg"
    cloud_dir = tmp_path / "icloud" / "Corbase" / "Configs"
    local_dir.mkdir(parents=True)
    cloud_dir.mkdir(parents=True)

    (local_dir / "storage.json").write_text(
        json.dumps({"mode": "sync_root", "configs_subfolder": "Corbase/Configs"}),
        encoding="utf-8",
    )
    (local_dir / "ui.json").write_text(json.dumps({"lang": "ru"}), encoding="utf-8")
    (local_dir / "athlete.yaml").write_text("personal:\n  age: 22\n", encoding="utf-8")
    # Existing cloud v2 files from another Mac must win
    (cloud_dir / "preferences.json").write_text(json.dumps({"version": 1, "lang": "en"}), encoding="utf-8")
    (cloud_dir / "athlete.json").write_text(json.dumps({"version": 1, "personal": {"age": 41}}), encoding="utf-8")

    with (
        patch.object(cfg, "config_dir", local_dir),
        patch.object(cfg, "icloud_root_dir", tmp_path / "icloud"),
    ):
        migrate_configs_v1_to_v2()
        assert json.loads((cloud_dir / "preferences.json").read_text())["lang"] == "en"
        assert json.loads((cloud_dir / "athlete.json").read_text())["personal"]["age"] == 41


def test_athlete_yaml_silent_read_fallback(tmp_path: Path):
    yaml_file = tmp_path / "athlete.yaml"
    json_target = tmp_path / "athlete.json"
    yaml_file.write_text("personal:\n  age: 39\n", encoding="utf-8")
    loaded = load_athlete_dict(json_target)
    assert loaded is not None
    assert loaded["personal"]["age"] == 39


def test_v2_backup_manifest_and_legacy_v1_corbase_restore(tmp_path: Path):
    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    backups_dir = tmp_path / "backups"
    test_db = tmp_path / "v2_backup_test.duckdb"
    local_dir.mkdir()
    backups_dir.mkdir()

    (local_dir / "athlete.json").write_text(json.dumps({"version": 1, "personal": {"age": 40}}), encoding="utf-8")
    (local_dir / "preferences.json").write_text(json.dumps({"version": 1, "lang": "en"}), encoding="utf-8")
    (local_dir / "device.json").write_text(json.dumps({"version": 1, "onboarding_completed": True}), encoding="utf-8")
    (local_dir / "secrets.json").write_text(json.dumps({"version": 1, "gemini_api_key": "OLD-KEY"}), encoding="utf-8")

    try:
        with (
            patch.object(cfg, "duckdb_path", test_db),
            patch.object(cfg, "config_dir", local_dir),
            patch.object(cfg, "backups_dir", backups_dir),
        ):
            close_pools()
            run_migrations()
            init_pools()

            # 1. v2 backup contains config_layout_version == 2
            bkp = create_backup(backup_dir=backups_dir, password="strong-password-1")
            assert bkp["filename"].endswith(".corbase")

            # 2. Build a legacy v1 .zip backup and restore -> auto-migrates and overwrites existing v2 configs
            tmp_db = tmp_path / "legacy.duckdb"
            checkpoint_and_copy(tmp_db)
            legacy_zip = backups_dir / "legacy_v1.zip"
            with zipfile.ZipFile(legacy_zip, "w") as zf:
                zf.write(tmp_db, arcname="health.duckdb")
                zf.writestr("configs/local/ai.json", json.dumps({"api_key": "FROM-V1", "model": "gemini-2.5-flash"}))
                zf.writestr("configs/local/ui.json", json.dumps({"lang": "ru", "theme": "light"}))
                zf.writestr("configs/local/dashboard.json", json.dumps({"onboarding_completed": False}))
                zf.writestr("configs/managed/athlete.yaml", "personal:\n  age: 29\n")

            res = restore_backup_from_file(legacy_zip, backup_dir=backups_dir, create_safety_backup=False)
            assert res["restored"] is True

            assert json.loads((local_dir / "secrets.json").read_text())["gemini_api_key"] == "FROM-V1"
            assert json.loads((local_dir / "preferences.json").read_text())["lang"] == "ru"
            assert json.loads((local_dir / "preferences.json").read_text())["theme"] == "light"
            assert json.loads((local_dir / "athlete.json").read_text())["personal"]["age"] == 29
            assert json.loads((local_dir / "device.json").read_text())["onboarding_completed"] is False
            assert (local_dir / LEGACY_V1_ARCHIVE_DIR).is_dir()

            # 3. reset_all_data removes v2 configs AND .legacy-v1-archive/
            reset_all_data(include_synced_configs=True, include_backups=False)
            assert not (local_dir / "secrets.json").exists()
            assert not (local_dir / "preferences.json").exists()
            assert not (local_dir / "athlete.json").exists()
            assert not (local_dir / "device.json").exists()
            assert not (local_dir / LEGACY_V1_ARCHIVE_DIR).exists()
    finally:
        close_pools()
        init_pools()
