"""Tests for Daily Journal persistence, editable tag catalog, privacy, encrypted backup, and AI context."""

from __future__ import annotations

import os
import stat
from datetime import date, timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.ai.tools import build_compact_snapshot, get_journal_entries
from app.config import get_settings
from app.journal.store import format_ai_journal_block
from app.main import app


def test_journal_seeding_custom_tags_and_permanent_delete(tmp_path):
    cfg = get_settings()
    tags_file = tmp_path / "journal_tags.json"
    entries_file = tmp_path / "journal.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        r0 = client.get("/api/journal")
        assert r0.status_code == 200
        body = r0.json()
        assert tags_file.exists()
        assert stat.S_IMODE(os.stat(tags_file).st_mode) == 0o600

        tag_by_id = {t["id"]: t for t in body["tags"]}
        assert tag_by_id["healthy_eating"]["label_ru"] == "Здоровое питание"
        assert tag_by_id["alcohol"]["label_ru"] == "Алкоголь"
        assert tag_by_id["late_dinner"]["label_ru"] == "Поздний ужин"
        assert "overeating" in tag_by_id and "fast_food" in tag_by_id
        assert tag_by_id["walk"]["label_ru"] == "Прогулка"
        assert tag_by_id["sex"]["private"] is True
        # Ensure removed suggestions are not seeded
        assert "good_mood" not in tag_by_id
        assert "nature_walk" not in tag_by_id
        # Ensure user's curated split/added master defaults are present
        assert "injury" in tag_by_id and "joint_pain" in tag_by_id
        assert "injury_pain" not in tag_by_id
        assert "medication" in tag_by_id and "antibiotics" in tag_by_id
        assert tag_by_id["vitamin_c"]["label_ru"] == "Витамин C"

        # Add custom Cyrillic tag ("Кальян")
        r_add = client.post(
            "/api/journal/tags",
            json={
                "label_en": "Hookah",
                "label_ru": "Кальян",
                "category": "nutrition",
                "sentiment": "negative",
                "private": False,
            },
        )
        assert r_add.status_code == 200
        created = r_add.json()["tag"]
        assert created["id"] == "hookah"

        # Toggle privacy on custom tag
        r_upd = client.put(f"/api/journal/tags/{created['id']}", json={"private": True})
        assert r_upd.status_code == 200
        assert r_upd.json()["tag"]["private"] is True

        # Permanently delete both custom tag and built-in tag ('treadmill')
        r_del1 = client.delete(f"/api/journal/tags/{created['id']}")
        assert r_del1.status_code == 200
        r_del2 = client.delete("/api/journal/tags/treadmill")
        assert r_del2.status_code == 200

        # Verify neither reappears on subsequent GET
        r1 = client.get("/api/journal")
        ids_after = {t["id"] for t in r1.json()["tags"]}
        assert created["id"] not in ids_after
        assert "treadmill" not in ids_after


def test_journal_entries_and_ai_privacy_filtering(tmp_path):
    cfg = get_settings()
    tags_file = tmp_path / "journal_tags.json"
    entries_file = tmp_path / "journal.json"
    day1 = date.today()
    day2 = day1 - timedelta(days=1)
    day1_s = day1.isoformat()
    day2_s = day2.isoformat()

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        # Day shared with AI: contains public tags + private 'sex' tag
        r1 = client.put(
            f"/api/journal/entries/{day1_s}",
            json={
                "tags": ["illness", "sex", "sauna"],
                "note": "Fever gone today, took a light sauna",
                "share_with_ai": True,
            },
        )
        assert r1.status_code == 200
        assert entries_file.exists()
        assert stat.S_IMODE(os.stat(entries_file).st_mode) == 0o600

        # Day hidden from AI completely
        r2 = client.put(
            f"/api/journal/entries/{day2_s}",
            json={
                "tags": ["alcohol", "late_bedtime"],
                "note": "Secret private party",
                "share_with_ai": False,
            },
        )
        assert r2.status_code == 200

        # Frequent tags includes all logged existing tags
        r_state = client.get("/api/journal")
        assert set(r_state.json()["frequent_tag_ids"]) >= {"illness", "sex", "sauna", "alcohol", "late_bedtime"}

        # AI-safe extraction must NEVER include 'Sex' or day2
        block = format_ai_journal_block(end_day=day1, days=14)
        assert day1_s in block
        assert "Illness" in block
        assert "Sauna" in block
        assert "Sex" not in block
        assert day2_s not in block
        assert "Secret private party" not in block

        tool_res = get_journal_entries(days=30)
        assert tool_res["count"] == 1
        assert tool_res["entries"][0]["day"] == day1_s
        assert tool_res["entries"][0]["tags"] == ["Illness", "Sauna"]

        # Compact snapshot also includes Journal(14d) safely (mocking summary DB so test is isolated)
        with patch("app.ai.tools.get_summary", return_value={"has_data": True, "as_of": day1_s}):
            snap = build_compact_snapshot()
        assert "Journal(14d):" in snap
        assert "Sex" not in snap
        assert "Secret private party" not in snap

        # Invalid date returns 400
        r_bad = client.put(
            "/api/journal/entries/2026-99-99",
            json={"tags": ["sauna"], "note": "", "share_with_ai": True},
        )
        assert r_bad.status_code == 400


