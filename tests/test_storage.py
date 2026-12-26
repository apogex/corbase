"""Tests for configurable user-data storage (local vs sync root, migration, restore, and isolation)."""

from __future__ import annotations

import json
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

import yaml
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app


@contextmanager
def _isolated_storage_env(tmp_path: Path, *, custom_dir: Path | None = None, custom_label: str = "Syncthing"):
    local_dir = tmp_path / "local_config"
    local_dir.mkdir(parents=True, exist_ok=True)
    sync_root = tmp_path / "sync_root"
    sync_root.mkdir(parents=True, exist_ok=True)
    custom_root = custom_dir or (tmp_path / "unused_custom")

    cfg = get_settings()
    with (
        patch.object(cfg, "storage_config_path", local_dir / "storage.json"),
        patch.object(cfg, "sync_config_path", local_dir / "sync.json"),
        patch.object(cfg, "ai_config_path", local_dir / "ai.json"),
        patch.object(cfg, "icloud_root_dir", sync_root),
        patch.object(cfg, "sync_root_label", "Test Cloud"),
        patch.object(cfg, "custom_storage_dir", custom_root),
        patch.object(cfg, "custom_storage_enabled", "true" if custom_dir is not None else ""),
        patch.object(cfg, "custom_storage_label", custom_label),
        patch.object(cfg, "inbox_dir", tmp_path / "unused_inbox"),
        patch.object(cfg, "downloads_dir", tmp_path / "unused_downloads"),
        patch("app.routers.config_api.analytics_scheduler.schedule"),
    ):
        yield local_dir, sync_root


def _seed_local_files(local_dir: Path) -> None:
    athlete = {
        "personal": {
            "age": 34,
            "gender": "male",
            "hrv_baseline_days": 60,
            "hrv_night_hours": [22, 9],
            "resting_hr_baseline_days": 30,
            "rr_baseline_days": 14,
            "rr_spike_threshold": 1.5,
            "wrist_temp_baseline_days": 30,
            "wrist_temp_spike_threshold": 0.5,
            "deep_sleep_goal_min": 60,
            "rem_sleep_goal_min": 90,
            "total_sleep_goal_min": 480,
            "max_safe_asymmetry": 3.0,
            "max_hard_asymmetry": 5.0,
            "max_hr": 188,
            "marathon_goal": "3:15:00",
            "calibration_factor": 1.0,
        },
        "reference_race": None,
        "recovery_weights": {"hrv": 0.45, "rhr": 0.30, "sleep": 0.25, "stress": 0.0},
        "acwr": {
            "acute_days": 7,
            "chronic_days": 42,
            "seed_days": 28,
            "sweet_spot_low": 0.8,
            "sweet_spot_high": 1.3,
            "danger_threshold": 1.5,
            "detraining_below": 0.5,
            "target_acwr": 1.1,
            "max_weekly_increase": 0.15,
            "max_gap_fill_days": 14,
        },
        "workout_intensity": {"default": 1.0},
        "readiness_gate": {
            "go_recovery_min": 45,
            "caution_recovery_min": 35,
            "low_days_nogo": 3,
            "trend_window_days": 4,
            "hrv_z_caution": -0.5,
        },
        "run_vdot": {
            "window_days": 42,
            "min_runs": 3,
            "min_distance_km": 3.0,
            "min_duration_min": 15,
            "calibration_factor": 1.0,
        },
        "gap_lookback_days": 90,
    }
    (local_dir / "athlete.yaml").write_text(yaml.safe_dump(athlete, sort_keys=False), encoding="utf-8")
    (local_dir / "journal.json").write_text(
        json.dumps({"version": 1, "entries": {"2026-12-01": {"tags": ["nap"], "note": "Local note", "share_with_ai": True, "updated_at": "2026-12-01T10:00:00Z"}}}),
        encoding="utf-8",
    )
    (local_dir / "journal_tags.json").write_text(
        json.dumps({"version": 1, "categories": [{"id": "sleep", "name_en": "Sleep", "name_ru": "Сон"}], "tags": [{"id": "nap", "label_en": "Nap", "label_ru": "Сон", "category": "sleep", "sentiment": "positive", "private": False}]}),
        encoding="utf-8",
    )
    (local_dir / "training_plan.json").write_text(
        json.dumps({"version": 1, "sessions": []}),
        encoding="utf-8",
    )
    (local_dir / "ai.json").write_text(
        json.dumps({"api_key": "AIzaSecretLocalOnlyKey", "model": "gemini-2.5-flash"}),
        encoding="utf-8",
    )


