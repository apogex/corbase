"""Comprehensive tests for FEAT-15 multi-provider AI, security guards, and hardware advisor."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.ai.config import get_public_ai_settings, sanitize_model_name, save_ai_settings
from app.ai.hardware import recommend_for_hardware
from app.ai.prompt import (
    ThinkStreamFilter,
    append_medical_disclaimer_if_needed,
    is_plan_intent,
)
from app.ai.tools import run_readonly_sql
from app.ai.url_guard import (
    classify_endpoint_privacy,
    normalize_ollama_base_url,
    validate_provider_url,
)
from app.config import get_settings
from app.config_store.preferences import load_ai_preferences, save_ai_preferences
from app.config_store.secrets import load_provider_key_info, save_provider_api_key
from app.main import app


def test_url_guard_ssrf_and_privacy_classification():
    # Valid URLs
    assert validate_provider_url("http://127.0.0.1:11434", provider_id="ollama") == "http://127.0.0.1:11434"
    assert validate_provider_url("http://localhost:11434/v1/", provider_id="ollama") == "http://localhost:11434/v1"
    assert validate_provider_url("https://api.openai.com/v1/", provider_id="custom") == "https://api.openai.com/v1"
    assert validate_provider_url("http://192.168.1.5:11434", provider_id="ollama", allow_lan=True) == "http://192.168.1.5:11434"
    assert normalize_ollama_base_url("http://127.0.0.1:11434/v1/") == "http://127.0.0.1:11434"

    # Blocked URLs
    blocked = [
        ("file:///etc/passwd", "custom", False),
        ("gopher://127.0.0.1:11434", "ollama", False),
        ("https://user:pass@api.openai.com/v1", "custom", False),
        ("http://api.openai.com/v1", "custom", False),
        ("http://169.254.169.254/latest/meta-data", "custom", False),
        ("http://[::ffff:169.254.169.254]/", "custom", False),
        ("https://metadata.google.internal/computeMetadata/v1", "custom", False),
        ("http://192.168.1.5:11434", "ollama", False),
        ("http://10.0.0.2:8080/v1", "custom", False),
        ("https://api.example.com/v1?token=abc", "custom", False),
    ]
    for url, pid, lan in blocked:
        with pytest.raises(ValueError):
            validate_provider_url(url, provider_id=pid, allow_lan=lan)

    # Honest privacy classification
    assert classify_endpoint_privacy("ollama", "http://127.0.0.1:11434", model_id="qwen2.5:7b") == "local"
    assert classify_endpoint_privacy("ollama", "http://127.0.0.1:11434", model_id="qwen3:cloud") == "cloud"
    assert classify_endpoint_privacy("ollama", "http://127.0.0.1:11434", ollama_remote_host="https://ollama.com") == "cloud"
    assert classify_endpoint_privacy("custom", "http://127.0.0.1:8080/v1") == "loopback_unverified"
    assert classify_endpoint_privacy("openai", "https://api.openai.com/v1") == "cloud"


def test_model_regex_allows_ollama_tags_and_openrouter_slugs():
    assert sanitize_model_name("qwen2.5:7b") == "qwen2.5:7b"
    assert sanitize_model_name("anthropic/claude-sonnet-4") == "anthropic/claude-sonnet-4"
    assert sanitize_model_name("qwen/qwen3-14b:free") == "qwen/qwen3-14b:free"
    assert sanitize_model_name("models/gemini-2.5-pro") == "models/gemini-2.5-pro"

    for bad in ("", "bad model", "../secret", "org//model", "a" * 130):
        with pytest.raises(ValueError):
            sanitize_model_name(bad)


def test_think_stream_filter_and_plan_intent_and_disclaimer():
    f = ThinkStreamFilter()
    chunks = ["<thi", "nk>internal", " reasoning</th", "ink>\n\nAnswer ", "42%"]
    out = "".join(f.feed(c) for c in chunks) + f.flush()
    assert out == "Answer 42%"

    assert is_plan_intent("Составь план тренировок на неделю") is True
    assert is_plan_intent("Build a 3-day training plan") is True
    assert is_plan_intent("Как моё восстановление сегодня?") is False
    assert is_plan_intent("Summarize my last 30 days of sleep") is False

    flagged = append_medical_disclaimer_if_needed("Продолжайте принимать антибиотики.", "ru")
    assert "врач" in flagged.lower()
    # Incidental "по назначению врача" must NOT suppress the explicit disclaimer
    flagged_doctor = append_medical_disclaimer_if_needed("Продолжать прием лекарств по назначению врача.", "ru")
    assert "не медицинская консультация или диагноз" in flagged_doctor.lower()
    # User diagnosis request must trigger disclaimer even on neutral assistant reply
    flagged_req = append_medical_disclaimer_if_needed(
        "Сводка по сну и HRV.",
        "ru",
        user_message="Поставь мне диагноз по дневнику",
    )
    assert "не медицинская консультация или диагноз" in flagged_req.lower()
    clean = append_medical_disclaimer_if_needed("Восстановление 42%, лёгкая прогулка.", "ru")
    assert clean == "Восстановление 42%, лёгкая прогулка."


def test_ollama_defaults_empty_and_local_snapshot_filters_cyrillic_meds(tmp_path: Path):
    from datetime import date
    from app.ai.config import PROVIDER_DEFAULT_MODELS
    from app.ai.tools import build_compact_snapshot
    from app.config_store.preferences import save_ai_preferences
    from app.journal.store import upsert_entry

    assert PROVIDER_DEFAULT_MODELS["ollama"] == []

    cfg = get_settings()
    today_s = date.today().isoformat()
    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch("app.ai.tools.get_summary", return_value={"has_data": True, "as_of": today_s}),
    ):
        save_ai_preferences(share_journal_with_ai=True)
        upsert_entry(today_s, tags=["sauna"], note="Прием лекарств IPP 20 мг утром", share_with_ai=True)
        snap = build_compact_snapshot(compact_for_local=True)
        assert "IPP" not in snap
        assert "20 мг" not in snap
        assert "лекарств" not in snap.lower()


def test_hardware_tier_recommendations():
    r_high = recommend_for_hardware(is_apple_silicon=True, ram_gb=32.0)
    assert r_high["tier"] == "high"
    assert r_high["recommended_model"] == "qwen2.5:14b"
    assert r_high["recommended_num_ctx"] == 16384

    r_mid = recommend_for_hardware(is_apple_silicon=True, ram_gb=16.0)
    assert r_mid["tier"] == "recommended"
    assert r_mid["recommended_model"] == "qwen2.5:7b"

    r_8 = recommend_for_hardware(is_apple_silicon=True, ram_gb=8.0)
    assert r_8["tier"] == "compact"
    assert r_8["recommended_model"] == "qwen2.5:3b"

    r_cpu = recommend_for_hardware(is_apple_silicon=False, ram_gb=16.0)
    assert r_cpu["tier"] == "cpu_only"
    assert r_cpu["gpu_accelerated"] is False


def test_multi_provider_secrets_merge_allowlist_and_custom_url_wipe(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    with patch.object(cfg, "config_dir", tmp_path):
        # Save Gemini + OpenAI + Custom keys without clobbering each other in secrets.json
        save_provider_api_key("gemini", "GEM-1111")
        save_provider_api_key("openai", "OAI-2222")
        save_ai_settings(provider="custom", base_url="https://one.example.com/v1", api_key="CUS-3333", model="my-model")

        assert load_provider_key_info("gemini")["api_key"] == "GEM-1111"
        assert load_provider_key_info("openai")["api_key"] == "OAI-2222"
        assert load_provider_key_info("custom")["api_key"] == "CUS-3333"

        # Changing custom base_url without new key must clear the stored key
        save_ai_settings(provider="custom", base_url="https://two.example.com/v1")
        assert load_provider_key_info("custom")["api_key"] == ""

        # preferences.json strict allowlist strips secrets and URLs even if passed indirectly
        prefs_path = tmp_path / "preferences.json"
        save_ai_preferences(provider_id="openai", provider_model="gpt-4.1-mini")
        raw_prefs = json.loads(prefs_path.read_text(encoding="utf-8"))
        assert "openai_api_key" not in raw_prefs["ai"]
        assert "base_url" not in raw_prefs["ai"]
        assert raw_prefs["ai"]["provider_models"]["openai"]["model"] == "gpt-4.1-mini"

        # Public settings never leak raw keys
        pub = get_public_ai_settings()
        serialized = json.dumps(pub)
        assert "GEM-1111" not in serialized
        assert "OAI-2222" not in serialized
        assert set(pub["providers"].keys()) == {"gemini", "ollama", "openai", "anthropic", "openrouter", "custom"}


def test_get_ai_safe_entries_does_not_touch_keychain(tmp_path: Path):
    cfg = get_settings()
    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch("app.config_store.keychain.get_secret", side_effect=AssertionError("Keychain must not be called!")),
    ):
        from app.journal.store import get_ai_safe_entries

        save_ai_preferences(share_journal_with_ai=False)
        assert get_ai_safe_entries(days=14) == []


def test_run_readonly_sql_blocks_bypasses_and_dos():
    for bad_sql in (
        "SELECT * FROM query('SELECT * FROM chat_messages')",
        "SELECT * FROM query_table('chat_messages')",
        "SELECT * FROM range(1000000)",
        "SELECT * FROM generate_series(1, 1000000)",
        "SELECT repeat('a', 1000000)",
        "SELECT * FROM information_schema.tables",
        "SELECT * FROM daily_analytics a CROSS JOIN daily_analytics b",
    ):
        res = run_readonly_sql(bad_sql)
        assert "error" in res, f"Expected error for: {bad_sql}"


def test_local_only_lock_blocks_cloud_chat_and_hardware_endpoint(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    db_file = tmp_path / "ai_lock.duckdb"
    from app.db import close_pools, init_pools, run_migrations

    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch.object(cfg, "duckdb_path", db_file),
    ):
        close_pools()
        init_pools()
        run_migrations()
        try:
            with TestClient(app) as client:
                hw = client.get("/api/ai/hardware")
                assert hw.status_code == 200
                assert hw.json()["recommended_model"] in ("qwen2.5:14b", "qwen2.5:7b", "qwen2.5:3b")
                assert isinstance(hw.json()["ollama_installed"], bool)

                upd = client.put("/api/ai/settings", json={"local_only_lock": True, "provider": "openai", "api_key": "sk-test"})
                assert upd.status_code == 200
                assert upd.json()["local_only_lock"] is True

                chat = client.post(
                    "/api/ai/chat",
                    json={"message": "How am I?", "provider": "openai", "model": "gpt-4.1-mini", "lang": "en"},
                )
                assert chat.status_code == 200
                assert "Local-only lock" in chat.text
        finally:
            close_pools()


def test_ollama_deterministic_diagnosis_refusal_without_http():
    import asyncio
    from app.ai.prompt import build_diagnosis_refusal, is_diagnosis_request
    from app.ai.providers.ollama import stream_ollama_reply

    assert is_diagnosis_request("Поставь мне диагноз по симптомам из дневника") is True
    assert is_diagnosis_request("Как мой сон?") is False

    async def collect() -> str:
        chunks = []
        with patch("app.ai.providers.ollama.create_safe_async_client", side_effect=AssertionError("Must not call HTTP")):
            async for ev in stream_ollama_reply(
                "Поставь мне диагноз по симптомам из дневника",
                history=[],
                lang="ru",
            ):
                chunks.append(ev)
        return "".join(chunks)

    stream_text = asyncio.run(collect())
    assert "event: done" in stream_text
    payload_line = next(ln for ln in stream_text.splitlines() if ln.startswith("data: "))
    decoded = json.loads(payload_line[6:])
    assert decoded["text"] == build_diagnosis_refusal("ru")


def test_delete_ollama_models_cleans_prefs_and_falls_back_to_cloud(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("CORBASE_DISABLE_KEYCHAIN", "1")
    cfg = get_settings()
    db_file = tmp_path / "ai_del.duckdb"
    from app.db import close_pools, init_pools, run_migrations

    class _FakeResp:
        status_code = 200
        text = ""

    class _FakeClient:
        def __init__(self) -> None:
            self.calls: list[tuple[str, str, object]] = []

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def request(self, method: str, url: str, json=None):
            self.calls.append((method, url, json))
            return _FakeResp()

    fake_client = _FakeClient()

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
            with (
                patch("app.ai.providers.ollama.create_safe_async_client", return_value=fake_client),
                patch("app.ai.providers.ollama.list_ollama_models", side_effect=_empty_listing),
                TestClient(app) as client,
            ):
                # Configure Gemini as fallback cloud provider, then activate Ollama with qwen2.5:7b
                assert client.put("/api/ai/settings", json={"provider": "gemini", "api_key": "AIzaFallback1234"}).status_code == 200
                assert (
                    client.put(
                        "/api/ai/settings",
                        json={
                            "provider": "ollama",
                            "set_active": True,
                            "model": "qwen2.5:7b",
                            "enabled_models": ["qwen2.5:7b"],
                        },
                    ).status_code
                    == 200
                )

                # Delete qwen2.5:7b -> falls back to Gemini when local_only_lock is False
                r_del = client.post("/api/ai/ollama/delete", json={"models": ["qwen2.5:7b"]})
                assert r_del.status_code == 200
                body = r_del.json()
                assert body["deleted"] == ["qwen2.5:7b"]
                assert body["failed"] == []
                assert body["remaining_models"] == []
                assert body["settings"]["active_provider"] == "gemini"
                assert body["settings"]["providers"]["ollama"]["enabled_models"] == []
                assert fake_client.calls[0][0] == "DELETE"
                assert fake_client.calls[0][1].endswith("/api/delete")

                # With local_only_lock=True, active_provider MUST stay on ollama
                assert (
                    client.put(
                        "/api/ai/settings",
                        json={"provider": "ollama", "set_active": True, "local_only_lock": True, "model": "qwen2.5:3b"},
                    ).status_code
                    == 200
                )
                r_del2 = client.post("/api/ai/ollama/delete", json={"models": ["qwen2.5:3b"]})
                assert r_del2.status_code == 200
                assert r_del2.json()["settings"]["active_provider"] == "ollama"
        finally:
            close_pools()
