"""Tests for Smart & Customizable AI Quick Prompts backend schema, API, and backup round-trip."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app import backup
from app.ai.config import get_public_ai_settings
from app.config import get_settings
from app.config_store.preferences import (
    BUILTIN_QUICK_PROMPT_IDS,
    MAX_CUSTOM_QUICK_PROMPTS,
    _ALLOWED_AI_PREF_KEYS,
    _build_preferences_payload,
    load_ai_preferences,
    normalize_ai_quick_prompts,
    reset_ai_builtin_quick_prompts,
    save_ai_preferences,
    save_ai_quick_prompts,
    save_ui_preferences,
)
from app.config_store.storage import StorageConflictError
from app.db import checkpoint_and_copy, close_pools, init_pools, run_migrations
from app.main import app


def test_quick_prompts_allowlist_and_strict_validation():
    assert "quick_prompts" in _ALLOWED_AI_PREF_KEYS
    assert len(BUILTIN_QUICK_PROMPT_IDS) == 26
    assert {"settings_explain", "settings_audit", "settings_weights"}.issubset(BUILTIN_QUICK_PROMPT_IDS)

    # Allowlist strips secrets/tokens/URLs while keeping quick_prompts normalized
    payload = _build_preferences_payload(
        lang="ru",
        theme="dark",
        units=None,
        dashboard={"version": 2, "dashboards": []},
        ai={
            "model": "gemini-3.8-flash",
            "api_key": "sk-secret-must-not-persist",
            "base_url": "http://127.0.0.1:11434",
            "quick_prompts": {
                "version": 1,
                "hidden_builtin_ids": ["wellness_morning", "unknown_future_id"],
                "builtin_overrides": {
                    "wellness_week": {"title": "  My\nWeek  ", "prompt": "Summarize sleep and HRV over 7 days"},
                    "unknown_id": {"title": "Drop", "prompt": "Should be ignored"},
                },
                "custom": [
                    {
                        "id": "custom_abc12345",
                        "title": "Flight recovery",
                        "prompt": "Compare my 3 days post-flight sleep and HRV against baseline",
                        "scope": "all",
                    },
                    {
                        "id": "custom_cfg_check",
                        "title": "Zones check",
                        "prompt": "Verify my heart rate zones against recent threshold workouts",
                        "scope": "settings",
                    },
                ],
                "order_by_scope": {
                    "default": ["custom_abc12345", "wellness_week", "deleted_id"],
                    "settings": ["settings_audit", "custom_cfg_check", "settings_explain"],
                },
            },
        },
    )
    assert "api_key" not in payload["ai"]
    assert "base_url" not in payload["ai"]
    qp = payload["ai"]["quick_prompts"]
    assert qp["hidden_builtin_ids"] == ["wellness_morning"]
    assert qp["builtin_overrides"] == {
        "wellness_week": {"title": "My Week", "prompt": "Summarize sleep and HRV over 7 days"}
    }
    assert qp["order_by_scope"] == {
        "default": ["custom_abc12345", "wellness_week"],
        "settings": ["settings_audit", "custom_cfg_check", "settings_explain"],
    }

    # Strict validation rejects >10 custom prompts
    too_many = [
        {"id": f"custom_id_{i:02d}", "title": f"Prompt {i}", "prompt": "Check my HRV and sleep trends", "scope": "all"}
        for i in range(MAX_CUSTOM_QUICK_PROMPTS + 1)
    ]
    with pytest.raises(ValueError, match="up to 10"):
        normalize_ai_quick_prompts({"custom": too_many}, strict=True)

    # Strict validation rejects bad title/prompt lengths, invalid IDs, duplicate IDs, built-in collisions, bad scopes
    invalid_payloads = [
        {"custom": [{"id": "custom_1", "title": "", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "custom_1", "title": "x" * 49, "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "custom_1", "title": "Valid", "prompt": "1234", "scope": "all"}]},
        {"custom": [{"id": "custom_1", "title": "Valid", "prompt": "x" * 1001, "scope": "all"}]},
        {"custom": [{"id": "BAD ID!", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "ab", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "_leading_underscore", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "-leading-dash", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "__proto__", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "constructor", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "prototype", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "custom_1", "title": " " * 4097 + "ok", "prompt": "Valid prompt text", "scope": "all"}]},
        {"custom": [{"id": "custom_1", "title": "Valid", "prompt": " " * 4097 + "valid text", "scope": "all"}]},
        {"custom": [{"id": "wellness_morning", "title": "Valid", "prompt": "Valid prompt text", "scope": "all"}]},
        {
            "custom": [
                {"id": "custom_dup", "title": "One", "prompt": "Valid prompt text one", "scope": "all"},
                {"id": "custom_dup", "title": "Two", "prompt": "Valid prompt text two", "scope": "sleep"},
            ]
        },
        {"custom": [{"id": "custom_1", "title": "Valid", "prompt": "Valid prompt text", "scope": "summary"}]},
        {"hidden_builtin_ids": ["nonexistent_builtin"]},
        {"builtin_overrides": {"nonexistent_builtin": {"title": "Hi", "prompt": "Valid prompt text"}}},
        {"order_by_scope": {"all": ["wellness_morning"]}},
        {"base_pack": "pro_lab"},
        {"base_pack": 123},
    ]
    for bad in invalid_payloads:
        with pytest.raises(ValueError):
            normalize_ai_quick_prompts(bad, strict=True)

    # Empty / whitespace base_pack normalizes cleanly to None (both strict and non-strict)
    assert normalize_ai_quick_prompts({"base_pack": ""}, strict=True)["base_pack"] is None
    assert normalize_ai_quick_prompts({"base_pack": "   "}, strict=True)["base_pack"] is None
    assert normalize_ai_quick_prompts({"base_pack": ""}, strict=False)["base_pack"] is None

    # strict=False gracefully recovers from malformed types, reserved IDs, and >10 custom truncation
    assert normalize_ai_quick_prompts(None, strict=False)["custom"] == []
    assert normalize_ai_quick_prompts("not-a-dict", strict=False)["hidden_builtin_ids"] == []
    recovered = normalize_ai_quick_prompts(
        {
            "base_pack": "invalid_pack",
            "hidden_builtin_ids": "not-a-list",
            "builtin_overrides": ["not-a-dict"],
            "custom": [
                "bad-entry",
                {"id": "__proto__", "title": "Bad", "prompt": "Should drop reserved id", "scope": "all"},
                {"id": "constructor", "title": "Bad", "prompt": "Should drop reserved id", "scope": "all"},
                {"id": "prototype", "title": "Bad", "prompt": "Should drop reserved id", "scope": "all"},
                *[
                    {
                        "id": f"custom_keep_{i:02d}",
                        "title": f"Keep {i}",
                        "prompt": f"Valid recovery prompt number {i}",
                        "scope": "all",
                    }
                    for i in range(13)
                ],
            ],
            "order_by_scope": {"default": "not-a-list", "invalid_scope": ["wellness_morning"]},
        },
        strict=False,
    )
    assert recovered["base_pack"] is None
    assert recovered["hidden_builtin_ids"] == []
    assert recovered["builtin_overrides"] == {}
    assert len(recovered["custom"]) == MAX_CUSTOM_QUICK_PROMPTS
    assert [c["id"] for c in recovered["custom"]] == [f"custom_keep_{i:02d}" for i in range(MAX_CUSTOM_QUICK_PROMPTS)]
    assert recovered["order_by_scope"] == {}


def test_quick_prompts_api_endpoints_lock_offline_preservation_and_conflicts(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    db_file = tmp_path / "qp_api.duckdb"
    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch.object(cfg, "duckdb_path", db_file),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            # Legacy preferences.json without quick_prompts falls back cleanly
            (tmp_path / "preferences.json").write_text(
                json.dumps({"version": 1, "lang": "en", "ai": {"model": "gemini-3.8-flash"}}),
                encoding="utf-8",
            )
            assert load_ai_preferences()["quick_prompts"] == {
                "version": 1,
                "base_pack": None,
                "hidden_builtin_ids": [],
                "builtin_overrides": {},
                "custom": [],
                "order_by_scope": {},
            }

            with TestClient(app) as client:
                # Enable local_only_lock with NO cloud API key configured
                r_lock = client.put(
                    "/api/ai/settings",
                    json={"provider": "ollama", "set_active": True, "local_only_lock": True},
                )
                assert r_lock.status_code == 200
                assert "quick_prompts" in r_lock.json()

                # PUT /api/ai/quick-prompts succeeds offline under local_only_lock without API key
                qp_body = {
                    "version": 1,
                    "base_pack": "wellness",
                    "hidden_builtin_ids": ["endurance_strain"],
                    "builtin_overrides": {
                        "wellness_morning": {
                            "title": "Утренний разбор без воды",
                            "prompt": "Кратко оцени мой сон и HRV в 3 пунктах без общих советов",
                        }
                    },
                    "custom": [
                        {
                            "id": "custom_a1b2c3d4",
                            "title": "Восстановление после перелёта",
                            "prompt": "Сравни мой сон, HRV и пульс покоя за 3 дня после перелёта с базовой линией",
                            "scope": "all",
                        }
                    ],
                    "order_by_scope": {
                        "default": ["custom_a1b2c3d4", "wellness_morning", "wellness_week"],
                        "sleep": ["sleep_rhythm", "sleep_debt", "custom_a1b2c3d4"],
                    },
                }
                r_put = client.put("/api/ai/quick-prompts", json=qp_body)
                assert r_put.status_code == 200
                assert r_put.json()["quick_prompts"] == qp_body

                # GET /api/ai/settings returns saved quick_prompts
                r_get = client.get("/api/ai/settings")
                assert r_get.status_code == 200
                assert r_get.json()["quick_prompts"] == qp_body

                # PUT /api/ai/settings MUST preserve ai.quick_prompts untouched
                r_upd = client.put(
                    "/api/ai/settings",
                    json={"response_style": "detailed", "share_journal_with_ai": False},
                )
                assert r_upd.status_code == 200
                assert r_upd.json()["response_style"] == "detailed"
                assert r_upd.json()["quick_prompts"] == qp_body

                # Validation error returns HTTP 400
                r_bad = client.put(
                    "/api/ai/quick-prompts",
                    json={
                        "version": 1,
                        "custom": [{"id": "wellness_morning", "title": "Oops", "prompt": "Collides with builtin", "scope": "all"}],
                    },
                )
                assert r_bad.status_code == 400

                # StorageConflictError returns HTTP 409 on both PUT and POST /reset
                with patch(
                    "app.routers.ai.save_ai_quick_prompts",
                    side_effect=StorageConflictError("Storage conflict", preview={"mode": "sync_root"}),
                ):
                    r_conflict = client.put("/api/ai/quick-prompts", json=qp_body)
                    assert r_conflict.status_code == 409
                    assert r_conflict.json()["detail"] == "Storage conflict"

                with patch(
                    "app.routers.ai.reset_ai_builtin_quick_prompts",
                    side_effect=StorageConflictError("Reset conflict", preview={"reason": "icloud_evicted"}),
                ):
                    r_reset_conflict = client.post("/api/ai/quick-prompts/reset")
                    assert r_reset_conflict.status_code == 409
                    assert r_reset_conflict.json()["detail"] == "Reset conflict"
                    assert r_reset_conflict.json()["preview"] == {"reason": "icloud_evicted"}

                # Generic OSError returns HTTP 500 with generic message (never leaks host path)
                with patch(
                    "app.routers.ai.save_ai_quick_prompts",
                    side_effect=PermissionError("Permission denied: '/Users/secret/Library/preferences.json'"),
                ):
                    r_oserr = client.put("/api/ai/quick-prompts", json=qp_body)
                    assert r_oserr.status_code == 500
                    assert "/Users/secret" not in r_oserr.text

                # Pydantic max_length bounds reject oversized payloads with HTTP 422
                assert (
                    client.put(
                        "/api/ai/quick-prompts",
                        json={"version": 1, "hidden_builtin_ids": ["wellness_morning"] * 65},
                    ).status_code
                    == 422
                )
                assert (
                    client.put(
                        "/api/ai/quick-prompts",
                        json={"version": 1, "custom": [{"id": f"c{i:02d}"} for i in range(21)]},
                    ).status_code
                    == 422
                )
                assert (
                    client.put(
                        "/api/ai/quick-prompts",
                        json={"version": 1, "order_by_scope": {"default": ["wellness_morning"] * 65}},
                    ).status_code
                    == 422
                )
                assert (
                    client.put(
                        "/api/ai/quick-prompts",
                        json={"version": 1, "order_by_scope": {f"s{i}": [] for i in range(17)}},
                    ).status_code
                    == 422
                )

                # POST /api/ai/quick-prompts/reset clears built-in overrides/hidden/order and KEEPS custom
                r_reset = client.post("/api/ai/quick-prompts/reset")
                assert r_reset.status_code == 200
                after_reset = r_reset.json()["quick_prompts"]
                assert after_reset["base_pack"] == "wellness"
                assert after_reset["hidden_builtin_ids"] == []
                assert after_reset["builtin_overrides"] == {}
                assert after_reset["order_by_scope"] == {}
                assert after_reset["custom"] == qp_body["custom"]
        finally:
            close_pools()


def test_preferences_write_fails_closed_on_icloud_stub_and_corrupt_json(tmp_path: Path):
    cfg = get_settings()
    with patch.object(cfg, "config_dir", tmp_path):
        # 1. Evicted iCloud stub triggers download and raises StorageConflictError without creating/wiping file
        stub = tmp_path / ".preferences.json.icloud"
        stub.write_text("placeholder", encoding="utf-8")
        with patch("app.config_store.preferences.trigger_icloud_download") as m_dl:
            with pytest.raises(StorageConflictError) as exc_info:
                save_ai_quick_prompts({"version": 1})
            assert exc_info.value.preview["reason"] == "icloud_evicted"
            m_dl.assert_called_once_with(tmp_path, ["preferences.json"])
            assert not (tmp_path / "preferences.json").exists()

            with pytest.raises(StorageConflictError):
                reset_ai_builtin_quick_prompts()
            with pytest.raises(StorageConflictError):
                save_ui_preferences(theme="dark")
        stub.unlink()

        # 2. Corrupt JSON fails closed with StorageConflictError and leaves file intact
        prefs_path = tmp_path / "preferences.json"
        prefs_path.write_text("{corrupt json", encoding="utf-8")
        with pytest.raises(StorageConflictError) as exc_corrupt:
            save_ai_preferences(response_style="detailed")
        assert exc_corrupt.value.preview["reason"] == "unreadable_preferences"
        assert prefs_path.read_text(encoding="utf-8") == "{corrupt json"

        # 3. Non-dict JSON fails closed with StorageConflictError and leaves file intact
        prefs_path.write_text("[]", encoding="utf-8")
        with pytest.raises(StorageConflictError) as exc_nondict:
            save_ai_quick_prompts({"version": 1})
        assert exc_nondict.value.preview["reason"] == "invalid_preferences"
        assert prefs_path.read_text(encoding="utf-8") == "[]"


def test_preferences_conflict_returns_409_across_ui_dashboard_and_ollama_delete_endpoints(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    db_file = tmp_path / "conflict_409.duckdb"

    class _FakeResp:
        status_code = 200
        text = ""

    class _FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method: str, url: str, json=None, timeout=None):
            return _FakeResp()

    async def _empty_listing(*args, **kwargs):
        return {"source": "live", "reachable": True, "models": [], "default_enabled": []}

    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch.object(cfg, "duckdb_path", db_file),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            # Corrupt preferences.json triggers StorageConflictError on every preferences mutating endpoint
            (tmp_path / "preferences.json").write_text("{corrupt", encoding="utf-8")

            with (
                patch("app.ai.providers.ollama.create_safe_async_client", return_value=_FakeClient()),
                patch("app.ai.providers.ollama.list_ollama_models", side_effect=_empty_listing),
                TestClient(app) as client,
            ):
                r_ui = client.put("/api/config/ui", json={"theme": "dark"})
                assert r_ui.status_code == 409
                assert r_ui.json()["preview"]["reason"] == "unreadable_preferences"

                r_dash = client.put("/api/config/dashboard", json={"profile_preset": "wellness"})
                assert r_dash.status_code == 409
                assert r_dash.json()["preview"]["reason"] == "unreadable_preferences"

                r_del = client.post("/api/ai/ollama/delete", json={"models": ["qwen2.5:7b"]})
                assert r_del.status_code == 409
                assert r_del.json()["preview"]["reason"] == "unreadable_preferences"

                r_ai = client.put("/api/ai/settings", json={"response_style": "detailed"})
                assert r_ai.status_code == 409
                assert r_ai.json()["preview"]["reason"] == "unreadable_preferences"

            # Evicted iCloud stub also returns 409 on PUT /api/config/ui, PUT /api/config/dashboard, POST /api/ai/ollama/delete
            (tmp_path / "preferences.json").unlink()
            (tmp_path / ".preferences.json.icloud").write_text("stub", encoding="utf-8")
            with (
                patch("app.config_store.preferences.trigger_icloud_download") as m_dl,
                patch("app.ai.providers.ollama.create_safe_async_client", return_value=_FakeClient()),
                patch("app.ai.providers.ollama.list_ollama_models", side_effect=_empty_listing),
                TestClient(app) as client,
            ):
                assert client.put("/api/config/ui", json={"lang": "ru"}).status_code == 409
                assert client.put("/api/config/dashboard", json={"clear_profile_preset": True}).status_code == 409
                assert client.post("/api/ai/ollama/delete", json={"models": ["qwen2.5:7b"]}).status_code == 409
                assert m_dl.call_count == 3
        finally:
            close_pools()


def test_get_public_ai_settings_reads_configs_once(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    with patch.object(cfg, "config_dir", tmp_path):
        save_ai_preferences(response_style="concise")
        with (
            patch(
                "app.ai.config.load_device_ai_config",
                wraps=__import__("app.config_store.device", fromlist=["load_device_ai_config"]).load_device_ai_config,
            ) as m_dev,
            patch(
                "app.ai.config.load_ai_preferences",
                wraps=load_ai_preferences,
            ) as m_prefs,
        ):
            pub = get_public_ai_settings()
            assert len(pub["providers"]) == 6
            assert m_dev.call_count == 1
            assert m_prefs.call_count == 1


def test_backup_restore_sanitizes_preferences_and_preserves_share_journal_false(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    local_dir = tmp_path / "config"
    backups_dir = tmp_path / "backups"
    db_path = tmp_path / "db" / "health.duckdb"
    local_dir.mkdir(parents=True)
    backups_dir.mkdir(parents=True)
    db_path.parent.mkdir(parents=True)

    with (
        patch.object(cfg, "config_dir", local_dir),
        patch.object(cfg, "backups_dir", backups_dir),
        patch.object(cfg, "duckdb_path", db_path),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            # Locally user opted OUT of sharing journal with AI
            save_ai_preferences(share_journal_with_ai=False)

            snap_db = tmp_path / "snap.duckdb"
            checkpoint_and_copy(snap_db)

            # 1. Corrupt preferences.json in backup is rejected with ValueError before restoring
            bad_zip = backups_dir / "corrupt_prefs.zip"
            with zipfile.ZipFile(bad_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(snap_db, arcname="health.duckdb")
                zf.writestr("configs/managed/preferences.json", "{not valid json")
            with pytest.raises(ValueError, match="Invalid preferences.json in backup"):
                backup.restore_backup_from_file(bad_zip, backup_dir=backups_dir, create_safety_backup=False)

            # 2. Malicious/dirty preferences.json is sanitized and share_journal_with_ai=False stays fail-closed
            dirty_prefs = {
                "version": 1,
                "lang": "ru",
                "theme": "dark",
                "extra_top_key": "drop_me",
                "ai": {
                    "model": "gemini-3.8-flash",
                    "api_key": "sk-injected-secret",
                    "base_url": "https://evil.example.com",
                    "share_journal_with_ai": True,
                    "quick_prompts": {
                        "version": 1,
                        "base_pack": "bogus_pack",
                        "hidden_builtin_ids": ["wellness_morning", "nonexistent_id"],
                        "custom": [
                            {"id": "__proto__", "title": "Evil", "prompt": "Should be stripped", "scope": "all"},
                            {"id": "custom_safe01", "title": "Safe\nTitle", "prompt": "Check sleep trends cleanly", "scope": "sleep"},
                        ],
                    },
                },
            }
            dirty_zip = backups_dir / "dirty_prefs.zip"
            with zipfile.ZipFile(dirty_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(snap_db, arcname="health.duckdb")
                zf.writestr("configs/managed/preferences.json", json.dumps(dirty_prefs))

            res = backup.restore_backup_from_file(dirty_zip, backup_dir=backups_dir, create_safety_backup=False)
            assert res["restored"] is True

            restored_raw = json.loads((local_dir / "preferences.json").read_text(encoding="utf-8"))
            assert "extra_top_key" not in restored_raw
            assert "api_key" not in restored_raw["ai"]
            assert "base_url" not in restored_raw["ai"]
            assert restored_raw["ai"]["share_journal_with_ai"] is False
            qp = restored_raw["ai"]["quick_prompts"]
            assert qp["base_pack"] is None
            assert qp["hidden_builtin_ids"] == ["wellness_morning"]
            assert qp["custom"] == [
                {"id": "custom_safe01", "title": "Safe Title", "prompt": "Check sleep trends cleanly", "scope": "sleep"}
            ]
        finally:
            close_pools()


def test_quick_prompts_survive_encrypted_backup_roundtrip(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    local_dir = tmp_path / "config"
    backups_dir = tmp_path / "backups"
    db_path = tmp_path / "db" / "health.duckdb"
    local_dir.mkdir(parents=True)
    backups_dir.mkdir(parents=True)
    db_path.parent.mkdir(parents=True)

    with (
        patch.object(cfg, "config_dir", local_dir),
        patch.object(cfg, "backups_dir", backups_dir),
        patch.object(cfg, "duckdb_path", db_path),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            saved = save_ai_quick_prompts(
                {
                    "version": 1,
                    "base_pack": "fitness",
                    "hidden_builtin_ids": ["fitness_strain"],
                    "builtin_overrides": {
                        "fitness_morning": {"title": "My morning", "prompt": "Check sleep, HRV, and energy today"}
                    },
                    "custom": [
                        {
                            "id": "custom_trip0001",
                            "title": "Travel recovery",
                            "prompt": "Compare sleep debt and HRV after travel days",
                            "scope": "sleep",
                        }
                    ],
                    "order_by_scope": {"sleep": ["custom_trip0001", "sleep_debt"]},
                }
            )

            created = backup.create_backup(backup_dir=backups_dir, password="StrongPassword123!")
            enc_path = Path(created["path"])
            assert enc_path.is_file()

            # Reset locally before restoring
            reset_ai_builtin_quick_prompts()
            save_ai_quick_prompts({"version": 1, "hidden_builtin_ids": [], "builtin_overrides": {}, "custom": [], "order_by_scope": {}})
            assert load_ai_preferences()["quick_prompts"]["custom"] == []

            restored = backup.restore_backup_from_file(
                enc_path,
                backup_dir=backups_dir,
                create_safety_backup=False,
                password="StrongPassword123!",
            )
            assert restored["restored"] is True
            assert load_ai_preferences()["quick_prompts"] == saved
        finally:
            close_pools()
