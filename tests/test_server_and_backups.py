"""Tests for standalone server.py (ephemeral port, X-Corbase-Token, streaming, CHECKPOINT shutdown) and DuckDB backups."""

from __future__ import annotations

import asyncio
import io
import json
import os
import re
import signal
import socket
import stat
import subprocess
import sys
import threading
import time
import uuid
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import duckdb
import httpx
import uvicorn
from fastapi.testclient import TestClient

import pytest
from app.backup import create_backup, list_backups
from app.config import get_settings
from app.db import open_ro_connection, open_writer_connection
from app.main import app
from app.server import CorbaseServer


def _make_static_bundle(root: Path) -> Path:
    dist = root / "dist"
    (dist / "assets").mkdir(parents=True, exist_ok=True)
    (dist / "index.html").write_text("<html><body>OK</body></html>", encoding="utf-8")
    (dist / "assets" / "app.js").write_text("console.log(1);", encoding="utf-8")
    return dist


def test_server_subprocess_random_port_token_upload_and_checkpoint_shutdown(tmp_path: Path):
    data_dir = tmp_path / "server_data"
    static_dir = _make_static_bundle(tmp_path)
    token = f"tok_{uuid.uuid4().hex}"
    backend_dir = Path(__file__).resolve().parents[1] / "backend"

    env = dict(os.environ)
    env["PYTHONPATH"] = str(backend_dir)
    env["CORBASE_DATA_DIR"] = str(data_dir)
    env["CORBASE_STATIC_DIR"] = str(static_dir)
    env["CORBASE_TOKEN"] = token
    env["USER_TZ"] = "UTC"

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "app.server",
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--log-level",
            "warning",
            "--no-access-log",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
        cwd=str(tmp_path),
    )

    port = None
    try:
        assert proc.stdout is not None
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            line = proc.stdout.readline()
            if not line:
                if proc.poll() is not None:
                    err_out = proc.stderr.read() if proc.stderr else ""
                    raise AssertionError(f"Server exited early ({proc.returncode}): {err_out}")
                continue
            m = re.match(r"^CORBASE_READY port=(\d+)\s*$", line.strip())
            if m:
                port = int(m.group(1))
                break

        assert port is not None and port > 0
        base_url = f"http://127.0.0.1:{port}"

        with httpx.Client(base_url=base_url, timeout=15.0) as client:
            # Static SPA available without token
            r_root = client.get("/")
            assert r_root.status_code == 200
            assert "OK" in r_root.text
            assert "x-frame-options" not in {k.lower(): v for k, v in r_root.headers.items()}

            # /api/* blocked without or with invalid X-Corbase-Token
            assert client.get("/api/health").status_code == 401
            assert client.get("/api/health", headers={"X-Corbase-Token": "bad"}).status_code == 401

            # CORS preflight allows X-Corbase-Token
            r_opt = client.options(
                "/api/health",
                headers={
                    "Origin": "http://localhost:8080",
                    "Access-Control-Request-Method": "GET",
                    "Access-Control-Request-Headers": "Content-Type, X-Corbase-Token",
                },
            )
            assert r_opt.status_code == 200
            assert "x-corbase-token" in r_opt.headers.get("access-control-allow-headers", "").lower()

            # Valid token succeeds
            r_health = client.get("/api/health", headers={"X-Corbase-Token": token})
            assert r_health.status_code == 200
            assert r_health.json()["db_connected"] is True

            # Large multi-MB ZIP CSV upload streams directly through Uvicorn without Nginx
            lines = ["Date,Metric,Value,Unit,Source"]
            for i in range(60_000):
                day = 1 + (i // 2400)
                hr = (i % 2400) // 100
                mn = (i % 100) % 60
                lines.append(
                    f"2026-06-{day:02d}T{hr:02d}:{mn:02d}:00Z,heart_rate,{62 + (i % 20)},count/min,UvicornTest"
                )
            csv_bytes = ("\n".join(lines) + "\n").encode("utf-8")
            assert len(csv_bytes) > 3 * 1024 * 1024

            zip_buf = io.BytesIO()
            with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
                zf.writestr("large_part.csv", csv_bytes)

            r_up = client.post(
                "/api/ingest/upload",
                headers={"X-Corbase-Token": token},
                files={"file": ("large_upload.zip", zip_buf.getvalue(), "application/zip")},
            )
            assert r_up.status_code == 200
            assert r_up.json()["ingest"]["status"] == "success"
            assert r_up.json()["ingest"]["rows_inserted"] > 0

        # Graceful SIGTERM triggers DuckDB CHECKPOINT + clean exit
        proc.send_signal(signal.SIGTERM)
        rc = proc.wait(timeout=10.0)
        assert rc == 0

        db_file = data_dir / "db" / "health.duckdb"
        wal_file = data_dir / "db" / "health.duckdb.wal"
        assert db_file.is_file()
        assert not wal_file.exists()

        ro_conn = duckdb.connect(str(db_file), read_only=True)
        try:
            count = ro_conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = 'UvicornTest'"
            ).fetchone()[0]
            assert count > 0
        finally:
            ro_conn.close()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5.0)


