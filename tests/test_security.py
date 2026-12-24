"""Security tests covering CORS restrictions, SQL tool hardening, and XXE protection."""

from __future__ import annotations

import uuid
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.ai.config import sanitize_model_name
from app.ai.tools import run_readonly_sql
from app.storage import _sanitize_custom_abs_path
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
        "SELECT * FROM duckdb_databases()",
        "SELECT * FROM chat_messages",
        "SELECT * FROM ingest_log",
        "SELECT nextval('seq_workouts_id')",
        "WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM t) SELECT * FROM t",
        "SELECT 1) AS _a UNION ALL (SELECT 2",
        "SELECT current_setting('access_mode')",
        "COPY workouts TO '/tmp/x.csv'",
    ):
        res = run_readonly_sql(bad_sql)
        assert "error" in res


def test_host_and_csrf_protections_in_middleware():
    with TestClient(app) as client:
        # DNS rebinding Host header rejected
        r_host = client.get("/api/health", headers={"Host": "evil.example"})
        assert r_host.status_code == 403

        # Cross-origin mutating request rejected when CORBASE_TOKEN is unset
        r_csrf_origin = client.post(
            "/api/backups/reset",
            headers={"Origin": "https://evil.example"},
        )
        assert r_csrf_origin.status_code == 403

        r_csrf_fetch = client.post(
            "/api/backups/reset",
            headers={"Sec-Fetch-Site": "cross-site"},
        )
        assert r_csrf_fetch.status_code == 403


def test_sanitize_model_name_rejects_traversal():
    import pytest

    assert sanitize_model_name("gemini-2.5-flash") == "gemini-2.5-flash"
    assert sanitize_model_name("models/gemini-2.5-pro") == "models/gemini-2.5-pro"
    for bad in ("../files", "models/../../secret", "gemini/2.5/bad", ""):
        with pytest.raises(ValueError):
            sanitize_model_name(bad)


def test_sanitize_custom_abs_path_blocks_symlink_to_hidden_dir(tmp_path):
    import pytest

    hidden = tmp_path / ".hidden_secret"
    hidden.mkdir()
    link = tmp_path / "safe_link"
    link.symlink_to(hidden)
    with pytest.raises(ValueError):
        _sanitize_custom_abs_path(str(link))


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


def test_validate_bind_security_blocks_non_loopback_without_token(monkeypatch):
    """DS1: Refuse binding non-loopback interfaces when no API token is configured."""
    from app.server import validate_bind_security

    monkeypatch.delenv("CORBASE_TOKEN", raising=False)
    monkeypatch.delenv("HEALTH_MONITOR_TOKEN", raising=False)

    for loopback in ("127.0.0.1", "localhost", "::1", "[::1]"):
        validate_bind_security(loopback, None)

    for external in ("0.0.0.0", "192.168.1.5", "::"):
        with pytest.raises(SystemExit):
            validate_bind_security(external, None)
        with pytest.raises(SystemExit):
            validate_bind_security(external, "   ")
        validate_bind_security(external, "a-strong-token")


def test_crypto_iterations_and_min_password_len_backward_compat(tmp_path):
    """DS6: New encryptions enforce 8+ chars and 600k PBKDF2 iterations; legacy decrypts cleanly."""
    import base64
    import json
    import os
    import struct
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from app import backup
    from app.journal import crypto as jcrypto

    # Journal: reject 7-char, accept 8-char with 600k iterations
    with pytest.raises(ValueError, match="8"):
        jcrypto.encrypt_journal_bundle({"ok": True}, "1234567")

    env = jcrypto.encrypt_journal_bundle({"ok": True}, "12345678")
    assert env["iterations"] == 600_000
    assert jcrypto.decrypt_journal_bundle(env, "12345678") == {"ok": True}

    # Journal: legacy 4-char / 250k envelope still decrypts
    salt = os.urandom(16)
    nonce = os.urandom(12)
    key = jcrypto._derive_key("pass", salt, 250_000)
    ct = AESGCM(key).encrypt(nonce, json.dumps({"legacy": 1}).encode("utf-8"), jcrypto._AAD)
    legacy_env = {
        "format": "hmjournal",
        "version": 1,
        "kdf": "pbkdf2-sha256",
        "iterations": 250_000,
        "cipher": "aes-256-gcm",
        "salt": base64.b64encode(salt).decode("ascii"),
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(ct).decode("ascii"),
    }
    assert jcrypto.decrypt_journal_bundle(legacy_env, "pass") == {"legacy": 1}

    # Backup: reject 7-char, accept 8-char with 600k header, allow legacy pre_restore
    src = tmp_path / "plain.bin"
    src.write_bytes(b"corbase-backup-test-payload")
    enc = tmp_path / "enc.corbase"
    dec = tmp_path / "dec.bin"

    with pytest.raises(ValueError, match="8"):
        backup._encrypt_file_streaming(src, enc, "1234567")

    backup._encrypt_file_streaming(src, enc, "12345678")
    header = enc.read_bytes()[: backup._ENC_HEADER_SIZE]
    magic, version, iters, _, _ = struct.unpack(backup._ENC_HEADER_FMT, header)
    assert magic == backup._ENC_MAGIC
    assert version == backup._ENC_VERSION
    assert iters == 600_000
    backup._decrypt_file_streaming(enc, dec, "12345678")
    assert dec.read_bytes() == src.read_bytes()

    # Legacy 5-char / 250k backup file still decrypts
    legacy_enc = tmp_path / "legacy.corbase"
    legacy_dec = tmp_path / "legacy_dec.bin"
    b_salt = os.urandom(16)
    b_nonce = os.urandom(12)
    b_key = backup._derive_key("abcde", b_salt, 250_000)
    aad = b"corbase-backup-v1:" + struct.pack(">I", 0) + bytes([1])
    b_ct = AESGCM(b_key).encrypt(backup._chunk_nonce(b_nonce, 0), src.read_bytes(), aad)
    legacy_enc.write_bytes(
        struct.pack(backup._ENC_HEADER_FMT, backup._ENC_MAGIC, 1, 250_000, b_salt, b_nonce)
        + struct.pack(backup._ENC_CHUNK_HDR_FMT, 1, len(b_ct))
        + b_ct
    )
    backup._decrypt_file_streaming(legacy_enc, legacy_dec, "abcde")
    assert legacy_dec.read_bytes() == src.read_bytes()

    # Internal pre_restore helper allows legacy 5-char password
    pre_enc = tmp_path / "pre_restore.corbase"
    backup._encrypt_file_streaming(src, pre_enc, "abcde", _allow_legacy_password=True)
    backup._decrypt_file_streaming(pre_enc, legacy_dec, "abcde")
    assert legacy_dec.read_bytes() == src.read_bytes()
