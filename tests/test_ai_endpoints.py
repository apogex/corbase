"""Tests for Gemini AI settings, async streaming with tool calls, and gap-aware tools."""

from __future__ import annotations

import json
import os
import stat
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

import app.ai.gemini as gemini_mod
from app.ai.tools import build_compact_snapshot, get_workouts_detail
from app.config import get_settings
from app.main import app


def test_ai_settings_save_mask_and_clear(tmp_path):
    cfg = get_settings()
    secrets_file = tmp_path / "secrets.json"

    with TestClient(app) as client:
        with (
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(cfg, "gemini_api_key", "AIzaEnvFallbackKey9999"),
            patch.object(cfg, "gemini_model", "gemini-2.5-pro"),
        ):
            r0 = client.get("/api/ai/settings")
            assert r0.status_code == 200
            b0 = r0.json()
            assert b0["configured"] is True
            assert b0["key_source"] == "env"
            assert b0["key_masked"] == "AIza...9999"
            assert b0["has_ui_key"] is False
            assert b0["has_env_key"] is True
            assert b0["model"] == "gemini-2.5-pro"
            assert "api_key" not in b0

            r1 = client.put(
                "/api/ai/settings",
                json={"api_key": "AIzaUiSecretKey1234", "model": "gemini-2.5-flash"},
            )
            assert r1.status_code == 200
            b1 = r1.json()
            assert b1["configured"] is True
            assert b1["key_source"] == "ui"
            assert b1["key_masked"] == "AIza...1234"
            assert b1["has_ui_key"] is True
            assert b1["model"] == "gemini-2.5-flash"
            assert "api_key" not in b1
            assert stat.S_IMODE(os.stat(secrets_file).st_mode) == 0o600

            h_ui = client.get("/api/health").json()
            assert h_ui["gemini_configured"] is True
            assert h_ui["gemini_model"] == "gemini-2.5-flash"

            r_bad = client.put("/api/ai/settings", json={"model": "bad model name!"})
            assert r_bad.status_code == 400

            r2 = client.put("/api/ai/settings", json={"clear_api_key": True})
            assert r2.status_code == 200
            b2 = r2.json()
            assert b2["configured"] is True
            assert b2["key_source"] == "env"
            assert b2["key_masked"] == "AIza...9999"
            assert b2["has_ui_key"] is False

            # Enabled models persistence + auto-switching active model when unpinned
            r3 = client.put(
                "/api/ai/settings",
                json={"enabled_models": ["gemini-4-neon", "gemini-3.8-flash"]},
            )
            assert r3.status_code == 200
            b3 = r3.json()
            assert b3["enabled_models"] == ["gemini-4-neon", "gemini-3.8-flash"]
            assert b3["model"] == "gemini-4-neon"

            r_bad_enabled = client.put(
                "/api/ai/settings",
                json={"enabled_models": ["bad model!"]},
            )
            assert r_bad_enabled.status_code == 400