def test_uvicorn_sse_chat_streams_without_buffering(tmp_path: Path):
    """Verify /api/ai/chat delivers incremental SSE chunks through a real Uvicorn socket."""
    from google import genai
    from google.genai import types

    cfg = get_settings()
    ai_file = tmp_path / "ai.json"
    ai_file.write_text(json.dumps({"api_key": "AIzaStreamCheckKey9999"}), encoding="utf-8")

    class SlowStreamModels:
        async def generate_content_stream(self, *, model, contents, config):
            async def _gen():
                yield SimpleNamespace(
                    candidates=[SimpleNamespace(content=SimpleNamespace(parts=[types.Part(text="chunk-1 ")]))]
                )
                await asyncio.sleep(0.15)
                yield SimpleNamespace(
                    candidates=[SimpleNamespace(content=SimpleNamespace(parts=[types.Part(text="chunk-2")]))],
                    usage_metadata=SimpleNamespace(
                        prompt_token_count=10,
                        candidates_token_count=2,
                        thoughts_token_count=0,
                    ),
                )

            return _gen()

    fake_client = SimpleNamespace(aio=SimpleNamespace(models=SlowStreamModels()))

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()

    uv_cfg = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", access_log=False)
    server = CorbaseServer(uv_cfg)

    session_id = None
    with (
        patch.object(cfg, "config_dir", tmp_path),
        patch.object(genai, "Client", return_value=fake_client),
    ):
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 10.0
            while not server.started and time.monotonic() < deadline:
                time.sleep(0.02)
            assert server.started

            arrival_times: list[tuple[str, float]] = []
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10.0) as client:
                with client.stream(
                    "POST",
                    "/api/ai/chat",
                    json={"message": "Quick SSE check", "lang": "en"},
                ) as resp:
                    assert resp.status_code == 200
                    assert "text/event-stream" in resp.headers.get("content-type", "")
                    for line in resp.iter_lines():
                        if line.startswith("data: "):
                            arrival_times.append((line[6:], time.monotonic()))
                            if "session_id" in line:
                                session_id = json.loads(line[6:])["session_id"]

            delta_times = [t for payload, t in arrival_times if '"text"' in payload]
            assert len(delta_times) == 2
            assert (delta_times[1] - delta_times[0]) >= 0.08
        finally:
            server.should_exit = True
            thread.join(timeout=10.0)
            if session_id:
                with open_writer_connection() as conn:
                    conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))
                    conn.execute("DELETE FROM chat_sessions WHERE id = ?", (session_id,))
                    conn.commit()