def test_default_local_storage_status(tmp_path: Path):
    with _isolated_storage_env(tmp_path) as (local_dir, _sync_root):
        _seed_local_files(local_dir)
        with TestClient(app) as client:
            res = client.get("/api/config/storage")
            assert res.status_code == 200
            body = res.json()
            assert body["mode"] == "local"
            assert body["active_display_path"] == "config"
            assert body["sync_root_label"] == "Test Cloud"
            assert body["sync_root_mounted"] is True
            assert body["custom_storage_mounted"] is False
            assert body["default_configs_subfolder"] == "Corbase/Configs"
            assert body["default_sync_data_subfolder"] == "Corbase/Sync Data"
            assert set(body["local_only_files"]) == {"ai.json", "sync.json", "storage.json", "ui.json"}
            managed = {item["name"]: item for item in body["managed_files"]}
            assert set(managed.keys()) == {"athlete.yaml", "training_plan.json", "journal.json", "journal_tags.json"}
            assert all(item["exists"] for item in managed.values())


def test_switch_to_sync_root_preset_moves_managed_and_keeps_secrets_local(tmp_path: Path):
    with _isolated_storage_env(tmp_path) as (local_dir, sync_root):
        _seed_local_files(local_dir)
        with TestClient(app) as client:
            prev = client.post(
                "/api/config/storage/preview",
                json={"mode": "sync_root", "configs_subfolder": "Corbase/Configs"},
            )
            assert prev.status_code == 200
            assert prev.json()["has_conflict"] is False

            upd = client.put(
                "/api/config/storage",
                json={
                    "mode": "sync_root",
                    "configs_subfolder": "Corbase/Configs",
                    "strategy": "copy_to_target",
                    "set_sync_data_subfolder": "Corbase/Sync Data",
                },
            )
            assert upd.status_code == 200
            body = upd.json()
            assert body["mode"] == "sync_root"
            assert body["active_display_path"] == "Test Cloud/Corbase/Configs"
            assert set(body["copied_files"]) == {
                "athlete.yaml",
                "training_plan.json",
                "journal.json",
                "journal_tags.json",
            }
            assert set(body["removed_source_files"]) == set(body["copied_files"])

            configs_dir = sync_root / "Corbase" / "Configs"
            data_dir = sync_root / "Corbase" / "Sync Data"
            assert configs_dir.is_dir()
            assert data_dir.is_dir()

            # Managed files moved to target and auto-removed from local_dir (no duplicates left)
            for name in ("athlete.yaml", "training_plan.json", "journal.json", "journal_tags.json"):
                assert (configs_dir / name).is_file()
                assert not (local_dir / name).exists()

            # Local-only secrets/pointers MUST remain local only
            assert not (configs_dir / "ai.json").exists()
            assert not (configs_dir / "sync.json").exists()
            assert not (configs_dir / "storage.json").exists()
            assert (local_dir / "ai.json").is_file()
            assert (local_dir / "sync.json").is_file()
            assert (local_dir / "storage.json").is_file()
            assert json.loads((local_dir / "sync.json").read_text())["icloud_subfolder"] == "Corbase/Sync Data"

            # Dynamic reads & writes across routers now target synced folder without restart
            j_save = client.put(
                "/api/journal/entries/2026-12-02",
                json={"tags": ["nap"], "note": "Synced entry", "share_with_ai": True},
            )
            assert j_save.status_code == 200
            synced_journal = json.loads((configs_dir / "journal.json").read_text())
            assert "2026-12-02" in synced_journal["entries"]
            assert not (local_dir / "journal.json").exists()

            ath = client.get("/api/config/athlete")
            assert ath.status_code == 200
            assert ath.json()["path"] == "Test Cloud/Corbase/Configs/athlete.yaml"
            assert ath.json()["config"]["personal"]["marathon_goal"] == "3:15:00"

            pl = client.post(
                "/api/plan/sessions",
                json={"day": "2026-12-10", "sport": "Outdoor Run", "title": "Easy", "duration_min": 30, "trimp": 40},
            )
            assert pl.status_code == 200
            synced_plan = json.loads((configs_dir / "training_plan.json").read_text())
            assert len(synced_plan["sessions"]) == 1

            # Switch back to local - local_dir has no duplicates now, so copy_to_target succeeds cleanly
            # and removes files from synced folder
            back = client.put("/api/config/storage", json={"mode": "local", "strategy": "copy_to_target"})
            assert back.status_code == 200
            assert back.json()["mode"] == "local"
            assert "2026-12-02" in json.loads((local_dir / "journal.json").read_text())["entries"]
            for name in ("athlete.yaml", "training_plan.json", "journal.json", "journal_tags.json"):
                assert not (configs_dir / name).exists()


