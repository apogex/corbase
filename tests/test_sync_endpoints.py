"""Tests for Downloads & iCloud auto-sync, folder/prefix settings, and ZIP upload."""

from __future__ import annotations

import io
import json
import threading
import time
import uuid
import zipfile
from pathlib import Path
from unittest.mock import AsyncMock, patch

import psycopg
from fastapi.testclient import TestClient

from app.analytics.scheduler import analytics_scheduler
from app.config import get_settings
from app.ingest.watcher import InboxWatcher
from app.main import app


def _cleanup_test_rows(source_name: str) -> None:
    cfg = get_settings()
    with psycopg.connect(cfg.database_writer_url) as conn:
        conn.execute(
            "DELETE FROM health_samples WHERE source_name = %s AND start_at >= '2099-01-01'::timestamptz",
            (source_name,),
        )
        conn.execute("DELETE FROM sleep_segments WHERE source_name = %s", (source_name,))
        conn.execute("DELETE FROM workouts WHERE source_name = %s", (source_name,))
        conn.commit()
    with psycopg.connect(cfg.database_admin_url, autocommit=True) as aconn:
        aconn.execute(
            "CALL refresh_continuous_aggregate('samples_daily', '2099-01-10'::timestamptz, '2099-01-25'::timestamptz);"
        )
        aconn.execute(
            "CALL refresh_continuous_aggregate('samples_hourly', '2099-01-10'::timestamptz, '2099-01-25'::timestamptz);"
        )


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
        assert "healthsave_api_key" not in body
        assert "sync_public_url" not in body