def test_ai_chat_streams_with_tool_calls_and_disables_afc(tmp_path):
    from google import genai
    from google.genai import types

    cfg = get_settings()
    (tmp_path / "secrets.json").write_text(
        json.dumps({"version": 1, "gemini_api_key": "AIzaTestStreamKey5678"}),
        encoding="utf-8",
    )
    (tmp_path / "preferences.json").write_text(
        json.dumps({"version": 1, "ai": {"model": "gemini-2.5-flash"}}),
        encoding="utf-8",
    )

    recorded_configs: list[types.GenerateContentConfig] = []
    recorded_contents: list[list[types.Content]] = []
    call_round = {"n": 0}

    class FakeAioModels:
        async def generate_content_stream(self, *, model, contents, config):
            recorded_configs.append(config)
            recorded_contents.append(list(contents))
            idx = call_round["n"]
            call_round["n"] += 1

            async def _gen():
                if idx == 0:
                    fc_part = types.Part(
                        function_call=types.FunctionCall(
                            name="get_readiness_summary",
                            args={},
                        ),
                        thought_signature=b"sig-123",
                    )
                    yield SimpleNamespace(
                        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[fc_part]))],
                        usage_metadata=SimpleNamespace(
                            prompt_token_count=1200,
                            candidates_token_count=80,
                            thoughts_token_count=20,
                        ),
                    )
                else:
                    yield SimpleNamespace(
                        candidates=[
                            SimpleNamespace(
                                content=SimpleNamespace(
                                    parts=[types.Part(text="internal reasoning", thought=True)]
                                )
                            )
                        ],
                        usage_metadata=SimpleNamespace(
                            prompt_token_count=1500,
                            candidates_token_count=40,
                            thoughts_token_count=0,
                        ),
                    )
                    yield SimpleNamespace(
                        candidates=[
                            SimpleNamespace(
                                content=SimpleNamespace(parts=[types.Part(text="Readiness is ")])
                            )
                        ]
                    )
                    yield SimpleNamespace(
                        candidates=[
                            SimpleNamespace(
                                content=SimpleNamespace(parts=[types.Part(text="GO.")])
                            )
                        ],
                        usage_metadata=SimpleNamespace(
                            prompt_token_count=1500,
                            candidates_token_count=140,
                            thoughts_token_count=0,
                        ),
                    )

            return _gen()

    fake_client = SimpleNamespace(aio=SimpleNamespace(models=FakeAioModels()))
    session_id = None

    try:
        with TestClient(app) as client:
            with (
                patch.object(cfg, "config_dir", tmp_path),
                patch.object(genai, "Client", return_value=fake_client),
                patch.dict(
                    gemini_mod.TOOL_REGISTRY,
                    {
                        "get_readiness_summary": lambda **kw: {
                            "as_of": "2026-12-13",
                            "readiness": {"status": "GO"},
                        }
                    },
                ),
            ):
                resp = client.post(
                    "/api/ai/chat",
                    json={"message": "Check readiness", "lang": "en"},
                )
                assert resp.status_code == 200
                raw_sse = resp.text

                events: list[tuple[str, dict]] = []
                for block in raw_sse.strip().split("\n\n"):
                    ev_name = ""
                    ev_data = ""
                    for line in block.splitlines():
                        if line.startswith("event: "):
                            ev_name = line[7:].strip()
                        elif line.startswith("data: "):
                            ev_data += line[6:]
                    if ev_name and ev_data:
                        events.append((ev_name, json.loads(ev_data)))

                ev_types = [e[0] for e in events]
                assert "session" in ev_types
                assert "tool" in ev_types
                assert "delta" in ev_types
                assert "done" in ev_types

                session_id = next(p["session_id"] for t, p in events if t == "session")
                deltas = "".join(p["text"] for t, p in events if t == "delta")
                assert deltas == "Readiness is GO."
                assert "internal reasoning" not in deltas

                done_payload = next(p for t, p in events if t == "done")
                assert done_payload["content"] == "Readiness is GO."
                assert done_payload["tool_calls"] == [{"name": "get_readiness_summary", "args": {}}]
                assert done_payload["usage"] == {
                    "api_calls": 2,
                    "input_tokens": 2700,
                    "output_tokens": 220,
                    "thoughts_tokens": 20,
                }

                assert recorded_configs[0].automatic_function_calling is not None
                assert recorded_configs[0].automatic_function_calling.disable is True
                assert recorded_configs[0].max_output_tokens == 8192
                # Thought signature preserved on round-1 model turn fed into round-2 contents
                round2_model_turn = recorded_contents[1][-2]
                assert round2_model_turn.role == "model"
                assert round2_model_turn.parts[0].thought_signature == b"sig-123"

                sess_resp = client.get(f"/api/ai/sessions/{session_id}")
                assert sess_resp.status_code == 200
                msgs = sess_resp.json()["messages"]
                assert len(msgs) == 2
                assert msgs[1]["tool_calls"] == [{"name": "get_readiness_summary", "args": {}}]
    finally:
        if session_id:
            with TestClient(app) as client:
                client.delete(f"/api/ai/sessions/{session_id}")


