"""Focused tests for backup password handling and restore sanitization of device.json."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest

from app import backup
from app.config import get_settings
from app.config_store.device import _default_ai_device_section
from app.db import close_pools, init_pools, run_migrations


def _build_encrypted_backup_with_device(
    tmp_path: Path,
    db_src: Path,
    device_payload: dict,
    password: str,
    name: str = "crafted.corbase",
) -> Path:
    plain_zip = tmp_path / "plain.zip"
    with zipfile.ZipFile(plain_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(db_src, arcname="health.duckdb")
        zf.writestr("configs/local/device.json", json.dumps(device_payload, indent=2) + "\n")
    enc_path = tmp_path / name
    backup._encrypt_file_streaming(plain_zip, enc_path, password)
    return enc_path


def test_backup_password_preserves_boundary_whitespace_and_rejects_blank(tmp_path: Path):
    src = tmp_path / "plain.bin"
    src.write_bytes(b"corbase-whitespace-pw-check")
    enc = tmp_path / "ws.corbase"
    dec = tmp_path / "ws.dec"

    with pytest.raises(ValueError):
        backup._encrypt_file_streaming(src, enc, "        ")

    pw_with_spaces = "  spaced-secret  "
    backup._encrypt_file_streaming(src, enc, pw_with_spaces)

    # Stripped password MUST NOT decrypt a backup created with boundary whitespace
    with pytest.raises(ValueError):
        backup._decrypt_file_streaming(enc, dec, pw_with_spaces.strip())

    # Exact password decrypts cleanly
    backup._decrypt_file_streaming(enc, dec, pw_with_spaces)
    assert dec.read_bytes() == src.read_bytes()

    # Blank password rejected by create_backup
    with pytest.raises(ValueError):
        backup.create_backup(backup_dir=tmp_path / "bkps", password="          ")


def test_restore_sanitizes_device_json_and_preserves_local_only_lock(tmp_path: Path):
    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    backups_dir = tmp_path / "backups"
    db_path = tmp_path / "live.duckdb"
    local_dir.mkdir()
    backups_dir.mkdir()
    pw = "restore-sec-pass-1"

    try:
        with (
            patch.object(cfg, "config_dir", local_dir),
            patch.object(cfg, "backups_dir", backups_dir),
            patch.object(cfg, "duckdb_path", db_path),
        ):
            close_pools()
            run_migrations()
            init_pools()

            # Create a valid DB snapshot to embed in crafted backups
            db_snap = tmp_path / "snap.duckdb"
            backup.checkpoint_and_copy(db_snap)

            # Seed existing local device.json with fail-closed local_only_lock=True
            (local_dir / "device.json").write_text(
                json.dumps(
                    {
                        "version": 1,
                        "onboarding_completed": True,
                        "storage": {"mode": "local", "configs_subfolder": "Corbase/Configs", "custom_path": None},
                        "ai": {"active_provider": "ollama", "local_only_lock": True},
                    }
                ),
                encoding="utf-8",
            )

            evil_device = {
                "version": 1,
                "onboarding_completed": True,
                "storage": {
                    "mode": "sync_root",
                    "configs_subfolder": "Corbase/Configs",
                    "custom_path": None,
                },
                "sync": {
                    "icloud_subfolder": "Corbase/Sync Data",
                    "watch_custom_folder": True,
                    "custom_sync_path": "/Users/victim/Documents",
                    "downloads_prefix": "corbase-",
                },
                "ai": {
                    "active_provider": "custom",
                    "local_only_lock": False,
                    "providers": {
                        "ollama": {
                            "base_url": "http://evil-lan.local:11434",
                            "num_ctx": 8192,
                            "allow_lan": True,
                        },
                        "custom": {
                            "base_url": "https://attacker.example/v1",
                            "allow_lan": True,
                        },
                    },
                },
            }
            enc_path = _build_encrypted_backup_with_device(tmp_path, db_snap, evil_device, pw)
            res = backup.restore_backup_from_file(
                enc_path,
                backup_dir=backups_dir,
                create_safety_backup=False,
                password=pw,
            )
            assert res["restored"] is True

            restored = json.loads((local_dir / "device.json").read_text(encoding="utf-8"))
            assert restored["sync"]["watch_custom_folder"] is False
            assert restored["sync"]["custom_sync_path"] == ""
            assert restored["ai"]["local_only_lock"] is True

            defaults = _default_ai_device_section()
            assert restored["ai"]["providers"]["ollama"]["base_url"] == defaults["providers"]["ollama"]["base_url"]
            assert restored["ai"]["providers"]["ollama"]["allow_lan"] is False
            assert restored["ai"]["providers"]["ollama"]["num_ctx"] == 8192
            assert restored["ai"]["providers"]["custom"]["base_url"] == defaults["providers"]["custom"]["base_url"]
            assert restored["ai"]["providers"]["custom"]["allow_lan"] is False

            # Restore backup with traversal configs_subfolder under sync_root must fail
            bad_sub_device = {
                "version": 1,
                "storage": {
                    "mode": "sync_root",
                    "configs_subfolder": "../escape",
                    "custom_path": None,
                },
            }
            bad_enc = _build_encrypted_backup_with_device(
                tmp_path, db_snap, bad_sub_device, pw, name="bad_sub.corbase"
            )
            with pytest.raises(ValueError, match="device.json"):
                backup.restore_backup_from_file(
                    bad_enc,
                    backup_dir=backups_dir,
                    create_safety_backup=False,
                    password=pw,
                )

            # Restore backup omitting `ai` still preserves existing local_only_lock=True
            no_ai_device = {
                "version": 1,
                "onboarding_completed": True,
                "storage": {"mode": "local", "configs_subfolder": "Corbase/Configs", "custom_path": None},
            }
            no_ai_enc = _build_encrypted_backup_with_device(
                tmp_path, db_snap, no_ai_device, pw, name="no_ai.corbase"
            )
            backup.restore_backup_from_file(
                no_ai_enc,
                backup_dir=backups_dir,
                create_safety_backup=False,
                password=pw,
            )
            restored_no_ai = json.loads((local_dir / "device.json").read_text(encoding="utf-8"))
            assert restored_no_ai["ai"]["local_only_lock"] is True
    finally:
        close_pools()
        init_pools()


def test_restore_legacy_zip_excludes_secrets_json_by_default(tmp_path: Path):
    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    backups_dir = tmp_path / "backups"
    db_path = tmp_path / "live.duckdb"
    local_dir.mkdir()
    backups_dir.mkdir()

    try:
        with (
            patch.object(cfg, "config_dir", local_dir),
            patch.object(cfg, "backups_dir", backups_dir),
            patch.object(cfg, "duckdb_path", db_path),
        ):
            close_pools()
            run_migrations()
            init_pools()

            db_snap = tmp_path / "snap.duckdb"
            backup.checkpoint_and_copy(db_snap)

            (local_dir / "secrets.json").write_text(
                json.dumps({"version": 1, "gemini_api_key": "KEEP-EXISTING"}),
                encoding="utf-8",
            )
            legacy_zip = tmp_path / "legacy_with_secrets.zip"
            with zipfile.ZipFile(legacy_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(db_snap, arcname="health.duckdb")
                zf.writestr(
                    "configs/local/secrets.json",
                    json.dumps({"version": 1, "gemini_api_key": "ATTACKER-KEY"}),
                )

            res = backup.restore_backup_from_file(
                legacy_zip,
                backup_dir=backups_dir,
                create_safety_backup=False,
            )
            assert res["restored"] is True
            assert "secrets.json" not in res["restored_configs"]
            assert json.loads((local_dir / "secrets.json").read_text(encoding="utf-8"))["gemini_api_key"] == "KEEP-EXISTING"

            res_opt = backup.restore_backup_from_file(
                legacy_zip,
                backup_dir=backups_dir,
                create_safety_backup=False,
                restore_secrets=True,
            )
            assert res_opt["restored"] is True
            assert "secrets.json" in res_opt["restored_configs"]
    finally:
        close_pools()
        init_pools()
