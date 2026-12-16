#!/usr/bin/env python3
"""Cold-start smoke test for the PyInstaller (--onedir) sidecar in an isolated environment."""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
import uuid
import zipfile
from pathlib import Path

import httpx


def _wait_for_ready(proc: subprocess.Popen[str], timeout_sec: float = 30.0) -> int:
    assert proc.stdout is not None
    deadline = time.monotonic() + timeout_sec
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                err_out = proc.stderr.read() if proc.stderr else ""
                raise RuntimeError(f"Sidecar exited early (rc={proc.returncode}): {err_out}")
            time.sleep(0.05)
            continue
        match = re.match(r"^HEALTH_MONITOR_READY port=(\d+)\s*$", line.strip())
        if match:
            return int(match.group(1))
    raise TimeoutError("Timed out waiting for HEALTH_MONITOR_READY from sidecar")


def run_smoke_test(binary_path: Path) -> None:
    if not binary_path.is_file():
        raise FileNotFoundError(f"Sidecar binary not found: {binary_path}")

    with tempfile.TemporaryDirectory(prefix="hm_sidecar_smoke_") as tmp:
        tmp_root = Path(tmp)
        isolated_cwd = tmp_root / "isolated_cwd"
        isolated_cwd.mkdir(parents=True, exist_ok=True)
        data_dir = tmp_root / "data"
        token = f"smoke_{uuid.uuid4().hex}"

        # Minimal environment with NO PYTHONPATH, NO .venv on PATH, NO static/migrations overrides
        clean_env = {
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin",
            "HOME": str(tmp_root / "home"),
            "TMPDIR": str(tmp_root / "tmp"),
            "HEALTH_MONITOR_DATA_DIR": str(data_dir),
            "HEALTH_MONITOR_TOKEN": token,
            "TZ": "America/New_York",
            "LANG": "en_US.UTF-8",
            "LC_ALL": "en_US.UTF-8",
        }
        Path(clean_env["HOME"]).mkdir(parents=True, exist_ok=True)
        Path(clean_env["TMPDIR"]).mkdir(parents=True, exist_ok=True)

        proc = subprocess.Popen(
            [
                str(binary_path.resolve()),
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
            env=clean_env,
            cwd=str(isolated_cwd),
        )

        try:
            port = _wait_for_ready(proc)
            base_url = f"http://127.0.0.1:{port}"
            auth_headers = {"X-HM-Token": token}

            with httpx.Client(base_url=base_url, timeout=30.0) as client:
                # 1. Bundled SPA UI serves without token and omits X-Frame-Options
                r_ui = client.get("/")
                assert r_ui.status_code == 200, f"GET / failed: {r_ui.status_code}"
                assert "<!doctype html>" in r_ui.text.lower()
                assert "x-frame-options" not in {k.lower(): v for k, v in r_ui.headers.items()}

                # 2. Token auth enforced on /api/*
                assert client.get("/api/health").status_code == 401
                assert client.get("/api/health", headers={"X-HM-Token": "wrong"}).status_code == 401

                # 3. CORS allows Tauri origins and blocks arbitrary origins
                for origin in ("tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"):
                    r_cors = client.get("/api/health", headers={**auth_headers, "Origin": origin})
                    assert r_cors.status_code == 200
                    assert r_cors.headers.get("access-control-allow-origin") == origin

                r_evil = client.get(
                    "/api/health",
                    headers={**auth_headers, "Origin": "https://evil.example"},
                )
                assert r_evil.status_code == 200
                assert "access-control-allow-origin" not in {
                    k.lower(): v for k, v in r_evil.headers.items()
                }

                # 4. /api/health & migrations / catalog seeding
                r_health = client.get("/api/health", headers=auth_headers)
                assert r_health.status_code == 200
                health_json = r_health.json()
                assert health_json["status"] == "ok"
                assert health_json["db_connected"] is True

                r_cats = client.get("/api/categories?lang=en", headers=auth_headers)
                assert r_cats.status_code == 200
                assert len(r_cats.json()["categories"]) > 0

                # 5. PyYAML athlete config
                r_cfg = client.get("/api/config/athlete", headers=auth_headers)
                assert r_cfg.status_code == 200
                assert r_cfg.json()["config"]["personal"]["max_hr"] > 0

                # 6. CSV/ZIP import + analytics recompute + summary
                csv_content = (
                    "Date,Metric,Value,Unit,Source\n"
                    "2026-11-10T06:00:00Z,heart_rate_variability,64,ms,SmokeWatch\n"
                    "2026-11-10T06:05:00Z,resting_heart_rate,51,count/min,SmokeWatch\n"
                    "2026-11-10T12:00:00Z,step_count,9200,count,SmokeWatch\n"
                    "2026-11-11T06:00:00Z,heart_rate_variability,66,ms,SmokeWatch\n"
                    "2026-11-11T06:05:00Z,resting_heart_rate,50,count/min,SmokeWatch\n"
                ).encode("utf-8")
                zip_buf = io.BytesIO()
                with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
                    zf.writestr("healthsave_smoke.csv", csv_content)

                r_csv = client.post(
                    "/api/ingest/upload",
                    headers=auth_headers,
                    files={"file": ("smoke_export.zip", zip_buf.getvalue(), "application/zip")},
                )
                assert r_csv.status_code == 200, f"CSV upload failed: {r_csv.text}"
                assert r_csv.json()["ingest"]["status"] == "success"
                assert r_csv.json()["ingest"]["rows_inserted"] == 5

                # 7. lxml XML import
                xml_bytes = (
                    '<?xml version="1.0" encoding="UTF-8"?>\n'
                    '<HealthData locale="en_US">\n'
                    '  <Record type="HKQuantityTypeIdentifierHeartRate" unit="count/min" '
                    'value="63" sourceName="SmokeWatch" '
                    'startDate="2026-11-12 08:00:00 +0000" '
                    'endDate="2026-11-12 08:00:00 +0000" />\n'
                    "</HealthData>\n"
                ).encode("utf-8")
                r_xml = client.post(
                    "/api/ingest/upload",
                    headers=auth_headers,
                    files={"file": ("export.xml", xml_bytes, "text/xml")},
                )
                assert r_xml.status_code == 200, f"XML upload failed: {r_xml.text}"
                assert r_xml.json()["ingest"]["status"] == "started"

                xml_deadline = time.monotonic() + 15.0
                xml_done = None
                while time.monotonic() < xml_deadline:
                    st_res = client.get("/api/ingest/status", headers=auth_headers)
                    assert st_res.status_code == 200
                    reimp = st_res.json().get("xml_reimport") or {}
                    if not reimp.get("running") and (
                        reimp.get("last_result") is not None or reimp.get("last_error")
                    ):
                        xml_done = reimp
                        break
                    time.sleep(0.1)
                assert xml_done is not None, "Timed out waiting for background XML import"
                assert xml_done.get("last_error") is None, f"XML import error: {xml_done}"
                assert xml_done["last_result"]["status"] == "success"
                assert xml_done["last_result"]["rows_inserted"] == 1

                r_recomp = client.post("/api/analytics/recompute", headers=auth_headers)
                assert r_recomp.status_code == 200, f"Analytics failed: {r_recomp.text}"

                r_sum = client.get("/api/summary?lang=en", headers=auth_headers)
                assert r_sum.status_code == 200
                assert r_sum.json()["has_data"] is True

                # 8. cryptography AES-256-GCM journal export/import
                r_j_save = client.put(
                    "/api/journal/entries/2026-11-12",
                    headers=auth_headers,
                    json={"tags": [], "note": "Sidecar smoke note", "share_with_ai": True},
                )
                assert r_j_save.status_code == 200

                r_j_exp = client.post(
                    "/api/journal/export",
                    headers=auth_headers,
                    json={"password": "smoke-pass-123"},
                )
                assert r_j_exp.status_code == 200
                exp_data = r_j_exp.json()
                assert exp_data["encrypted"] is True

                r_j_imp = client.post(
                    "/api/journal/import",
                    headers=auth_headers,
                    json={
                        "payload": exp_data["payload"],
                        "password": "smoke-pass-123",
                        "mode": "merge",
                    },
                )
                assert r_j_imp.status_code == 200
                assert r_j_imp.json()["imported"] is True

                # 9. Verify AI SSE streaming endpoint & session persistence in DuckDB
                with client.stream(
                    "POST",
                    "/api/ai/chat",
                    headers=auth_headers,
                    json={"message": "Quick readiness check", "lang": "en"},
                ) as r_sse:
                    assert r_sse.status_code == 200
                    assert "text/event-stream" in r_sse.headers.get("content-type", "")
                    sse_body = "".join(r_sse.iter_text())
                    assert "event: session" in sse_body
                    assert "event: delta" in sse_body
                    assert "event: done" in sse_body

                r_sessions = client.get("/api/ai/sessions", headers=auth_headers)
                assert r_sessions.status_code == 200
                assert len(r_sessions.json()["sessions"]) == 1

            # 10. Graceful SIGTERM shutdown + DuckDB CHECKPOINT
            proc.send_signal(signal.SIGTERM)
            rc = proc.wait(timeout=15.0)
            assert rc == 0, f"Expected exit code 0 on SIGTERM, got {rc}"

            db_file = data_dir / "db" / "health.duckdb"
            wal_file = data_dir / "db" / "health.duckdb.wal"
            assert db_file.is_file()
            assert not wal_file.exists()

            print(
                json.dumps(
                    {
                        "status": "ok",
                        "port": port,
                        "db_size_bytes": db_file.stat().st_size,
                        "sample_rows_imported": 6,
                    }
                )
            )
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5.0)


def main() -> None:
    parser = argparse.ArgumentParser(description="Smoke-test built Health Monitor sidecar binary")
    parser.add_argument(
        "--binary",
        type=Path,
        default=Path(__file__).resolve().parents[1]
        / "dist"
        / "sidecar"
        / "health-monitor-backend"
        / "health-monitor-backend",
        help="Path to built PyInstaller sidecar executable",
    )
    args = parser.parse_args()
    run_smoke_test(args.binary)


if __name__ == "__main__":
    main()