def test_workouts_detail_reports_gap_when_no_recent_workouts():
    res = get_workouts_detail(days=14)
    assert "latest_data_day" in res
    assert "last_workout_date" in res
    assert "days_since_last_workout" in res
    assert "most_recent_workouts" in res
    if res["latest_data_day"]:
        assert res["end_date"] == res["latest_data_day"]
    if res["workouts"] == [] and res["last_workout_date"]:
        assert res["days_since_last_workout"] >= 14
        assert len(res["most_recent_workouts"]) > 0


def test_ai_models_live_discovery_filters_and_sorts(tmp_path):
    from google import genai

    cfg = get_settings()
    (tmp_path / "secrets.json").write_text(
        json.dumps({"version": 1, "gemini_api_key": "AIzaLiveModelsKey1234"}),
        encoding="utf-8",
    )

    fake_models = [
        SimpleNamespace(
            name="models/gemini-2.5-flash-image",
            display_name="Gemini 2.5 Flash Image",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/text-embedding-004",
            display_name="Text Embedding 004",
            supported_actions=["embedContent"],
        ),
        SimpleNamespace(
            name="models/gemini-nano-banana-3",
            display_name="Nano Banana 3",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-omni-flash-preview",
            display_name="Gemini Omni Flash Preview",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-2.5-pro",
            display_name="Gemini 2.5 Pro",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-3.1-flash-lite",
            display_name="Gemini 3.1 Flash Lite",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-3.5-flash-lite",
            display_name="Gemini 3.5 Flash Lite",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-3.7-flash",
            display_name="Gemini 3.7 Flash",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-3.8-flash",
            display_name="Gemini 3.8 Flash",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-4-argon",
            display_name="Gemini 4 Argon",
            supported_actions=["generateContent"],
        ),
        SimpleNamespace(
            name="models/gemini-4-neon",
            display_name="Gemini 4 Neon",
            supported_actions=["generateContent"],
        ),
    ]

    class FakePager:
        def __aiter__(self):
            self._it = iter(fake_models)
            return self

        async def __anext__(self):
            try:
                return next(self._it)
            except StopIteration:
                raise StopAsyncIteration

    gemini_mod._MODELS_CACHE.clear()
    list_calls = {"n": 0}

    class FakeAioModels:
        async def list(self, **kwargs):
            list_calls["n"] += 1
            return FakePager()

    fake_client = SimpleNamespace(aio=SimpleNamespace(models=FakeAioModels()))

    with TestClient(app) as client:
        with (
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(genai, "Client", return_value=fake_client),
        ):
            resp = client.get("/api/ai/models")
            assert resp.status_code == 200
            body = resp.json()
            assert body["source"] == "live"
            assert list_calls["n"] == 1
            ids = [m["id"] for m in body["models"]]
            assert "gemini-4-neon" in ids
            assert "gemini-4-argon" in ids
            assert "gemini-3.8-flash" in ids
            assert "gemini-3.7-flash" in ids
            assert "gemini-2.5-pro" in ids
            assert "gemini-omni-flash-preview" in ids
            assert "gemini-nano-banana-3" not in ids
            assert "gemini-2.5-flash-image" not in ids
            assert "text-embedding-004" not in ids
            assert body["default_enabled"] == [
                "gemini-4-neon",
                "gemini-4-argon",
                "gemini-3.8-flash",
                "gemini-3.5-flash-lite",
            ]

            # Cached call without ?refresh=true must not hit Gemini API again
            resp_cached = client.get("/api/ai/models")
            assert resp_cached.status_code == 200
            assert list_calls["n"] == 1

            # Explicit ?refresh=true bypasses cache
            resp_refresh = client.get("/api/ai/models?refresh=true")
            assert resp_refresh.status_code == 200
            assert list_calls["n"] == 2
    gemini_mod._MODELS_CACHE.clear()


