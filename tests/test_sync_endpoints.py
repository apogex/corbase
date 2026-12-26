"""Tests for Downloads & iCloud auto-sync, folder/prefix settings, and ZIP upload."""

from __future__ import annotations

import io
import json
import threading
import time
import uuid
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.db import open_ro_connection, open_writer_connection, refresh_sample_aggregates
from app.ingest.watcher import InboxWatcher
from app.main import app


def _cleanup_test_rows(source_name: str) -> None:
    with open_writer_connection() as conn:
        conn.execute(
            "DELETE FROM health_samples WHERE source_name = ? AND start_at >= '2099-01-01'::timestamptz",
            (source_name,),
        )
        conn.execute("DELETE FROM sleep_segments WHERE source_name = ?", (source_name,))
        conn.execute("DELETE FROM workouts WHERE source_name = ?", (source_name,))
        refresh_sample_aggregates(
            conn,
            datetime(2099, 1, 10, tzinfo=timezone.utc),
            datetime(2099, 1, 25, tzinfo=timezone.utc),
        )
        conn.commit()


def test_ingest_status_fields():
    with TestClient(app) as client:
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        st = client.get("/api/ingest/status")
        assert st.status_code == 200
        body = st.json()
        assert "inbox_mounted" in body
        assert "inbox_display_path" in body
        assert "sync_root_label" in body
        assert "icloud_subfolder" in body
        assert "downloads_mounted" in body
        assert "watch_downloads" in body
        assert "downloads_prefix" in body
        assert "xml_replace_window" in body
        assert "xml_replace_window_days" in body
        assert "xml_file_mounted" in body
        assert "xml_reimport" in body
        assert "watcher_ingesting" in body
        assert "analytics_recompute" in body
        assert set(body["analytics_recompute"].keys()) >= {"running", "pending"}
        assert len(body["recent_logs"]) <= 7
        assert "healthsave_api_key" not in body
        assert "sync_public_url" not in body


def test_prune_ingest_log_keeps_latest_seven():
    from datetime import datetime, timedelta, timezone

    from app.ingest.normalize import prune_ingest_log

    cfg = get_settings()
    base_dt = datetime(2099, 6, 1, 0, 0, tzinfo=timezone.utc)
    prefix = f"prune_test_{uuid.uuid4().hex[:6]}"
    inserted_ids: list[int] = []

    with open_writer_connection(autocommit=False) as conn:
        try:
            for i in range(10):
                ts = base_dt + timedelta(minutes=i)
                row_id = conn.execute(
                    """
                    INSERT INTO ingest_log (filename, sha256, source_kind, status, ingested_at)
                    VALUES (?, ?, 'healthsave', 'success', ?)
                    RETURNING id
                    """,
                    (f"{prefix}_{i}.csv", f"{prefix}_sha_{i}", ts),
                ).fetchone()[0]
                inserted_ids.append(row_id)

            prune_ingest_log(conn, keep=7)

            total_count = conn.execute("SELECT COUNT(*) FROM ingest_log").fetchone()[0]
            assert total_count == 7

            remaining_ids = [
                r[0]
                for r in conn.execute(
                    "SELECT id FROM ingest_log ORDER BY ingested_at DESC, id DESC"
                ).fetchall()
            ]
            assert remaining_ids == list(reversed(inserted_ids[-7:]))
        finally:
            conn.rollback()