def test_storage_conflict_detection_restore_and_overwrite(tmp_path: Path):
    with _isolated_storage_env(tmp_path) as (local_dir, sync_root):
        _seed_local_files(local_dir)
        remote_dir = sync_root / "Corbase" / "Configs"
        remote_dir.mkdir(parents=True, exist_ok=True)
        remote_athlete = yaml.safe_load((local_dir / "athlete.yaml").read_text())
        remote_athlete["personal"]["marathon_goal"] = "2:55:00"
        (remote_dir / "athlete.yaml").write_text(yaml.safe_dump(remote_athlete, sort_keys=False), encoding="utf-8")
        (remote_dir / "journal.json").write_text(
            json.dumps({"version": 1, "entries": {"2026-11-11": {"tags": [], "note": "From old laptop", "share_with_ai": True, "updated_at": "2026-11-11T09:00:00Z"}}}),
            encoding="utf-8",
        )

        with TestClient(app) as client:
            conflict = client.put(
                "/api/config/storage",
                json={"mode": "sync_root", "configs_subfolder": "Corbase/Configs", "strategy": "auto"},
            )
            assert conflict.status_code == 409
            c_body = conflict.json()
            assert c_body["preview"]["has_conflict"] is True
            assert {f["name"] for f in c_body["preview"]["target_files"]} == {"athlete.yaml", "journal.json"}

            # Restore from cloud without overwriting cloud files and without deleting local files
            restore = client.put(
                "/api/config/storage",
                json={"mode": "sync_root", "configs_subfolder": "Corbase/Configs", "strategy": "use_existing"},
            )
            assert restore.status_code == 200
            assert restore.json()["strategy_applied"] == "use_existing"
            assert restore.json()["copied_files"] == []
            assert restore.json()["removed_source_files"] == []
            assert (local_dir / "athlete.yaml").is_file()

            ath = client.get("/api/config/athlete").json()
            assert ath["config"]["personal"]["marathon_goal"] == "2:55:00"
            j_state = client.get("/api/journal").json()
            assert "2026-11-11" in j_state["entries"]
            assert j_state["entries"]["2026-11-11"]["note"] == "From old laptop"

            # Overwriting another non-empty folder moves active files and removes them from previous active dir
            other_dir = sync_root / "CustomConfigs"
            other_dir.mkdir(parents=True, exist_ok=True)
            (other_dir / "journal.json").write_text(json.dumps({"version": 1, "entries": {}}), encoding="utf-8")

            over = client.put(
                "/api/config/storage",
                json={"mode": "sync_root", "configs_subfolder": "CustomConfigs", "strategy": "overwrite_target"},
            )
            assert over.status_code == 200
            assert over.json()["strategy_applied"] == "overwrite_target"
            assert "2026-11-11" in json.loads((other_dir / "journal.json").read_text())["entries"]
            assert not (remote_dir / "journal.json").exists()
            assert not (remote_dir / "athlete.yaml").exists()