def test_ai_reply_language_detection_respects_three_word_rule():
    # >3 Russian words under EN UI -> ru
    assert (
        gemini_mod._resolve_reply_language("Как моё восстановление сегодня утром?", [], "en")
        == "ru"
    )
    # Mixed Russian + English telemetry abbreviations (>3 words total) -> ru
    assert (
        gemini_mod._resolve_reply_language("Оцени мой HRV, RHR и ACWR за неделю", [], "en")
        == "ru"
    )
    # <=3 words ("WTF") keeps previous >3-word Russian context even under EN UI
    ru_hist = [
        {"role": "user", "content": "Покажи мой сон за последнюю неделю"},
        {"role": "assistant", "content": "Сон в среднем 7ч 20м."},
    ]
    assert gemini_mod._resolve_reply_language("WTF", ru_hist, "en") == "ru"

    # >3 English words switches to en even under RU UI
    assert (
        gemini_mod._resolve_reply_language("How is my recovery looking today?", ru_hist, "ru")
        == "en"
    )

    # <=3 Russian words ("ок") keeps previous >3-word English context even under RU UI
    en_hist = [{"role": "user", "content": "Summarize my training load and recovery score"}]
    assert gemini_mod._resolve_reply_language("ок", en_hist, "ru") == "en"

    # Brand-new chat with <=3 non-Cyrillic words falls back to UI language
    assert gemini_mod._resolve_reply_language("WTF", [], "en") == "en"
    assert gemini_mod._resolve_reply_language("HRV?", [], "ru") == "ru"

    # Compactness instructions present in system prompt
    assert "brief and scannable" in gemini_mod._build_system_prompt("ru")
    assert "brief and scannable" in gemini_mod._build_system_prompt("en")


def test_compact_snapshot_size_and_sections():
    snap = build_compact_snapshot({"view": "metric", "metric": "steps", "range": "1W"})
    assert snap
    assert len(snap) < 3500
    assert "Readiness=" in snap
    assert "7d (" in snap
    assert "Workouts14d:" in snap
    assert "ActiveMetric(steps," in snap


def test_get_period_report_90d_and_json_safe():
    import json
    from app.ai.tools import get_period_report, _json_safe

    rep = get_period_report(days=90)
    assert rep["has_data"] is True
    assert rep["period"]["days_requested"] == 90
    assert "summary" in rep
    assert "monthly_breakdown" in rep
    assert "workouts_by_sport" in rep
    # Must serialize strictly with allow_nan=False
    json.dumps(rep, allow_nan=False)

    # _json_safe sanitizes NaN / Inf cleanly
    cleaned = _json_safe({"a": float("nan"), "b": float("inf"), "c": 1.5})
    assert cleaned == {"a": None, "b": None, "c": 1.5}


def test_ai_system_prompt_non_runner_and_style():
    import app.ai.prompt as prompt_mod

    non_runner_yaml = {"personal": {"age": 30, "gender": "female", "max_hr": 187, "marathon_goal": None}}
    with patch.object(prompt_mod, "_load_athlete_dict", return_value=non_runner_yaml):
        concise_prompt = gemini_mod._build_system_prompt("ru", response_style="concise")
        detailed_prompt = gemini_mod._build_system_prompt("ru", response_style="detailed")
    assert "age 30" in concise_prompt
    assert "sex female" in concise_prompt
    assert "marathon goal" in concise_prompt.lower() or "no marathon goal" in concise_prompt.lower()
    assert "3:30:00" not in concise_prompt
    assert "brief and scannable" in concise_prompt
    assert "thorough, well-structured analysis" in detailed_prompt
    assert "get_period_report" in concise_prompt