def test_upload_zip_archive():
    cfg = get_settings()
    unique_src = f"ZipUpload-{uuid.uuid4().hex[:6]}"
    inner_csv = (
        "Date,Metric,Value,Unit,Source\n"
        f"2099-01-17T07:45:00Z,step_count,420,count,{unique_src}\n"
    ).encode("utf-8")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("export/healthsave_part.csv", inner_csv)
    zip_name = f"test_{uuid.uuid4().hex[:6]}.zip"

    try:
        with TestClient(app) as client:
            with patch.object(
                analytics_scheduler,
                "run_now",
                new=AsyncMock(return_value={"status": "mocked"}),
            ):
                resp = client.post(
                    "/api/ingest/upload",
                    files={"file": (zip_name, buf.getvalue(), "application/zip")},
                )
                assert resp.status_code == 200
                data = resp.json()
                assert data["ingest"]["status"] == "success"
                assert data["ingest"]["files_processed"] == 1
                assert data["ingest"]["rows_inserted"] == 1
    finally:
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename LIKE ?", (f"{zip_name}:%",))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_watcher_deletes_processed_file(tmp_path):
    cfg = get_settings()
    unique_src = f"WatcherDel-{uuid.uuid4().hex[:6]}"
    fname = f"watch_{uuid.uuid4().hex[:8]}.csv"
    sample_file = tmp_path / fname
    sample_file.write_text(
        "Date,Metric,Value,Unit,Source\n"
        f"2099-01-18T08:00:00Z,resting_heart_rate,51,count/min,{unique_src}\n",
        encoding="utf-8",
    )

    trashed_paths: list[Path] = []

    def _fake_trash(p: Path) -> Path:
        trashed_paths.append(p)
        p.unlink(missing_ok=True)
        return p

    try:
        watcher = InboxWatcher()
        with (
            patch.object(cfg, "inbox_dir", tmp_path),
            patch("app.ingest.watcher.move_to_trash", side_effect=_fake_trash),
        ):
            first = watcher.scan_once()
            assert first == []
            assert sample_file.exists()

            second = watcher.scan_once()
            assert len(second) == 1
            assert second[0]["status"] == "success"
            assert second[0]["rows_inserted"] == 1
            assert trashed_paths == [sample_file]
            assert not sample_file.exists()
            assert not (tmp_path / "archive").exists()
    finally:
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (fname,))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_icloud_folder_settings_api_and_sanitization(tmp_path):
    cfg = get_settings()
    device_file = tmp_path / "device.json"
    icloud_root = tmp_path / "icloud"
    icloud_root.mkdir()
    (icloud_root / "Corbase" / "Sync Data").mkdir(parents=True)

    with TestClient(app) as client:
        with (
            patch.object(cfg, "icloud_root_dir", icloud_root),
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(cfg, "downloads_dir", tmp_path / "downloads"),
            patch.object(cfg, "sync_root_label", "Sync Folder"),
        ):
            r_ok = client.put(
                "/api/ingest/settings",
                json={"icloud_subfolder": "iCloud Drive / CustomSync"},
            )
            assert r_ok.status_code == 200
            body = r_ok.json()
            assert body["icloud_subfolder"] == "CustomSync"
            assert body["sync_root_label"] == "Sync Folder"
            assert body["inbox_display_path"] == "Sync Folder/CustomSync"
            assert (icloud_root / "CustomSync").is_dir()
            assert json.loads(device_file.read_text(encoding="utf-8"))["sync"]["icloud_subfolder"] == "CustomSync"

            r_ok2 = client.put(
                "/api/ingest/settings",
                json={"icloud_subfolder": "Sync Folder / NextSync"},
            )
            assert r_ok2.status_code == 200
            assert r_ok2.json()["icloud_subfolder"] == "NextSync"

            with patch.object(cfg, "sync_root_label", "iCloud Drive"):
                r_macos = client.put(
                    "/api/ingest/settings",
                    json={"icloud_subfolder": "iCloud Drive / CustomSync"},
                )
                assert r_macos.status_code == 200
                assert r_macos.json()["sync_root_label"] == "iCloud Drive"
                assert r_macos.json()["inbox_display_path"] == "iCloud Drive/CustomSync"

                st = client.get("/api/ingest/status")
                assert st.status_code == 200
                st_body = st.json()
                assert st_body["icloud_subfolder"] == "CustomSync"
                assert st_body["sync_root_label"] == "iCloud Drive"
                assert st_body["inbox_display_path"] == "iCloud Drive/CustomSync"
                assert "CustomSync" in st_body["available_folders"]
                assert "watcher_ingesting" in st_body

            with patch.object(cfg, "sync_root_label", "Sync"):
                r_pref = client.put(
                    "/api/ingest/settings",
                    json={"icloud_subfolder": "SyncBackup"},
                )
                assert r_pref.status_code == 200
                assert r_pref.json()["icloud_subfolder"] == "SyncBackup"

                r_sep = client.put(
                    "/api/ingest/settings",
                    json={"icloud_subfolder": "Sync / Backup"},
                )
                assert r_sep.status_code == 200
                assert r_sep.json()["icloud_subfolder"] == "Backup"

            for bad in ("../etc", "", ".hidden"):
                r_bad = client.put("/api/ingest/settings", json={"icloud_subfolder": bad})
                assert r_bad.status_code == 400