def test_upload_zip_archive():
    cfg = get_settings()
    unique_src = f"ZipUpload-{uuid.uuid4().hex[:6]}"
    inner_json = json.dumps(
        [
            {
                "date": "2099-01-17T07:45:00Z",
                "metric": "step_count",
                "value": 420,
                "unit": "count",
                "source": unique_src,
            }
        ]
    ).encode("utf-8")

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("export/healthsave_part.json", inner_json)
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
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename LIKE %s", (f"{zip_name}:%",))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_watcher_deletes_processed_file(tmp_path):
    cfg = get_settings()
    unique_src = f"WatcherDel-{uuid.uuid4().hex[:6]}"
    fname = f"watch_{uuid.uuid4().hex[:8]}.json"
    sample_file = tmp_path / fname
    sample_file.write_text(
        json.dumps(
            [
                {
                    "date": "2099-01-18T08:00:00Z",
                    "metric": "resting_heart_rate",
                    "value": 51,
                    "unit": "count/min",
                    "source": unique_src,
                }
            ]
        ),
        encoding="utf-8",
    )

    try:
        watcher = InboxWatcher()
        with patch.object(cfg, "inbox_dir", tmp_path):
            first = watcher.scan_once()
            assert first == []
            assert sample_file.exists()

            second = watcher.scan_once()
            assert len(second) == 1
            assert second[0]["status"] == "success"
            assert second[0]["rows_inserted"] == 1
            assert not sample_file.exists()
            assert not (tmp_path / "archive").exists()
    finally:
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = %s", (fname,))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_icloud_folder_settings_api_and_sanitization(tmp_path):
    cfg = get_settings()
    sync_file = tmp_path / "sync.json"
    icloud_root = tmp_path / "icloud"
    icloud_root.mkdir()
    (icloud_root / "HealthSync").mkdir()

    with TestClient(app) as client:
        with (
            patch.object(cfg, "icloud_root_dir", icloud_root),
            patch.object(cfg, "sync_config_path", sync_file),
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
            assert body["inbox_display_path"] == "Sync Folder / CustomSync"
            assert (icloud_root / "CustomSync").is_dir()
            assert json.loads(sync_file.read_text(encoding="utf-8"))["icloud_subfolder"] == "CustomSync"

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
                assert r_macos.json()["inbox_display_path"] == "iCloud Drive / CustomSync"

                st = client.get("/api/ingest/status")
                assert st.status_code == 200
                st_body = st.json()
                assert st_body["icloud_subfolder"] == "CustomSync"
                assert st_body["sync_root_label"] == "iCloud Drive"
                assert st_body["inbox_display_path"] == "iCloud Drive / CustomSync"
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
        patch.object(cfg, "sync_config_path", sync_file),
    ):
        assert sync_cfg_mod.get_active_inbox_dir() == shared_inbox
        (shared_inbox / "HealthSync").mkdir()
        assert sync_cfg_mod.get_active_inbox_dir() == shared_inbox / "HealthSync"

    with (
        patch.object(sync_cfg_mod, "_DEFAULT_INBOX_DIR", shared_inbox),
        patch.object(cfg, "inbox_dir", shared_inbox),
        patch.object(cfg, "icloud_root_dir", other_root),
        patch.object(cfg, "sync_config_path", sync_file),
    ):
        assert sync_cfg_mod.get_active_inbox_dir() == other_root / "HealthSync"

    dl_alias = tmp_path / "dl_alias"
    dl_alias.mkdir()
    hs_file = shared_inbox / "healthsave_samefile.json"
    hs_file.write_text("[]", encoding="utf-8")
    watcher = InboxWatcher()
    with (
        patch.object(cfg, "inbox_dir", shared_inbox),
        patch.object(cfg, "downloads_dir", dl_alias),
        patch.object(cfg, "sync_config_path", sync_file),
        patch("app.ingest.watcher.os.path.samefile", return_value=True),
        patch("app.ingest.watcher.ingest_json_bytes", return_value={"status": "skipped"}) as mock_ingest,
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
    hs_name = f"healthsave_export_{uuid.uuid4().hex[:8]}.json"
    hs_file = dl_dir / hs_name
    other_file = dl_dir / "other_file.json"

    hs_file.write_text(
        json.dumps(
            [
                {
                    "date": "2099-01-21T08:00:00Z",
                    "metric": "resting_heart_rate",
                    "value": 52,
                    "unit": "count/min",
                    "source": unique_src,
                }
            ]
        ),
        encoding="utf-8",
    )
    other_file.write_text('{"unrelated": true}', encoding="utf-8")

    try:
        with (
            patch.object(cfg, "downloads_dir", dl_dir),
            patch.object(cfg, "icloud_root_dir", icloud_dir),
            patch.object(cfg, "sync_config_path", sync_file),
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

            with psycopg.connect(cfg.database_ro_url) as conn:
                log_row = conn.execute(
                    "SELECT source_kind FROM ingest_log WHERE filename = %s",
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
                assert st["downloads_prefix"] == "healthsave"
    finally:
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = %s", (hs_name,))
            conn.commit()
        _cleanup_test_rows(unique_src)


def test_xml_replace_window_settings_and_missing_reimport(tmp_path):
    cfg = get_settings()
    sync_file = tmp_path / "sync.json"
    missing_xml = tmp_path / "does_not_exist.xml"

    with TestClient(app) as client:
        with (
            patch.object(cfg, "sync_config_path", sync_file),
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

        r_zip = client.post(
            "/api/ingest/upload",
            files={"file": ("empty_export.zip", buf.getvalue(), "application/zip")},
        )
        assert r_zip.status_code == 400


def test_manual_scan_immediate_and_reports_unsupported_csv(tmp_path):
    from app.ingest.watcher import watcher as global_watcher

    cfg = get_settings()
    inbox_dir = tmp_path / "inbox"
    downloads_dir = tmp_path / "downloads"
    inbox_dir.mkdir()
    downloads_dir.mkdir()

    csv_file = inbox_dir / "healthsave_export_test.csv"
    csv_file.write_text("date,metric,value\n2099-01-19,step_count,100\n", encoding="utf-8")

    unique_src = f"ManualScan-{uuid.uuid4().hex[:6]}"
    hs_name = f"healthsave_{uuid.uuid4().hex[:6]}.json"
    hs_file = downloads_dir / hs_name
    hs_file.write_text(
        json.dumps(
            [
                {
                    "date": "2099-01-19T08:30:00Z",
                    "metric": "step_count",
                    "value": 321,
                    "unit": "count",
                    "source": unique_src,
                }
            ]
        ),
        encoding="utf-8",
    )

    try:
        global_watcher.reset_cache()
        with (
            patch.object(cfg, "inbox_dir", inbox_dir),
            patch.object(cfg, "downloads_dir", downloads_dir),
            patch.object(cfg, "sync_config_path", tmp_path / "sync.json"),
            patch.object(analytics_scheduler, "run_now", new=AsyncMock(return_value={"status": "mocked"})),
            TestClient(app) as client,
        ):
            r_scan = client.post("/api/ingest/scan")
            assert r_scan.status_code == 200
            body = r_scan.json()
            assert body["files_processed"] == 1
            assert body["rows_inserted"] == 1
            assert not hs_file.exists()
            assert csv_file.exists()
            assert any(item["filename"] == csv_file.name for item in body["ignored_files"])

            st = client.get("/api/ingest/status").json()
            assert any(item["filename"] == csv_file.name for item in st["ignored_files"])
    finally:
        global_watcher.reset_cache()
        with psycopg.connect(cfg.database_writer_url) as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = %s", (hs_name,))
            conn.commit()
        _cleanup_test_rows(unique_src)