def test_ai_response_style_persists_in_settings(tmp_path):
    cfg = get_settings()
    ai_file = tmp_path / "ai.json"
    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch.object(cfg, "gemini_api_key", None),
        TestClient(app) as client,
    ):
        r0 = client.get("/api/ai/settings")
        assert r0.status_code == 200
        assert r0.json()["response_style"] == "concise"

        r_bad = client.put("/api/ai/settings", json={"response_style": "verbose"})
        assert r_bad.status_code == 422

        r1 = client.put("/api/ai/settings", json={"response_style": "detailed"})
        assert r1.status_code == 200
        assert r1.json()["response_style"] == "detailed"

        r2 = client.get("/api/ai/settings")
        assert r2.status_code == 200
        assert r2.json()["response_style"] == "detailed"


def test_stream_gemini_reply_handles_multi_round_period_report():
    import asyncio
    from types import SimpleNamespace

    async def _run():
        call_num = {"n": 0}

        async def fake_stream(model, contents, config):
            call_num["n"] += 1
            step = call_num["n"]

            async def _gen():
                if step == 1:
                    fc_part = SimpleNamespace(
                        function_call=SimpleNamespace(name="get_period_report", args={"days": 90}),
                        text=None,
                        thought=False,
                        thought_signature=None,
                    )
                    yield SimpleNamespace(
                        usage_metadata=None,
                        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[fc_part]))],
                    )
                else:
                    txt_part = SimpleNamespace(
                        function_call=None,
                        text="Three-month health report ready.",
                        thought=False,
                        thought_signature=None,
                    )
                    yield SimpleNamespace(
                        usage_metadata=None,
                        candidates=[SimpleNamespace(content=SimpleNamespace(parts=[txt_part]))],
                    )

            return _gen()

        fake_client = SimpleNamespace(
            aio=SimpleNamespace(
                models=SimpleNamespace(generate_content_stream=fake_stream)
            )
        )
        with (
            patch.object(
                gemini_mod,
                "load_ai_settings",
                return_value={
                    "api_key": "fake-key",
                    "model": "gemini-2.5-flash",
                    "response_style": "concise",
                },
            ),
            patch("google.genai.Client", return_value=fake_client),
        ):
            events = []
            async for ev in gemini_mod.stream_gemini_reply("отчёт по здоровью за 3 месяца", [], lang="ru"):
                events.append(ev)
        return events

    events = asyncio.run(_run())
    joined = "".join(events)
    assert "get_period_report" in joined
    assert "Three-month health report ready." in joined
    assert "event: done" in joined


def test_ai_share_journal_global_toggle_blocks_entries(tmp_path):
    from datetime import date
    from fastapi.testclient import TestClient
    from app.config import get_settings
    from app.journal.store import format_ai_journal_block, get_ai_safe_entries, upsert_entry
    from app.main import app
    from app.ai.tools import get_journal_entries

    cfg = get_settings()
    ai_cfg = tmp_path / "ai.json"
    entries_file = tmp_path / "journal.json"
    tags_file = tmp_path / "journal_tags.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch("app.journal.store.get_journal_entries_path", return_value=entries_file),
        patch("app.journal.store.get_journal_tags_path", return_value=tags_file),
        TestClient(app) as client,
    ):
        today = date.today().isoformat()
        upsert_entry(today, tags=["sauna"], note="Great sauna session", share_with_ai=True)

        # Default is enabled
        r_get = client.get("/api/ai/settings")
        assert r_get.status_code == 200
        assert r_get.json()["share_journal_with_ai"] is True
        assert len(get_ai_safe_entries(days=7)) == 1
        assert "Great sauna session" in format_ai_journal_block(days=7)
        assert get_journal_entries(days=7)["count"] == 1

        # Global disable blocks every AI journal entry point even when per-day share_with_ai=True
        r_off = client.put("/api/ai/settings", json={"share_journal_with_ai": False})
        assert r_off.status_code == 200
        assert r_off.json()["share_journal_with_ai"] is False
        assert get_ai_safe_entries(days=7) == []
        assert format_ai_journal_block(days=7) == ""
        assert get_journal_entries(days=7)["count"] == 0

        # Re-enabling restores non-private entries
        r_on = client.put("/api/ai/settings", json={"share_journal_with_ai": True})
        assert r_on.status_code == 200
        assert r_on.json()["share_journal_with_ai"] is True
        assert len(get_ai_safe_entries(days=7)) == 1