def test_custom_root_storage_for_syncthing_alongside_sync_root(tmp_path: Path):
    syncthing_dir = tmp_path / "syncthing_configs"
    syncthing_dir.mkdir(parents=True, exist_ok=True)
    with _isolated_storage_env(tmp_path, custom_dir=syncthing_dir, custom_label="Syncthing") as (local_dir, _sync_root):
        _seed_local_files(local_dir)
        with TestClient(app) as client:
            st = client.get("/api/config/storage")
            assert st.status_code == 200
            assert st.json()["custom_storage_mounted"] is True
            assert st.json()["custom_storage_label"] == "Syncthing"

            # Move directly to Syncthing root folder (configs_subfolder="")
            move_root = client.put(
                "/api/config/storage",
                json={"mode": "custom_root", "configs_subfolder": "", "strategy": "copy_to_target"},
            )
            assert move_root.status_code == 200
            body = move_root.json()
            assert body["mode"] == "custom_root"
            assert body["configs_subfolder"] == ""
            assert body["active_display_path"] == "Syncthing"
            for name in ("athlete.yaml", "training_plan.json", "journal.json", "journal_tags.json"):
                assert (syncthing_dir / name).is_file()
                assert not (local_dir / name).exists()
            assert (local_dir / "ai.json").is_file()

            # Move into a subfolder inside Syncthing ("Corbase/Configs")
            move_sub = client.put(
                "/api/config/storage",
                json={"mode": "custom_root", "configs_subfolder": "Corbase/Configs", "strategy": "copy_to_target"},
            )
            assert move_sub.status_code == 200
            sub_body = move_sub.json()
            assert sub_body["active_display_path"] == "Syncthing/Corbase/Configs"
            assert (syncthing_dir / "Corbase" / "Configs" / "athlete.yaml").is_file()
            assert not (syncthing_dir / "athlete.yaml").exists()


def test_storage_validation_and_icloud_stub_detection(tmp_path: Path):
    with _isolated_storage_env(tmp_path) as (local_dir, sync_root):
        _seed_local_files(local_dir)
        target_dir = sync_root / "Corbase" / "Configs"
        target_dir.mkdir(parents=True, exist_ok=True)
        (target_dir / ".athlete.yaml.icloud").write_text("stub", encoding="utf-8")

        with TestClient(app) as client:
            bad_trav = client.post(
                "/api/config/storage/preview",
                json={"mode": "sync_root", "configs_subfolder": "../outside"},
            )
            assert bad_trav.status_code == 400

            bad_hidden = client.post(
                "/api/config/storage/preview",
                json={"mode": "sync_root", "configs_subfolder": ".hidden/Configs"},
            )
            assert bad_hidden.status_code == 400

            stub_prev = client.post(
                "/api/config/storage/preview",
                json={"mode": "sync_root", "configs_subfolder": "Corbase/Configs"},
            )
            assert stub_prev.status_code == 200
            assert stub_prev.json()["icloud_stubs"] == ["athlete.yaml"]
            assert stub_prev.json()["has_conflict"] is True


def test_storage_browse_and_mkdir(tmp_path: Path):
    syncthing_dir = tmp_path / "syncthing"
    syncthing_dir.mkdir(parents=True, exist_ok=True)
    with _isolated_storage_env(tmp_path, custom_dir=syncthing_dir, custom_label="Syncthing") as (_local_dir, sync_root):
        cfg_dir = sync_root / "Corbase" / "Configs"
        cfg_dir.mkdir(parents=True, exist_ok=True)
        (sync_root / "Corbase" / "Sync Data").mkdir(parents=True, exist_ok=True)
        (cfg_dir / "athlete.yaml").write_text("personal: {}\n", encoding="utf-8")

        with TestClient(app) as client:
            r_root = client.get("/api/config/storage/browse", params={"root": "sync_root", "path": ""})
            assert r_root.status_code == 200
            b_root = r_root.json()
            assert b_root["display_path"] == "Test Cloud"
            assert b_root["can_go_up"] is False
            assert b_root["can_select_current"] is False
            assert [f["name"] for f in b_root["folders"]] == ["Corbase"]

            r_cb = client.get("/api/config/storage/browse", params={"root": "sync_root", "path": "Corbase"})
            assert r_cb.status_code == 200
            b_cb = r_cb.json()
            assert b_cb["display_path"] == "Test Cloud/Corbase"
            assert b_cb["can_go_up"] is True
            assert b_cb["can_select_current"] is True
            folders_by_name = {f["name"]: f for f in b_cb["folders"]}
            assert set(folders_by_name.keys()) == {"Configs", "Sync Data"}
            assert folders_by_name["Configs"]["has_configs"] is True
            assert folders_by_name["Sync Data"]["has_configs"] is False

            r_cfg = client.get("/api/config/storage/browse", params={"root": "sync_root", "path": "Corbase/Configs"})
            assert r_cfg.status_code == 200
            assert r_cfg.json()["current_config_files"] == ["athlete.yaml"]

            # Create new directory via mkdir and reject invalid names
            mk = client.post(
                "/api/config/storage/mkdir",
                json={"root": "sync_root", "parent_path": "Corbase", "name": "Backups"},
            )
            assert mk.status_code == 200
            assert mk.json()["display_path"] == "Test Cloud/Corbase/Backups"
            assert (sync_root / "Corbase" / "Backups").is_dir()

            for bad_name in ("../bad", ".hidden", "nested/dir", ""):
                bad_mk = client.post(
                    "/api/config/storage/mkdir",
                    json={"root": "sync_root", "parent_path": "", "name": bad_name},
                )
                assert bad_mk.status_code == 400

            # Browsing custom_root (Syncthing) allows selecting root directly
            r_custom = client.get("/api/config/storage/browse", params={"root": "custom_root", "path": ""})
            assert r_custom.status_code == 200
            assert r_custom.json()["display_path"] == "Syncthing"
            assert r_custom.json()["can_select_current"] is True


