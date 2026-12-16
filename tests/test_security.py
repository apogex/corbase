"""Security tests covering CORS restrictions, SQL tool hardening, and XXE protection."""

from __future__ import annotations

import uuid

from unittest.mock import patch

from fastapi.testclient import TestClient

from app.ai.tools import run_readonly_sql
from app.db import open_ro_connection, open_writer_connection
from app.ingest.xml_import import import_xml
from app.main import app


def test_cors_blocks_arbitrary_origin_and_allows_localhost():
    with TestClient(app) as client:
        for evil_origin in (
            "https://evil.example",
            "http://tauri.localhost.evil.com",
            "https://tauri.localhost:8443",
        ):
            r_evil = client.get("/api/health", headers={"Origin": evil_origin})
            assert r_evil.status_code == 200
            assert "access-control-allow-origin" not in {k.lower(): v for k, v in r_evil.headers.items()}

        for allowed_origin in (
            "http://localhost:8080",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ):
            r_ok = client.get("/api/health", headers={"Origin": allowed_origin})
            assert r_ok.status_code == 200
            headers_low = {k.lower(): v for k, v in r_ok.headers.items()}
            assert headers_low.get("access-control-allow-origin") == allowed_origin

            r_opt = client.options(
                "/api/ai/chat",
                headers={
                    "Origin": allowed_origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "Content-Type, X-Corbase-Token",
                },
            )
            assert r_opt.status_code == 200
            opt_headers = {k.lower(): v for k, v in r_opt.headers.items()}
            assert opt_headers.get("access-control-allow-origin") == allowed_origin
            assert "x-corbase-token" in opt_headers.get("access-control-allow-headers", "").lower()


def test_run_readonly_sql_blocks_dangerous_patterns():
    for bad_sql in (
        "SELECT 1; SELECT 2",
        "SELECT /* comment */ 1",
        "SELECT 1 -- trailing comment",
        "DELETE FROM workouts",
        "DROP TABLE health_samples",
        "SELECT pg_read_file('/etc/passwd')",
        "SELECT pg_sleep(5)",
        "ATTACH '/tmp/x.duckdb' AS x",
        "PRAGMA show_tables",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM read_ndjson('/etc/passwd')",
        "SELECT * FROM sniff_csv('/etc/passwd')",
        "SELECT * FROM pragma_database_list()",
        "SELECT current_setting('access_mode')",
        "COPY workouts TO '/tmp/x.csv'",
    ):
        res = run_readonly_sql(bad_sql)
        assert "error" in res


def test_xml_import_neutralizes_xxe_entities(tmp_path):
    fname = f"xxe_{uuid.uuid4().hex[:8]}.xml"
    xxe_xml = tmp_path / fname
    xxe_xml.write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE HealthData [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>\n'
        '<HealthData locale="en_US">\n'
        '  <Record type="HKQuantityTypeIdentifierHeartRate" unit="count/min" '
        'value="62" sourceName="XXE:&xxe;" startDate="2025-01-02 08:00:00 +0000" '
        'endDate="2025-01-02 08:00:00 +0000" />\n'
        '</HealthData>\n',
        encoding="utf-8",
    )

    with patch("app.ingest.xml_import._refresh_aggregates"):
        res = import_xml(xxe_xml, force=True, display_filename=fname)
    assert res["status"] == "success"

    ingest_id = None
    try:
        with open_ro_connection() as conn:
            log_row = conn.execute(
                "SELECT id FROM ingest_log WHERE filename = ? ORDER BY id DESC LIMIT 1",
                (fname,),
            ).fetchone()
            assert log_row is not None
            ingest_id = log_row[0]
            row = conn.execute(
                "SELECT source_name FROM health_samples WHERE ingest_id = ? LIMIT 1",
                (ingest_id,),
            ).fetchone()
        if row is not None:
            assert "root:" not in (row[0] or "")
    finally:
        if ingest_id is not None:
            with open_writer_connection() as conn:
                conn.execute("DELETE FROM health_samples WHERE ingest_id = ?", (ingest_id,))
                conn.execute("DELETE FROM ingest_log WHERE id = ?", (ingest_id,))
                conn.commit()