def test_compact_snapshot_includes_today_journal_when_as_of_is_yesterday():
    from datetime import date, timedelta

    from app.ai.tools import build_compact_snapshot

    today = date(2026, 12, 26)
    yesterday = today - timedelta(days=1)
    fake_summary = {
        "has_data": True,
        "as_of": yesterday.isoformat(),
        "readiness": {"status": "GO", "recovery_score": 78, "components": {}, "reasons": []},
    }

    with (
        patch("app.ai.tools.get_local_today", return_value=today),
        patch("app.ai.tools.get_summary", return_value=fake_summary),
        patch("app.ai.tools.format_ai_journal_block", return_value="Journal(14d):\n- 2026-12-26: rested") as mock_j,
        patch("app.ai.tools.format_ai_plan_block", return_value=""),
    ):
        snap = build_compact_snapshot()

    assert mock_j.called
    assert mock_j.call_args.kwargs["end_day"] == today
    assert "Journal(14d):" in snap
    assert "2026-12-26: rested" in snap


def test_format_session_title_preserves_full_sentences_and_trims_on_word_boundary():
    from app.routers.ai import _format_session_title

    short = "  Проанализируй всю мою историю сна,\n дай рекомендации по настройке режима  "
    assert (
        _format_session_title(short)
        == "Проанализируй всю мою историю сна, дай рекомендации по настройке режима"
    )

    very_long = " ".join(["слово"] * 50)
    trimmed = _format_session_title(very_long, max_len=40)
    assert trimmed.endswith("…")
    assert len(trimmed) <= 41
    # Must trim on a whole word boundary (not mid-word like "сл…")
    assert trimmed[:-1].split(" ")[-1] == "слово"


def test_list_sessions_expands_legacy_60_char_truncated_titles():
    from app.db import get_writer_pool

    full_prompt = (
        "Утренний брифинг: оцени мой сон, ночной HRV, пульс покоя, "
        "учитывай нагрузку за последние 7 дней и дай короткий план на сегодня."
    )
    legacy_title = full_prompt[:60] + "..."
    assert len(legacy_title) == 63

    with TestClient(app) as client:
        pool = get_writer_pool()
        with pool.connection() as conn:
            legacy_id = conn.execute(
                "INSERT INTO chat_sessions (title) VALUES (?) RETURNING id",
                (legacy_title,),
            ).fetchone()["id"]
            conn.execute(
                "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)",
                (legacy_id, full_prompt),
            )
            custom_id = conn.execute(
                "INSERT INTO chat_sessions (title) VALUES (?) RETURNING id",
                ("Custom short title",),
            ).fetchone()["id"]
            conn.execute(
                "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)",
                (custom_id, "Ignored longer message body"),
            )
            conn.commit()

        try:
            resp = client.get("/api/ai/sessions")
            assert resp.status_code == 200
            by_id = {s["id"]: s for s in resp.json()["sessions"]}
            assert by_id[str(legacy_id)]["title"] == full_prompt
            assert "first_user_message" not in by_id[str(legacy_id)]
            assert by_id[str(custom_id)]["title"] == "Custom short title"
        finally:
            with pool.connection() as conn:
                conn.execute("DELETE FROM chat_messages WHERE session_id IN (?, ?)", (legacy_id, custom_id))
                conn.execute("DELETE FROM chat_sessions WHERE id IN (?, ?)", (legacy_id, custom_id))
                conn.commit()