def test_home_like_custom_root_requires_subfolder_selection(tmp_path: Path):
    home_dir = tmp_path / "home_alice"
    for sub in ("Desktop", "Documents", "Downloads", "Sync"):
        (home_dir / sub).mkdir(parents=True, exist_ok=True)

    with _isolated_storage_env(tmp_path, custom_dir=home_dir, custom_label="/Users/alice/"):
        with TestClient(app) as client:
            r_root = client.get("/api/config/storage/browse", params={"root": "custom_root", "path": ""})
            assert r_root.status_code == 200
            b_root = r_root.json()
            assert b_root["display_path"] == "/Users/alice"
            assert b_root["can_select_current"] is False

            r_sync = client.get("/api/config/storage/browse", params={"root": "custom_root", "path": "Sync"})
            assert r_sync.status_code == 200
            b_sync = r_sync.json()
            assert b_sync["display_path"] == "/Users/alice/Sync"
            assert b_sync["can_select_current"] is True


def test_custom_abs_path_storage_for_tauri_native_dialog(tmp_path: Path):
    native_dir = tmp_path / "ExternalDrive" / "HealthConfigs"
    native_dir.mkdir(parents=True, exist_ok=True)
    home_like = tmp_path / "home_bob"
    for sub in ("Desktop", "Documents", "Downloads"):
        (home_like / sub).mkdir(parents=True, exist_ok=True)

    with _isolated_storage_env(tmp_path) as (local_dir, _sync_root):
        _seed_local_files(local_dir)
        with TestClient(app) as client:
            # Invalid paths rejected
            for bad_path in ("relative/folder", "/", str(tmp_path / ".hidden" / "cfg"), str(tmp_path / ".." / "x"), str(home_like)):
                r_bad = client.post(
                    "/api/config/storage/preview",
                    json={"mode": "custom_root", "custom_path": bad_path},
                )
                assert r_bad.status_code == 400

            prev = client.post(
                "/api/config/storage/preview",
                json={"mode": "custom_root", "custom_path": str(native_dir)},
            )
            assert prev.status_code == 200
            assert prev.json()["has_conflict"] is False
            assert prev.json()["custom_path"] == str(native_dir.resolve())

            upd = client.put(
                "/api/config/storage",
                json={
                    "mode": "custom_root",
                    "custom_path": str(native_dir),
                    "strategy": "copy_to_target",
                },
            )
            assert upd.status_code == 200
            body = upd.json()
            assert body["mode"] == "custom_root"
            assert body["custom_path"] == str(native_dir.resolve())
            assert body["active_display_path"] == str(native_dir.resolve())
            for name in ("athlete.yaml", "training_plan.json", "journal.json", "journal_tags.json"):
                assert (native_dir / name).is_file()
                assert not (local_dir / name).exists()
            assert (local_dir / "ai.json").is_file()
            assert (local_dir / "storage.json").is_file()

            st = client.get("/api/config/storage")
            assert st.status_code == 200
            assert st.json()["custom_path"] == str(native_dir.resolve())

            ath = client.get("/api/config/athlete")
            assert ath.status_code == 200
            assert ath.json()["path"] == f"{native_dir.resolve()}/athlete.yaml"