def test_journal_plain_and_encrypted_export_import(tmp_path):
    cfg = get_settings()
    tags_file = tmp_path / "journal_tags.json"
    entries_file = tmp_path / "journal.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        client.post(
            "/api/journal/tags",
            json={"label_en": "Ice bath", "label_ru": "Ледяная купель", "category": "recovery", "sentiment": "positive"},
        )
        client.put(
            "/api/journal/entries/2026-12-10",
            json={"tags": ["sauna", "ice_bath"], "note": "Great contrast session", "share_with_ai": True},
        )

        # Plain export
        r_plain = client.post("/api/journal/export", json={})
        assert r_plain.status_code == 200
        assert r_plain.json()["encrypted"] is False
        plain_payload = r_plain.json()["payload"]
        assert "2026-12-10" in plain_payload["entries"]

        # Encrypted export (.corbase-journal)
        r_enc = client.post("/api/journal/export", json={"password": "my-secret-pass"})
        assert r_enc.status_code == 200
        assert r_enc.json()["encrypted"] is True
        assert r_enc.json()["filename"].endswith(".corbase-journal")
        enc_payload = r_enc.json()["payload"]
        assert enc_payload["format"] == "corbase-journal"
        assert "Great contrast session" not in str(enc_payload)

        # Wipe local files to simulate moving to a new machine
        tags_file.unlink()
        entries_file.unlink()

        # Wrong password rejected
        r_wrong = client.post(
            "/api/journal/import",
            json={"payload": enc_payload, "password": "wrong-password", "mode": "replace"},
        )
        assert r_wrong.status_code == 400

        # Correct password restores tags and entries
        r_ok = client.post(
            "/api/journal/import",
            json={"payload": enc_payload, "password": "my-secret-pass", "mode": "replace"},
        )
        assert r_ok.status_code == 200
        restored = r_ok.json()["state"]
        assert restored["entries"]["2026-12-10"]["note"] == "Great contrast session"
        assert any(t["id"] == "ice_bath" for t in restored["tags"])