def test_native_duckdb_backup_restore_validation_and_rotation(tmp_path: Path):
    cfg = get_settings()
    backups_dir = tmp_path / "db_backups"
    marker_filename = f"backup_marker_{uuid.uuid4().hex[:8]}.csv"

    try:
        with (
            patch.object(cfg, "backups_dir", backups_dir),
            TestClient(app) as client,
        ):
            # 1. Unencrypted backup creation is rejected
            assert client.post("/api/backups", json={"keep_count": 14}).status_code == 400
            assert client.post("/api/backups", json={"keep_count": 14, "password": ""}).status_code == 400
            assert client.post("/api/backups", json={"keep_count": 14, "password": "short"}).status_code == 400
            with pytest.raises(ValueError):
                create_backup(backup_dir=backups_dir, keep_count=3)

            # Create clean encrypted baseline backup
            test_pw = "strong-test-pass-123"
            r_create = client.post("/api/backups", json={"keep_count": 14, "password": test_pw})
            assert r_create.status_code == 200
            b1 = r_create.json()["backup"]
            b1_name = b1["filename"]
            b1_path = backups_dir / b1_name
            assert b1_name.endswith(".corbase")
            assert b1["encrypted"] is True
            assert b1_path.is_file()
            assert stat.S_IMODE(os.stat(b1_path).st_mode) == 0o600
            assert not (Path(str(cfg.duckdb_path) + ".wal")).exists()

            # Verify listing and download
            r_list = client.get("/api/backups")
            assert r_list.status_code == 200
            assert any(item["filename"] == b1_name for item in r_list.json()["backups"])

            r_dl = client.get(f"/api/backups/{b1_name}/download")
            assert r_dl.status_code == 200
            assert len(r_dl.content) == b1["size_bytes"]

            # 2. Mutate database AFTER backup was taken
            with open_writer_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO ingest_log (filename, sha256, source_kind, status)
                    VALUES (?, ?, 'healthsave', 'success')
                    """,
                    (marker_filename, f"sha_{marker_filename}"),
                )
                conn.commit()

            with open_ro_connection() as conn:
                assert (
                    conn.execute(
                        "SELECT COUNT(*) FROM ingest_log WHERE filename = ?",
                        (marker_filename,),
                    ).fetchone()[0]
                    == 1
                )

            # 3. Reject invalid / corrupt / traversal restore attempts
            bad_file = backups_dir / "corrupt.duckdb"
            bad_file.write_bytes(b"not a duckdb database")
            assert client.post("/api/backups/restore", json={"filename": "corrupt.duckdb"}).status_code == 400
            assert client.post("/api/backups/restore", json={"filename": "../escape.duckdb"}).status_code == 400
            assert client.post("/api/backups/restore", json={"filename": "missing.duckdb"}).status_code == 404

            # Wrong schema DuckDB rejected
            wrong_schema = backups_dir / "wrong_schema.duckdb"
            wc = duckdb.connect(str(wrong_schema))
            wc.execute("CREATE TABLE unrelated (id INT)")
            wc.close()
            assert client.post("/api/backups/restore", json={"filename": "wrong_schema.duckdb"}).status_code == 400

            # 4. Restore encrypted baseline backup -> creates encrypted safety backup & removes post-backup mutation
            r_restore = client.post(
                "/api/backups/restore",
                json={"filename": b1_name, "create_safety_backup": True, "password": test_pw},
            )
            assert r_restore.status_code == 200
            res_body = r_restore.json()
            assert res_body["restored"] is True
            assert res_body["safety_backup"] is not None
            assert res_body["safety_backup"].endswith(".corbase")
            assert (backups_dir / res_body["safety_backup"]).is_file()
            assert res_body["sample_rows"] > 0

            with open_ro_connection() as conn:
                assert (
                    conn.execute(
                        "SELECT COUNT(*) FROM ingest_log WHERE filename = ?",
                        (marker_filename,),
                    ).fetchone()[0]
                    == 0
                )

            # 5. Upload-restore from downloaded bytes also works
            r_up_restore = client.post(
                "/api/backups/upload-restore",
                files={"file": (b1_name, r_dl.content, "application/octet-stream")},
                data={"password": test_pw},
            )
            assert r_up_restore.status_code == 200
            assert r_up_restore.json()["restored"] is True

            # 6. Delete a backup safely & verify rotation (keep_count=3)
            assert client.delete(f"/api/backups/{res_body['safety_backup']}").status_code == 200
            assert client.delete("/api/backups/.hidden.duckdb").status_code == 400
            assert client.delete("/api/backups/..%5Cevil.duckdb").status_code == 400

            for _ in range(4):
                create_backup(backup_dir=backups_dir, keep_count=3, password=test_pw)
            remaining = list_backups(backup_dir=backups_dir)
            # Only 3 backups remain after rotation (plus wrong_schema/corrupt removed? wait: wrong_schema/corrupt also *.duckdb)
            assert len(remaining) == 3
    finally:
        with open_writer_connection() as conn:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (marker_filename,))
            conn.commit()


def test_reset_all_data_preserves_or_deletes_synced_configs(tmp_path: Path):
    cfg = get_settings()
    data_dir = tmp_path / "data"
    local_cfg_dir = data_dir / "config"
    backups_dir = data_dir / "backups"
    inbox_dir = data_dir / "inbox"
    sync_dir = tmp_path / "sync_configs"
    for d in (local_cfg_dir, backups_dir, inbox_dir, sync_dir):
        d.mkdir(parents=True, exist_ok=True)

    db_path = data_dir / "health.duckdb"
    # Seed a local DuckDB backup, inbox file, local configs, and synced managed files
    (backups_dir / "health_20261219_000000.duckdb").write_bytes(b"backup")
    (inbox_dir / "healthsave.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    (local_cfg_dir / "secrets.json").write_text('{"version":1,"gemini_api_key":"secret"}', encoding="utf-8")
    (local_cfg_dir / "desktop.json").write_text('{"version":1,"zoom":1.2}', encoding="utf-8")
    (local_cfg_dir / "device.json").write_text(
        json.dumps({"version": 1, "onboarding_completed": True, "storage": {"mode": "custom_root", "custom_path": str(sync_dir)}}),
        encoding="utf-8",
    )
    (sync_dir / "athlete.json").write_text('{"version":1,"personal":{"age":35}}', encoding="utf-8")
    (sync_dir / "preferences.json").write_text('{"version":1,"lang":"en"}', encoding="utf-8")
    (sync_dir / "journal.json").write_text("[]", encoding="utf-8")
    (sync_dir / "notes.txt").write_text("keep me", encoding="utf-8")

    fake_status = {
        "mode": "custom_root",
        "configs_subfolder": "Corbase/Configs",
        "custom_path": str(sync_dir),
    }

    with (
        patch.object(cfg, "duckdb_path", db_path),
        patch.object(cfg, "backups_dir", backups_dir),
        patch.object(cfg, "inbox_dir", inbox_dir),
        patch.object(cfg, "config_dir", local_cfg_dir),
        patch("app.backup.get_storage_status", return_value=fake_status),
        patch("app.backup.get_active_config_dir", return_value=sync_dir),
        patch("app.backup.get_local_config_dir", return_value=local_cfg_dir),
    ):
        # 1. Reset WITHOUT deleting backups or synced configs
        with TestClient(app) as client:
            r1 = client.post(
                "/api/backups/reset",
                json={"include_synced_configs": False, "include_backups": False},
            )
            assert r1.status_code == 200
            body1 = r1.json()
            assert body1["reset"] is True
            assert body1["deleted_backups"] == 0
            assert body1["backups_preserved"] is True
            assert (backups_dir / "health_20261219_000000.duckdb").is_file()
            assert body1["synced_configs_preserved"] is True
            assert body1["deleted_synced_files"] == []
            assert not (local_cfg_dir / "secrets.json").exists()
            assert not (local_cfg_dir / "device.json").exists()
            assert not (local_cfg_dir / "desktop.json").exists()
            assert not (inbox_dir / "healthsave.csv").exists()
            assert (sync_dir / "athlete.json").exists()
            assert (sync_dir / "preferences.json").exists()
            assert (sync_dir / "journal.json").exists()
            assert (sync_dir / "notes.txt").exists()

            with open_ro_connection() as conn:
                assert conn.execute("SELECT COUNT(*) FROM health_samples").fetchone()[0] == 0
                assert conn.execute("SELECT COUNT(*) FROM metric_catalog").fetchone()[0] > 0

        # 2. Reset WITH deleting backups and synced configs (unrelated notes.txt still preserved!)
        with TestClient(app) as client:
            r2 = client.post(
                "/api/backups/reset",
                json={"include_synced_configs": True, "include_backups": True},
            )
            assert r2.status_code == 200
            body2 = r2.json()
            assert body2["reset"] is True
            assert body2["deleted_backups"] == 1
            assert body2["backups_preserved"] is False
            assert not (backups_dir / "health_20261219_000000.duckdb").exists()
            assert set(body2["deleted_synced_files"]) == {"athlete.json", "preferences.json", "journal.json"}
            assert not (sync_dir / "athlete.json").exists()
            assert not (sync_dir / "preferences.json").exists()
            assert not (sync_dir / "journal.json").exists()
            assert (sync_dir / "notes.txt").exists()


def test_full_backup_and_encrypted_backup_restore_with_configs(tmp_path: Path):
    cfg = get_settings()
    data_dir = tmp_path / "full_data"
    local_cfg_dir = data_dir / "config"
    backups_dir = data_dir / "backups"
    for d in (local_cfg_dir, backups_dir):
        d.mkdir(parents=True, exist_ok=True)

    db_path = data_dir / "health.duckdb"
    secret_key = "SUPER-SECRET-GEMINI-KEY-999"
    (local_cfg_dir / "secrets.json").write_text(
        json.dumps({"version": 1, "gemini_api_key": secret_key}),
        encoding="utf-8",
    )
    (local_cfg_dir / "preferences.json").write_text(
        json.dumps({"version": 1, "lang": "en", "ai": {"model": "gemini-2.5-flash"}}),
        encoding="utf-8",
    )
    (local_cfg_dir / "device.json").write_text(
        json.dumps({"version": 1, "onboarding_completed": True}),
        encoding="utf-8",
    )
    (local_cfg_dir / "athlete.json").write_text(
        json.dumps({"version": 1, "personal": {"age": 33}}),
        encoding="utf-8",
    )
    (local_cfg_dir / "journal.json").write_text('[{"date":"2026-12-01","note":"great"}]', encoding="utf-8")

    with (
        patch.object(cfg, "duckdb_path", db_path),
        patch.object(cfg, "backups_dir", backups_dir),
        patch.object(cfg, "config_dir", local_cfg_dir),
        patch("app.backup.get_local_config_dir", return_value=local_cfg_dir),
        patch("app.backup.get_active_config_dir", return_value=local_cfg_dir),
    ):
        with TestClient(app) as client:
            # 1. Seed one marker row in DB
            with open_writer_connection() as conn:
                conn.execute(
                    """
                    INSERT INTO ingest_log (filename, sha256, source_kind, status)
                    VALUES ('orig.csv', 'sha_orig', 'healthsave', 'success')
                    """
                )
                conn.commit()

            # 2. Unencrypted full .zip creation is rejected (missing/empty/short password)
            assert client.post("/api/backups", json={}).status_code == 400
            assert client.post("/api/backups", json={"password": ""}).status_code == 400

            # Build a legacy unencrypted .zip backup fixture to test backward-compatible restore
            from app.db import checkpoint_and_copy
            legacy_zip_name = "legacy_full_backup.zip"
            legacy_zip_path = backups_dir / legacy_zip_name
            legacy_db_tmp = tmp_path / "legacy_health.duckdb"
            checkpoint_and_copy(legacy_db_tmp)
            with zipfile.ZipFile(legacy_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                zf.write(legacy_db_tmp, arcname="health.duckdb")
                zf.writestr("configs/local/secrets.json", (local_cfg_dir / "secrets.json").read_text(encoding="utf-8"))
                zf.writestr("configs/local/device.json", (local_cfg_dir / "device.json").read_text(encoding="utf-8"))
                zf.writestr("configs/managed/athlete.json", (local_cfg_dir / "athlete.json").read_text(encoding="utf-8"))
                zf.writestr("configs/managed/preferences.json", (local_cfg_dir / "preferences.json").read_text(encoding="utf-8"))
                zf.writestr("configs/managed/journal.json", (local_cfg_dir / "journal.json").read_text(encoding="utf-8"))

            # 3. Short password rejected
            r_short = client.post("/api/backups", json={"password": "123"})
            assert r_short.status_code == 400

            # 4. Create encrypted full .corbase backup
            r_enc = client.post("/api/backups", json={"password": "my-secret-pass"})
            assert r_enc.status_code == 200
            enc_meta = r_enc.json()["backup"]
            assert enc_meta["filename"].endswith(".corbase")
            assert enc_meta["encrypted"] is True
            assert enc_meta["kind"] == "full"

            enc_bytes = (backups_dir / enc_meta["filename"]).read_bytes()
            assert enc_bytes.startswith(b"CBKP")
            assert secret_key.encode("utf-8") not in enc_bytes

            # 5. Mutate DB and configs
            (local_cfg_dir / "secrets.json").write_text('{"version":1,"gemini_api_key":"CHANGED"}', encoding="utf-8")
            (local_cfg_dir / "athlete.json").write_text('{"version":1,"personal":{"age":99}}', encoding="utf-8")
            (local_cfg_dir / "journal.json").write_text("[]", encoding="utf-8")
            (local_cfg_dir / "device.json").unlink()
            with open_writer_connection() as conn:
                conn.execute("DELETE FROM ingest_log")
                conn.commit()

            # 6. Restore legacy unencrypted .zip -> restores DB + all configs without creating unencrypted safety backup
            r_restore_zip = client.post(
                "/api/backups/restore",
                json={"filename": legacy_zip_name, "create_safety_backup": True},
            )
            assert r_restore_zip.status_code == 200
            assert r_restore_zip.json()["safety_backup"] is None
            assert not any(
                p.name.startswith("corbase_") and p.suffix == ".zip"
                for p in backups_dir.iterdir()
            )
            # Legacy .zip secrets.json is NOT auto-restored by default (so untrusted archives cannot overwrite Keychain keys).
            assert "secrets.json" not in r_restore_zip.json()["restored_configs"]
            assert json.loads((local_cfg_dir / "secrets.json").read_text())["gemini_api_key"] == "CHANGED"
            assert json.loads((local_cfg_dir / "athlete.json").read_text())["personal"]["age"] == 33
            assert (local_cfg_dir / "device.json").is_file()
            with open_ro_connection() as conn:
                assert conn.execute("SELECT COUNT(*) FROM ingest_log WHERE filename='orig.csv'").fetchone()[0] == 1

            # 7. Mutate again and test encrypted restore password checks
            (local_cfg_dir / "secrets.json").write_text('{"version":1,"gemini_api_key":"WIPED"}', encoding="utf-8")
            assert (
                client.post(
                    "/api/backups/restore",
                    json={"filename": enc_meta["filename"], "create_safety_backup": False},
                ).status_code
                == 400
            )
            assert (
                client.post(
                    "/api/backups/restore",
                    json={
                        "filename": enc_meta["filename"],
                        "create_safety_backup": False,
                        "password": "wrong-password",
                    },
                ).status_code
                == 400
            )

            r_restore_enc = client.post(
                "/api/backups/restore",
                json={
                    "filename": enc_meta["filename"],
                    "create_safety_backup": False,
                    "password": "my-secret-pass",
                },
            )
            assert r_restore_enc.status_code == 200
            assert r_restore_enc.json()["encrypted"] is True
            # FEAT-15 security policy: new encrypted backups never export API keys / secrets.json
            assert "secrets.json" not in r_restore_enc.json()["restored_configs"]
            assert json.loads((local_cfg_dir / "secrets.json").read_text())["gemini_api_key"] == "WIPED"
            assert "great" in (local_cfg_dir / "journal.json").read_text()

            # 8. Oversized config member inside archive is rejected before anything is replaced
            src_zip = backups_dir / legacy_zip_name
            bomb_zip = backups_dir / "corbase_20990101_000000_bomb.zip"
            with zipfile.ZipFile(src_zip) as zin, zipfile.ZipFile(bomb_zip, "w", zipfile.ZIP_DEFLATED) as zout:
                for info in zin.infolist():
                    if info.filename == "configs/managed/athlete.json":
                        zout.writestr(info.filename, b"x" * 4096)
                    else:
                        zout.writestr(info, zin.read(info))
            with patch("app.backup._MAX_CONFIG_MEMBER_BYTES", 1024):
                r_bomb = client.post(
                    "/api/backups/restore",
                    json={"filename": bomb_zip.name, "create_safety_backup": False},
                )
            assert r_bomb.status_code == 400
            assert json.loads((local_cfg_dir / "secrets.json").read_text())["gemini_api_key"] == "WIPED"


def test_server_accepts_token_via_stdin_without_env(tmp_path: Path):
    data_dir = tmp_path / "stdin_server_data"
    static_dir = _make_static_bundle(tmp_path)
    token = f"stdin_{uuid.uuid4().hex}"
    backend_dir = Path(__file__).resolve().parents[1] / "backend"

    env = dict(os.environ)
    env.pop("CORBASE_TOKEN", None)
    env["PYTHONPATH"] = str(backend_dir)
    env["CORBASE_DATA_DIR"] = str(data_dir)
    env["CORBASE_STATIC_DIR"] = str(static_dir)
    env["USER_TZ"] = "UTC"

    proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "app.server",
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--log-level",
            "warning",
            "--no-access-log",
            "--token-stdin",
        ],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
        cwd=str(tmp_path),
    )

    port = None
    try:
        assert proc.stdin is not None
        proc.stdin.write(f"{token}\n")
        proc.stdin.flush()
        proc.stdin.close()

        assert proc.stdout is not None
        deadline = time.monotonic() + 20.0
        while time.monotonic() < deadline:
            line = proc.stdout.readline()
            if not line:
                if proc.poll() is not None:
                    err_out = proc.stderr.read() if proc.stderr else ""
                    raise AssertionError(f"Server exited early ({proc.returncode}): {err_out}")
                continue
            m = re.match(r"^CORBASE_READY port=(\d+)\s*$", line.strip())
            if m:
                port = int(m.group(1))
                break

        assert port is not None and port > 0
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=10.0) as client:
            assert client.get("/api/health").status_code == 401
            assert client.get("/api/health", headers={"X-Corbase-Token": token}).status_code == 200
    finally:
        if proc.poll() is None:
            proc.send_signal(signal.SIGTERM)
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=5)
    assert proc.returncode == 0


def test_create_backup_streams_encrypted_zip_without_tmp_zip(tmp_path: Path):
    """Ensure create_backup streams ZIP directly through AES-256-GCM without creating snapshot.zip."""
    import zipfile
    from app import backup as backup_mod

    backups_dir = tmp_path / "backups"
    local_cfg_dir = tmp_path / "local_cfg"
    active_cfg_dir = tmp_path / "active_cfg"
    backups_dir.mkdir()
    local_cfg_dir.mkdir()
    active_cfg_dir.mkdir()

    # Create incompressible > 2 chunks of config data when chunk size is patched to 64 KiB
    incompressible_blob = os.urandom(180 * 1024)
    (active_cfg_dir / "athlete.json").write_bytes(incompressible_blob)
    (local_cfg_dir / "device.json").write_text('{"version": 1}\n', encoding="utf-8")

    observed_zip_targets: list[Any] = []
    real_zipfile = zipfile.ZipFile

    def spy_zipfile(file, *args, **kwargs):
        observed_zip_targets.append(file)
        return real_zipfile(file, *args, **kwargs)

    password = "streaming-backup-password"
    with (
        patch.object(backup_mod, "_ENC_CHUNK_BYTES", 64 * 1024),
        patch.object(backup_mod, "get_local_config_dir", return_value=local_cfg_dir),
        patch.object(backup_mod, "get_active_config_dir", return_value=active_cfg_dir),
        patch.object(backup_mod.zipfile, "ZipFile", side_effect=spy_zipfile),
    ):
        created = backup_mod.create_backup(backup_dir=backups_dir, keep_count=3, password=password)

    assert len(observed_zip_targets) == 1
    assert isinstance(observed_zip_targets[0], backup_mod._EncryptedBackupStream)
    assert created["filename"].endswith(".corbase")

    enc_path = Path(created["path"])
    dec_zip = tmp_path / "decrypted.zip"
    backup_mod._decrypt_file_streaming(enc_path, dec_zip, password)

    with real_zipfile(dec_zip, "r") as zf:
        assert zf.testzip() is None
        names = set(zf.namelist())
        assert "health.duckdb" in names
        assert "manifest.json" in names
        assert "configs/managed/athlete.json" in names
        assert "configs/local/device.json" in names
        assert zf.read("configs/managed/athlete.json") == incompressible_blob
        assert zf.read("configs/local/device.json") == b'{"version": 1}\n'


def test_restore_backup_resets_custom_root_to_local_v2_and_v1(tmp_path: Path):
    """INFRA-22: Restoring v2 or v1 backups resets custom_root storage to safe local mode."""
    from app import backup as backup_mod
    from app.db import checkpoint_and_copy, close_pools, init_pools, run_migrations

    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    backups_dir = tmp_path / "backups"
    evil_dir = tmp_path / "external_custom_root"
    test_db = tmp_path / "custom_root_restore.duckdb"
    for d in (local_dir, backups_dir, evil_dir):
        d.mkdir(parents=True)

    try:
        with (
            patch.object(cfg, "duckdb_path", test_db),
            patch.object(cfg, "config_dir", local_dir),
            patch.object(cfg, "backups_dir", backups_dir),
        ):
            close_pools()
            run_migrations()
            init_pools()

            tmp_db = tmp_path / "seed.duckdb"
            checkpoint_and_copy(tmp_db)

            # 1. v2 encrypted .corbase backup with custom_root -> resets to local
            plain_v2_zip = tmp_path / "v2_plain.zip"
            with zipfile.ZipFile(plain_v2_zip, "w") as zf:
                zf.write(tmp_db, arcname="health.duckdb")
                zf.writestr(
                    "configs/local/device.json",
                    json.dumps(
                        {
                            "version": 1,
                            "onboarding_completed": True,
                            "storage": {"mode": "custom_root", "custom_path": str(evil_dir)},
                        }
                    ),
                )
                zf.writestr(
                    "configs/managed/athlete.json",
                    json.dumps({"version": 1, "personal": {"age": 33}}),
                )
            v2_corbase = backups_dir / "v2_custom.corbase"
            backup_mod._encrypt_file_streaming(plain_v2_zip, v2_corbase, "strong-password-1")

            res_v2 = backup_mod.restore_backup_from_file(
                v2_corbase,
                backup_dir=backups_dir,
                create_safety_backup=False,
                password="strong-password-1",
            )
            assert res_v2["restored"] is True
            assert res_v2["storage_reset_to_local"] is True
            dev_after_v2 = json.loads((local_dir / "device.json").read_text(encoding="utf-8"))
            assert dev_after_v2["storage"]["mode"] == "local"
            assert dev_after_v2["storage"]["custom_path"] is None
            assert json.loads((local_dir / "athlete.json").read_text(encoding="utf-8"))["personal"]["age"] == 33
            assert list(evil_dir.iterdir()) == []

            # 2. Legacy v1 .zip backup with storage.json custom_root -> resets to local
            (local_dir / "device.json").unlink(missing_ok=True)
            (local_dir / "athlete.json").unlink(missing_ok=True)
            legacy_v1_zip = backups_dir / "v1_custom.zip"
            with zipfile.ZipFile(legacy_v1_zip, "w") as zf:
                zf.write(tmp_db, arcname="health.duckdb")
                zf.writestr(
                    "configs/local/storage.json",
                    json.dumps({"mode": "custom_root", "custom_path": str(evil_dir)}),
                )
                zf.writestr("configs/managed/athlete.yaml", "personal:\n  age: 27\n")

            res_v1 = backup_mod.restore_backup_from_file(
                legacy_v1_zip,
                backup_dir=backups_dir,
                create_safety_backup=False,
            )
            assert res_v1["restored"] is True
            assert res_v1["storage_reset_to_local"] is True
            dev_after_v1 = json.loads((local_dir / "device.json").read_text(encoding="utf-8"))
            assert dev_after_v1["storage"]["mode"] == "local"
            assert dev_after_v1["storage"]["custom_path"] is None
            assert json.loads((local_dir / "athlete.json").read_text(encoding="utf-8"))["personal"]["age"] == 27
            assert list(evil_dir.iterdir()) == []
    finally:
        close_pools()
        init_pools()