def test_active_inbox_fallback_and_samefile_dedup(tmp_path):
    import app.ingest.sync_config as sync_cfg_mod

    cfg = get_settings()
    shared_inbox = tmp_path / "shared_inbox"
    shared_inbox.mkdir()
    other_root = tmp_path / "other_root"
    other_root.mkdir()
    sync_file = tmp_path / "sync.json"

    with (
        patch.object(sync_cfg_mod, "_DEFAULT_INBOX_DIR", shared_inbox),
        patch.object(cfg, "inbox_dir", shared_inbox),
        patch.object(cfg, "icloud_root_dir", shared_inbox),
        patch.object(cfg, "config_dir", tmp_path),
    ):
        assert sync_cfg_mod.get_active_inbox_dir() == shared_inbox
        (shared_inbox / "Corbase" / "Sync Data").mkdir(parents=True)
        assert sync_cfg_mod.get_active_inbox_dir() == shared_inbox / "Corbase" / "Sync Data"

    with (
        patch.object(sync_cfg_mod, "_DEFAULT_INBOX_DIR", shared_inbox),
        patch.object(cfg, "inbox_dir", shared_inbox),
        patch.object(cfg, "icloud_root_dir", other_root),
        patch.object(cfg, "config_dir", tmp_path),
    ):
        assert sync_cfg_mod.get_active_inbox_dir() == other_root / "Corbase" / "Sync Data"

    dl_alias = tmp_path / "dl_alias"
    dl_alias.mkdir()
    hs_file = shared_inbox / "healthsave_samefile.csv"
    hs_file.write_text("Date,Metric,Value,Unit,Source\n", encoding="utf-8")
    watcher = InboxWatcher()
    with (
        patch.object(cfg, "inbox_dir", shared_inbox),
        patch.object(cfg, "downloads_dir", dl_alias),
        patch.object(cfg, "config_dir", tmp_path),
        patch("app.ingest.watcher.os.path.samefile", return_value=True),
        patch("app.ingest.watcher.ingest_csv_bytes", return_value={"status": "skipped"}) as mock_ingest,
        patch("app.ingest.watcher.move_to_trash", side_effect=lambda p: p.unlink(missing_ok=True)),
    ):
        results = watcher.scan_once(force_immediate=True)
        assert len(results) == 1
        assert mock_ingest.call_count == 1