def test_journal_category_crud_drag_move_and_reassignment(tmp_path):
    cfg = get_settings()
    tags_file = tmp_path / "journal_tags.json"
    entries_file = tmp_path / "journal.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        # 1. Create a custom category
        r_cat = client.post(
            "/api/journal/categories",
            json={"name_en": "Biohacking", "name_ru": "Биохакинг"},
        )
        assert r_cat.status_code == 200
        cat_id = r_cat.json()["category"]["id"]
        assert cat_id == "biohacking"

        # 2. Rename the custom category
        r_ren = client.put(
            f"/api/journal/categories/{cat_id}",
            json={"name_en": "Lab Protocols", "name_ru": "Протоколы"},
        )
        assert r_ren.status_code == 200
        assert r_ren.json()["category"]["name_ru"] == "Протоколы"

        # 3. Drag-and-drop move an existing tag ('sauna') into the category
        r_move = client.put("/api/journal/tags/sauna", json={"category": cat_id})
        assert r_move.status_code == 200
        assert next(t for t in r_move.json()["tags"] if t["id"] == "sauna")["category"] == cat_id

        # 4. Delete category -> move tags into a brand new category created inline
        r_del_new = client.delete(
            f"/api/journal/categories/{cat_id}?new_name_en=Thermal&new_name_ru=%D0%A2%D0%B5%D1%80%D0%BC%D0%B0%D0%BB%D1%8C%D0%BD%D1%8B%D0%B5"
        )
        assert r_del_new.status_code == 200
        b_new = r_del_new.json()
        assert b_new["moved_count"] == 1
        assert b_new["target_category_id"] == "thermal"
        assert next(t for t in b_new["tags"] if t["id"] == "sauna")["category"] == "thermal"

        # 5. Delete category with no target -> tags fall into 'uncategorized'
        r_del_uncat = client.delete("/api/journal/categories/thermal")
        assert r_del_uncat.status_code == 200
        b_uncat = r_del_uncat.json()
        assert b_uncat["target_category_id"] == "uncategorized"
        assert next(t for t in b_uncat["tags"] if t["id"] == "sauna")["category"] == "uncategorized"

        # 6. Deleting 'uncategorized' itself is forbidden
        r_del_sys = client.delete("/api/journal/categories/uncategorized")
        assert r_del_sys.status_code == 400

        # 7. Delete another category -> move tags to an existing category ('recovery')
        r_cat2 = client.post("/api/journal/categories", json={"name_en": "Temp Cat", "name_ru": "Временная"})
        temp_id = r_cat2.json()["category"]["id"]
        client.put("/api/journal/tags/sauna", json={"category": temp_id})
        r_del_ex = client.delete(f"/api/journal/categories/{temp_id}?target_category_id=recovery")
        assert r_del_ex.status_code == 200
        assert next(t for t in r_del_ex.json()["tags"] if t["id"] == "sauna")["category"] == "recovery"

        # 8. Export/import preserves custom categories
        client.post("/api/journal/categories", json={"name_en": "Custom Tab", "name_ru": "Свой раздел"})
        bundle = client.post("/api/journal/export", json={}).json()["payload"]
        assert any(c["id"] == "custom_tab" for c in bundle["categories"])


def test_journal_note_length_limit_16000(tmp_path):
    cfg = get_settings()
    tags_file = tmp_path / "journal_tags.json"
    entries_file = tmp_path / "journal.json"

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        long_note = "a" * 6000
        r_ok = client.put(
            "/api/journal/entries/2026-12-14",
            json={"tags": [], "note": long_note, "share_with_ai": True},
        )
        assert r_ok.status_code == 200
        assert len(r_ok.json()["entry"]["note"]) == 6000

        oversized_note = "b" * 17000
        r_cap = client.put(
            "/api/journal/entries/2026-12-15",
            json={"tags": [], "note": oversized_note, "share_with_ai": True},
        )
        assert r_cap.status_code == 200
        assert len(r_cap.json()["entry"]["note"]) == 16000


def test_journal_ai_tags_respect_language(tmp_path):
    from app.config_store.preferences import save_ui_preferences

    cfg = get_settings()
    day1 = date.today()
    day1_s = day1.isoformat()

    with (
        patch.object(cfg, "config_dir", tmp_path),
        TestClient(app) as client,
    ):
        r1 = client.put(
            f"/api/journal/entries/{day1_s}",
            json={
                "tags": ["illness", "sauna"],
                "note": "Test note",
                "share_with_ai": True,
            },
        )
        assert r1.status_code == 200

        # Explicit lang='ru' in formatter and compact snapshot
        block_ru = format_ai_journal_block(end_day=day1, days=14, lang="ru")
        assert "Болезнь" in block_ru
        assert "Сауна / баня" in block_ru
        assert "Illness" not in block_ru
        assert "Sauna" not in block_ru

        with patch("app.ai.tools.get_summary", return_value={"has_data": True, "as_of": day1_s}):
            snap_ru = build_compact_snapshot(lang="ru")
        assert "Болезнь" in snap_ru
        assert "Illness" not in snap_ru

        # Tool default follows active UI language preference
        save_ui_preferences(lang="ru")
        res_ru = get_journal_entries(days=30)
        assert res_ru["entries"][0]["tags"] == ["Болезнь", "Сауна / баня"]

        save_ui_preferences(lang="en")
        res_en = get_journal_entries(days=30)
        assert res_en["entries"][0]["tags"] == ["Illness", "Sauna"]