def test_legacy_health_monitor_sync_subfolders_normalized_when_empty(tmp_path: Path):
    from app.ingest.sync_config import load_sync_settings
    from app.storage import load_storage_settings

    with _isolated_storage_env(tmp_path) as (local_dir, sync_root):
        _seed_local_files(local_dir)
        (local_dir / "storage.json").write_text(
            json.dumps({"mode": "sync_root", "configs_subfolder": "Health Monitor/Configs"}),
            encoding="utf-8",
        )
        (local_dir / "sync.json").write_text(
            json.dumps({"icloud_subfolder": "Health Monitor/Sync Data", "watch_downloads": True}),
            encoding="utf-8",
        )

        # Missing legacy folders normalize to Corbase defaults and never recreate Health Monitor/*
        assert load_storage_settings()["configs_subfolder"] == "Corbase/Configs"
        assert load_sync_settings()["icloud_subfolder"] == "Corbase/Sync Data"
        assert not (sync_root / "Health Monitor").exists()

        # Empty legacy folders (only .DS_Store) also normalize to Corbase defaults
        empty_cfg = sync_root / "Health Monitor" / "Configs"
        empty_data = sync_root / "Health Monitor" / "Sync Data"
        empty_cfg.mkdir(parents=True, exist_ok=True)
        empty_data.mkdir(parents=True, exist_ok=True)
        (empty_cfg / ".DS_Store").write_bytes(b"\x00")
        (empty_data / ".DS_Store").write_bytes(b"\x00")

        assert load_storage_settings()["configs_subfolder"] == "Corbase/Configs"
        assert load_sync_settings()["icloud_subfolder"] == "Corbase/Sync Data"


def test_legacy_health_monitor_sync_subfolders_preserved_when_populated(tmp_path: Path):
    from app.ingest.sync_config import load_sync_settings
    from app.storage import load_storage_settings

    with _isolated_storage_env(tmp_path) as (local_dir, sync_root):
        _seed_local_files(local_dir)
        legacy_cfg = sync_root / "Health Monitor" / "Configs"
        legacy_data = sync_root / "Health Monitor" / "Sync Data"
        legacy_cfg.mkdir(parents=True, exist_ok=True)
        legacy_data.mkdir(parents=True, exist_ok=True)
        (legacy_cfg / "athlete.yaml").write_text("personal:\n  age: 30\n", encoding="utf-8")
        (legacy_data / "healthsave.csv").write_text("Date,Metric,Value\n", encoding="utf-8")

        (local_dir / "storage.json").write_text(
            json.dumps({"mode": "sync_root", "configs_subfolder": "Health Monitor/Configs"}),
            encoding="utf-8",
        )
        (local_dir / "sync.json").write_text(
            json.dumps({"icloud_subfolder": "Health Monitor/Sync Data", "watch_downloads": True}),
            encoding="utf-8",
        )

        assert load_storage_settings()["configs_subfolder"] == "Health Monitor/Configs"
        assert load_sync_settings()["icloud_subfolder"] == "Health Monitor/Sync Data"


def test_sync_root_switch_does_not_create_sync_data_folder(tmp_path: Path):
    from app.storage import apply_storage_settings

    cfg = get_settings()
    local_dir = tmp_path / "local_cfg"
    sync_root = tmp_path / "icloud_root"
    local_dir.mkdir()
    sync_root.mkdir()
    (local_dir / "athlete.yaml").write_text("personal:\n  age: 34\n", encoding="utf-8")

    with (
        patch.object(cfg, "storage_config_path", local_dir / "storage.json"),
        patch.object(cfg, "sync_config_path", local_dir / "sync.json"),
        patch.object(cfg, "icloud_root_dir", sync_root),
    ):
        res = apply_storage_settings(
            mode="sync_root",
            configs_subfolder="Corbase/Configs",
            strategy="copy_to_target",
        )
        assert res["mode"] == "sync_root"
        assert (sync_root / "Corbase" / "Configs" / "athlete.yaml").is_file()
        assert not (sync_root / "Corbase" / "Sync Data").exists()