def test_downloads_watcher_filters_prefix_and_preserves_other_files(tmp_path):
    cfg = get_settings()
    dl_dir = tmp_path / "downloads"
    icloud_dir = tmp_path / "icloud"
    dl_dir.mkdir()
    icloud_dir.mkdir()
    sync_file = tmp_path / "sync.json"

    unique_src = f"DlWatch-{uuid.uuid4().hex[:6]}"
    hs_name = f"healthsave_export_{uuid.uuid4().hex[:8]}.csv"
    hs_file = dl_dir / hs_name
    other_file = dl_dir / "other_file.csv"

    hs_file.write_text(
        "Date,Metric,Value,Unit,Source\n"
        f"2099-01-21T08:00:00Z,resting_heart_rate,52,count/min,{unique_src}\n",
        encoding="utf-8",
    )
    other_file.write_text("Date,Metric,Value\n2099-01-21,steps,1\n", encoding="utf-8")

    try:
        with (
            patch.object(cfg, "downloads_dir", dl_dir),
            patch.object(cfg, "icloud_root_dir", icloud_dir),
            patch.object(cfg, "config_dir", tmp_path),
            patch("app.ingest.watcher.move_to_trash", side_effect=lambda p: p.unlink(missing_ok=True)),
        ):
            watcher = InboxWatcher()
            first = watcher.scan_once()
            assert first == []
            assert hs_file.exists()
            assert other_file.exists()

            second = watcher.scan_once()
            assert len(second) == 1
            assert second[0]["status"] == "success"
            assert second[0]["rows_inserted"] == 1
            assert not hs_file.exists()
            assert other_file.exists()

            with open_ro_connection() as conn:
                log_row = conn.execute(
                    "SELECT source_kind FROM ingest_log WHERE filename = ?",
                    (hs_name,),
                ).fetchone()
                assert log_row is not None
                assert log_row[0] == "downloads"

            with TestClient(app) as client:
                r_bad_prefix = client.put("/api/ingest/settings", json={"downloads_prefix": "ab"})
                assert r_bad_prefix.status_code == 400

                r_pause = client.put("/api/ingest/settings", json={"watch_downloads": False})
                assert r_pause.status_code == 200
                assert r_pause.json()["watch_downloads"] is False

                st = client.get("/api/ingest/status").json()
                assert st["watch_downloads"] is False
                assert st["downloads_prefix"] == "corbase-"
                assert "has_corbase_sync_import" in st
                assert "legacy_healthsave_active" in st
                assert "has_any_import" in st
                assert "corbase_ios_last_sync_at" in st
    finally:
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (hs_name,))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_corbase_sync_status_from_duckdb_and_legacy_healthsave_flag(tmp_path):
    from datetime import datetime, timedelta, timezone
    from app.ingest.sync_config import load_sync_settings

    cfg = get_settings()
    now = datetime.now(timezone.utc)
    hs_name = "test_legacy_hs_status_1.csv"
    cb_name = "corbase-20261225-090000.zip"
    old_cb_ts = (now - timedelta(days=5)).isoformat()
    recent_hs_ts = (now - timedelta(days=1)).isoformat()
    newer_cb_ts = now.isoformat()

    with patch.object(cfg, "config_dir", tmp_path):
        assert cfg.default_downloads_prefix == "corbase-"
        assert load_sync_settings()["downloads_prefix"] == "corbase-"

        # Seed a recent HealthSave import log -> legacy_healthsave_active True
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename IN (?, ?)", (hs_name, cb_name))
            conn.execute(
                """
                INSERT INTO ingest_log (sha256, filename, source_kind, rows_read, rows_inserted, workouts_upserted, status, ingested_at)
                VALUES (?, ?, 'healthsave', 10, 10, 0, 'success', ?)
                """,
                ("sha_hs_test_legacy", hs_name, recent_hs_ts),
            )
            conn.commit()

        try:
            with TestClient(app) as client:
                st1 = client.get("/api/ingest/status").json()
                assert st1["legacy_healthsave_active"] is True
                assert st1["has_any_import"] is True

                # Older Corbase Sync import in DuckDB must not clear newer HealthSave flag
                with open_writer_connection() as conn:
                    conn.execute(
                        """
                        INSERT INTO ingest_log (sha256, filename, source_kind, rows_read, rows_inserted, workouts_upserted, status, ingested_at)
                        VALUES (?, ?, 'corbase_ios', 5, 5, 0, 'success', ?)
                        """,
                        ("sha_cb_old", cb_name, old_cb_ts),
                    )
                    conn.commit()
                st2 = client.get("/api/ingest/status").json()
                assert st2["has_corbase_sync_import"] is True
                assert st2["legacy_healthsave_active"] is True

                # Newer Corbase Sync import clears legacy flag and NEVER writes timestamp into device.json
                with open_writer_connection() as conn:
                    conn.execute(
                        """
                        INSERT INTO ingest_log (sha256, filename, source_kind, rows_read, rows_inserted, workouts_upserted, status, ingested_at)
                        VALUES (?, ?, 'corbase_ios', 5, 5, 0, 'success', ?)
                        """,
                        ("sha_cb_new", cb_name, newer_cb_ts),
                    )
                    conn.commit()
                st3 = client.get("/api/ingest/status").json()
                assert st3["has_corbase_sync_import"] is True
                assert st3["legacy_healthsave_active"] is False
                assert st3["corbase_ios_last_sync_at"] is not None
                r_put = client.put("/api/ingest/settings", json={"watch_downloads": True})
                assert r_put.status_code == 200
                assert "corbase_ios_last_sync_at" not in load_sync_settings()
        finally:
            with open_writer_connection() as conn:
                conn.execute("DELETE FROM ingest_log WHERE filename IN (?, ?)", (hs_name, cb_name))
                conn.commit()


def test_xml_replace_window_settings_and_missing_reimport(tmp_path):
    cfg = get_settings()
    sync_file = tmp_path / "sync.json"
    missing_xml = tmp_path / "does_not_exist.xml"

    with TestClient(app) as client:
        with (
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(cfg, "export_xml_path", missing_xml),
        ):
            r_ok = client.put(
                "/api/ingest/settings",
                json={"xml_replace_window": True, "xml_replace_window_days": 180},
            )
            assert r_ok.status_code == 200
            body = r_ok.json()
            assert body["xml_replace_window"] is True
            assert body["xml_replace_window_days"] == 180

            st = client.get("/api/ingest/status").json()
            assert st["xml_replace_window"] is True
            assert st["xml_replace_window_days"] == 180
            assert st["xml_file_mounted"] is False

            for bad_days in (-1, 3, 5000):
                r_bad = client.put("/api/ingest/settings", json={"xml_replace_window_days": bad_days})
                assert r_bad.status_code == 400

            r_reimp = client.post("/api/ingest/reimport-xml", json={})
            assert r_reimp.status_code == 404


def _wait_xml_idle(client: TestClient, timeout_s: float = 3.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        st = client.get("/api/ingest/status").json()["xml_reimport"]
        if not st["running"]:
            return st
        time.sleep(0.02)
    raise AssertionError("Timed out waiting for background XML import to finish")


def test_upload_xml_streams_and_cleans_up():
    import app.routers.ingest as ingest_router

    xml_payload = b'<?xml version="1.0" encoding="UTF-8"?><HealthData locale="en_US"></HealthData>'
    captured: dict = {}
    done_evt = threading.Event()

    def fake_import_xml(xml_path, force=False, replace_window_days=None, display_filename=None):
        p = Path(xml_path)
        captured["xml_bytes"] = p.read_bytes()
        captured["tmp_dir"] = p.parent
        captured["force"] = force
        captured["replace_window_days"] = replace_window_days
        captured["display_filename"] = display_filename
        done_evt.set()
        return {"status": "success", "rows_read": 0, "rows_inserted": 0, "workouts_upserted": 0}

    with TestClient(app) as client:
        with (
            patch.object(ingest_router, "import_xml", side_effect=fake_import_xml),
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
        ):
            resp = client.post(
                "/api/ingest/upload",
                files={"file": ("export.xml", xml_payload, "text/xml")},
                data={"replace_window": "true", "replace_window_days": "90"},
            )
            assert resp.status_code == 200
            body = resp.json()["ingest"]
            assert body["status"] == "started"
            assert body["kind"] == "xml"
            assert body["filename"] == "export.xml"
            assert body["replace_window_days"] == 90

            assert done_evt.wait(timeout=3.0)
            st = _wait_xml_idle(client)
            assert st["last_error"] is None
            assert st["last_result"]["status"] == "success"

    assert captured["xml_bytes"] == xml_payload
    assert captured["force"] is True
    assert captured["replace_window_days"] == 90
    assert captured["display_filename"] == "export.xml"
    assert not captured["tmp_dir"].exists()


def test_upload_apple_health_export_zip_prefers_export_xml():
    import app.routers.ingest as ingest_router

    export_xml = b'<?xml version="1.0"?><HealthData><Record type="HKQuantityTypeIdentifierStepCount"/></HealthData>'
    cda_xml = b'<?xml version="1.0"?><ClinicalDocument/>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("apple_health_export/export_cda.xml", cda_xml)
        zf.writestr("apple_health_export/export.xml", export_xml)

    captured: dict = {}
    done_evt = threading.Event()

    def fake_import_xml(xml_path, force=False, replace_window_days=None, display_filename=None):
        p = Path(xml_path)
        captured["xml_bytes"] = p.read_bytes()
        captured["tmp_dir"] = p.parent
        captured["replace_window_days"] = replace_window_days
        captured["display_filename"] = display_filename
        done_evt.set()
        return {"status": "success", "rows_read": 1, "rows_inserted": 0, "workouts_upserted": 0}

    with TestClient(app) as client:
        with (
            patch.object(ingest_router, "import_xml", side_effect=fake_import_xml),
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
        ):
            resp = client.post(
                "/api/ingest/upload",
                files={"file": ("export.zip", buf.getvalue(), "application/zip")},
                data={"replace_window": "false", "replace_window_days": "90"},
            )
            assert resp.status_code == 200
            body = resp.json()["ingest"]
            assert body["status"] == "started"
            assert body["kind"] == "xml"
            assert body["filename"] == "export.zip:apple_health_export/export.xml"
            assert body["replace_window_days"] is None

            assert done_evt.wait(timeout=3.0)
            st = _wait_xml_idle(client)
            assert st["last_error"] is None

    assert captured["xml_bytes"] == export_xml
    assert captured["replace_window_days"] is None
    assert captured["display_filename"] == "export.zip:apple_health_export/export.xml"
    assert not captured["tmp_dir"].exists()


def test_upload_apple_health_export_zip_ignores_ecg_csvs():
    import app.routers.ingest as ingest_router

    export_xml = b'<?xml version="1.0"?><HealthData><Record type="HKQuantityTypeIdentifierStepCount"/></HealthData>'
    cda_xml = b'<?xml version="1.0"?><ClinicalDocument/>'
    ecg_csv = (
        b"Name,John Doe\n"
        b"Date of Birth,1990-01-01\n"
        b"Recorded Date,2026-12-01 08:00:00 +0100\n"
        b"Classification,Sinus Rhythm\n"
        b"Sample Rate,512 Hz\n"
        b"0.12\n0.15\n"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("apple_health_export/electrocardiograms/ecg_2026-12-01.csv", ecg_csv)
        zf.writestr("apple_health_export/export_cda.xml", cda_xml)
        zf.writestr("apple_health_export/export.xml", export_xml)

    captured: dict = {}
    done_evt = threading.Event()

    def fake_import_xml(xml_path, force=False, replace_window_days=None, display_filename=None):
        p = Path(xml_path)
        captured["xml_bytes"] = p.read_bytes()
        captured["tmp_dir"] = p.parent
        done_evt.set()
        return {"status": "success", "rows_read": 1, "rows_inserted": 0, "workouts_upserted": 0}

    with TestClient(app) as client:
        with (
            patch.object(ingest_router, "import_xml", side_effect=fake_import_xml),
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
        ):
            resp = client.post(
                "/api/ingest/upload",
                files={"file": ("export.zip", buf.getvalue(), "application/zip")},
            )
            assert resp.status_code == 200
            body = resp.json()["ingest"]
            assert body["status"] == "started"
            assert body["kind"] == "xml"
            assert body["filename"] == "export.zip:apple_health_export/export.xml"

            assert done_evt.wait(timeout=3.0)
            st = _wait_xml_idle(client)
            assert st["last_error"] is None

    assert captured["xml_bytes"] == export_xml
    assert not captured["tmp_dir"].exists()


def test_upload_rejects_unsupported_and_empty_zip():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("readme.txt", b"hello")

    with TestClient(app) as client:
        r_ext = client.post(
            "/api/ingest/upload",
            files={"file": ("notes.txt", b"plain text", "text/plain")},
        )
        assert r_ext.status_code == 400

        r_json = client.post(
            "/api/ingest/upload",
            files={"file": ("legacy.json", b"[]", "application/json")},
        )
        assert r_json.status_code == 400

        r_zip = client.post(
            "/api/ingest/upload",
            files={"file": ("empty_export.zip", buf.getvalue(), "application/zip")},
        )
        assert r_zip.status_code == 400


def test_manual_scan_immediate_and_reports_unsupported_json(tmp_path):
    from app.ingest.watcher import watcher as global_watcher

    cfg = get_settings()
    inbox_dir = tmp_path / "inbox"
    downloads_dir = tmp_path / "downloads"
    inbox_dir.mkdir()
    downloads_dir.mkdir()

    json_file = inbox_dir / "healthsave_export_test.json"
    json_file.write_text("[]", encoding="utf-8")

    unique_src = f"ManualScan-{uuid.uuid4().hex[:6]}"
    hs_name = f"healthsave_{uuid.uuid4().hex[:6]}.csv"
    hs_file = downloads_dir / hs_name
    hs_file.write_text(
        "Date,Metric,Value,Unit,Source\n"
        f"2099-01-19T08:30:00Z,step_count,321,count,{unique_src}\n",
        encoding="utf-8",
    )

    try:
        global_watcher.reset_cache()
        with (
            patch.object(cfg, "inbox_dir", inbox_dir),
            patch.object(cfg, "downloads_dir", downloads_dir),
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
            TestClient(app) as client,
        ):
            r_scan = client.post("/api/ingest/scan")
            assert r_scan.status_code == 200
            body = r_scan.json()
            assert body["files_processed"] == 1
            assert body["rows_inserted"] == 1
            assert not hs_file.exists()
            assert json_file.exists()
            assert any(item["filename"] == json_file.name for item in body["ignored_files"])

            st = client.get("/api/ingest/status").json()
            assert any(item["filename"] == json_file.name for item in st["ignored_files"])
    finally:
        global_watcher.reset_cache()
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (hs_name,))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_upload_export_path_csv_zip_and_preserves_source(tmp_path):
    """POST /api/ingest/upload-path imports CSV, CSV-in-ZIP, and XML-in-ZIP without deleting source files."""
    import zipfile

    unique_src = f"PathDrop-{uuid.uuid4().hex[:6]}"
    csv_name = f"drop_{uuid.uuid4().hex[:6]}.csv"
    csv_path = tmp_path / csv_name
    csv_content = (
        "Date,Metric,Value,Unit,Source\n"
        f"2099-02-01T08:30:00Z,step_count,555,count,{unique_src}\n"
    )
    csv_path.write_text(csv_content, encoding="utf-8")

    zip_csv_name = f"drop_hs_{uuid.uuid4().hex[:6]}.zip"
    zip_csv_path = tmp_path / zip_csv_name
    with zipfile.ZipFile(zip_csv_path, "w") as zf:
        zf.writestr(
            "daily.csv",
            "Date,Metric,Value,Unit,Source\n"
            f"2099-02-02T08:30:00Z,step_count,666,count,{unique_src}\n",
        )

    zip_xml_name = f"drop_ah_{uuid.uuid4().hex[:6]}.zip"
    zip_xml_path = tmp_path / zip_xml_name
    with zipfile.ZipFile(zip_xml_path, "w") as zf:
        zf.writestr("apple_health_export/export.xml", "<HealthData locale='en_US'></HealthData>")

    txt_path = tmp_path / "notes.txt"
    txt_path.write_text("hello", encoding="utf-8")

    mock_xml_result = {"status": "success", "rows_inserted": 0}
    try:
        with (
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
            patch("app.routers.ingest.import_xml", return_value=mock_xml_result) as mock_imp,
            TestClient(app) as client,
        ):
            r_missing = client.post("/api/ingest/upload-path", json={"path": str(tmp_path / "missing.zip")})
            assert r_missing.status_code == 404

            r_bad_ext = client.post("/api/ingest/upload-path", json={"path": str(txt_path)})
            assert r_bad_ext.status_code == 400

            r_csv = client.post("/api/ingest/upload-path", json={"path": str(csv_path)})
            assert r_csv.status_code == 200
            assert r_csv.json()["ingest"]["status"] == "success"
            assert r_csv.json()["ingest"]["rows_inserted"] == 1
            assert csv_path.exists()

            r_zip_csv = client.post("/api/ingest/upload-path", json={"path": str(zip_csv_path)})
            assert r_zip_csv.status_code == 200
            assert r_zip_csv.json()["ingest"]["status"] == "success"
            assert r_zip_csv.json()["ingest"]["rows_inserted"] == 1
            assert zip_csv_path.exists()

            r_zip_xml = client.post("/api/ingest/upload-path", json={"path": str(zip_xml_path)})
            assert r_zip_xml.status_code == 200
            assert r_zip_xml.json()["ingest"]["status"] == "started"
            assert r_zip_xml.json()["ingest"]["kind"] == "xml"

            # Wait briefly for background XML task dispatched inside the TestClient loop
            import time
            for _ in range(50):
                st_xml = client.get("/api/ingest/status").json()["xml_reimport"]
                if not st_xml.get("running"):
                    break
                time.sleep(0.05)

            assert mock_imp.called
            assert zip_xml_path.exists(), "Original user ZIP must NEVER be deleted!"
    finally:
        with open_writer_connection() as conn:
            conn.execute(
                "DELETE FROM ingest_log WHERE filename = ? OR filename LIKE ?",
                (csv_name, f"{zip_csv_name}:%"),
            )
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_v2_independent_sync_channels_defaults_and_legacy_migration(tmp_path: Path):
    from app.config_store import migrate_configs_v1_to_v2
    from app.ingest import sync_config as sync_cfg_mod

    cfg = get_settings()
    sync_file = tmp_path / "sync.json"
    icloud_root = tmp_path / "icloud"
    cb_icloud = tmp_path / "corbase-sync"
    custom_dir = tmp_path / "custom-sync"
    dl_dir = tmp_path / "downloads"
    for d in (icloud_root, cb_icloud, custom_dir, dl_dir):
        d.mkdir(parents=True)

    src_cf = f"CustomSync-{uuid.uuid4().hex[:6]}"
    src_hs = f"HsLegacy-{uuid.uuid4().hex[:6]}"
    cf_csv = f"cf_{uuid.uuid4().hex[:6]}.csv"
    hs_csv = f"healthsave_{uuid.uuid4().hex[:6]}.csv"
    (custom_dir / cf_csv).write_text(
        f"Date,Metric,Value,Unit,Source\n2099-02-05T08:00:00Z,step_count,111,count,{src_cf}\n",
        encoding="utf-8",
    )
    (dl_dir / hs_csv).write_text(
        f"Date,Metric,Value,Unit,Source\n2099-02-05T08:05:00Z,step_count,222,count,{src_hs}\n",
        encoding="utf-8",
    )

    try:
        with (
            patch.object(cfg, "config_dir", tmp_path),
            patch.object(cfg, "icloud_root_dir", icloud_root),
            patch.object(cfg, "corbase_icloud_dir", cb_icloud),
            patch.object(cfg, "downloads_dir", dl_dir),
            patch("app.ingest.watcher.move_to_trash", side_effect=lambda p: p.unlink(missing_ok=True)),
        ):
            # 1. Clean-install defaults: only Downloads ON
            defaults = sync_cfg_mod.load_sync_settings()
            assert defaults["watch_downloads"] is True
            assert defaults["watch_icloud"] is False
            assert defaults["watch_custom_folder"] is False
            assert defaults["custom_sync_path"] == ""
            assert defaults["downloads_prefix"] == "corbase-"

            # 2. Legacy sync.json with non-existent icloud_subfolder does NOT migrate,
            # and legacy downloads_prefix="healthsave" silently normalizes to "corbase-"
            sync_file.write_text(
                json.dumps(
                    {
                        "icloud_subfolder": "Corbase/Sync Data",
                        "watch_downloads": True,
                        "downloads_prefix": "healthsave",
                    }
                ),
                encoding="utf-8",
            )
            migrate_configs_v1_to_v2(overwrite_v2=True)
            no_mig = sync_cfg_mod.load_sync_settings()
            assert no_mig["watch_custom_folder"] is False
            assert no_mig["custom_sync_path"] == ""
            assert no_mig["downloads_prefix"] == "corbase-"

            # 3. Legacy sync.json with existing icloud_subfolder silently migrates to custom_sync_path
            legacy_dir = icloud_root / "Corbase" / "Sync Data"
            legacy_dir.mkdir(parents=True)
            sync_file.write_text(
                json.dumps(
                    {
                        "icloud_subfolder": "Corbase/Sync Data",
                        "watch_downloads": True,
                        "downloads_prefix": "healthsave",
                    }
                ),
                encoding="utf-8",
            )
            migrate_configs_v1_to_v2(overwrite_v2=True)
            mig = sync_cfg_mod.load_sync_settings()
            assert mig["watch_custom_folder"] is True
            assert mig["custom_sync_path"] == str(legacy_dir.resolve())

            # 4. API toggles custom_folder + downloads independently & HealthSave fallback still works
            with TestClient(app) as client:
                r = client.put(
                    "/api/ingest/settings",
                    json={
                        "watch_icloud": False,
                        "watch_custom_folder": True,
                        "custom_sync_path": str(custom_dir),
                        "watch_downloads": False,
                        "downloads_prefix": "corbase-",
                    },
                )
                assert r.status_code == 200
                body = r.json()
                assert body["watch_icloud"] is False
                assert body["watch_custom_folder"] is True
                assert body["custom_sync_path"] == str(custom_dir.resolve())
                assert body["watch_downloads"] is False

                # Custom folder file is ingested on immediate scan, Downloads HealthSave file waits because watch_downloads=False
                w = InboxWatcher()
                res_cf = w.scan_once(force_immediate=True)
                assert any(x.get("filename") == cf_csv and x.get("status") == "success" for x in res_cf)
                assert not (custom_dir / cf_csv).exists()
                assert (dl_dir / hs_csv).exists()

                # Turn Downloads ON -> HealthSave fallback in ~/Downloads is still ingested
                r2 = client.put("/api/ingest/settings", json={"watch_downloads": True})
                assert r2.status_code == 200
                res = w.scan_once(force_immediate=True)
                assert any(x.get("filename") == hs_csv and x.get("status") == "success" for x in res)
                assert not (dl_dir / hs_csv).exists()
    finally:
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename IN (?, ?)", (cf_csv, hs_csv))
            conn.commit()
        _cleanup_test_rows(src_cf)
        _cleanup_test_rows(src_hs)
