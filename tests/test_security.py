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

    # Journal: legacy 4-char / 250k .hmjournal envelope still decrypts silently
    salt = os.urandom(16)
    nonce = os.urandom(12)
    key = jcrypto._derive_key("pass", salt, 250_000)
    ct = AESGCM(key).encrypt(nonce, json.dumps({"legacy": 1}).encode("utf-8"), jcrypto._LEGACY_AAD)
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


def test_keychain_storage_migration_fallback_and_backup_roundtrip(tmp_path, monkeypatch):
    """INFRA-22: OS Keychain storage, plain-text migration, fallback, backup, and reset."""
    import json
    import stat
    from app import backup
    from app.ai.config import get_public_ai_settings
    from app.config import get_settings
    from app.config_store import keychain, secrets
    from app.db import close_pools, init_pools, run_migrations

    store: dict[tuple[str, str], str] = {}

    def fake_get(service: str, account: str):
        return store.get((service, account))

    def fake_set(service: str, account: str, value: str) -> None:
        store[(service, account)] = value

    def fake_delete(service: str, account: str) -> None:
        store.pop((service, account), None)

    cfg = get_settings()
    local_dir = tmp_path / "cfg"
    backups_dir = tmp_path / "backups"
    db_path = tmp_path / "kc_test.duckdb"
    local_dir.mkdir()
    backups_dir.mkdir()

    monkeypatch.delenv("CORBASE_DISABLE_KEYCHAIN", raising=False)
    try:
        with (
            patch.object(cfg, "config_dir", local_dir),
            patch.object(cfg, "backups_dir", backups_dir),
            patch.object(cfg, "duckdb_path", db_path),
            patch.object(cfg, "gemini_api_key", ""),
            patch.object(keychain, "get_secret", side_effect=fake_get),
            patch.object(keychain, "set_secret", side_effect=fake_set),
            patch.object(keychain, "delete_secret", side_effect=fake_delete),
        ):
            close_pools()
            run_migrations()
            init_pools()

            # 1. Saving key stores in keychain and writes marker without plain-text secret
            secrets.save_gemini_api_key("AIzaKeychainTest1234")
            secrets_file = local_dir / "secrets.json"
            raw_on_disk = secrets_file.read_text(encoding="utf-8")
            assert "AIzaKeychainTest1234" not in raw_on_disk
            assert json.loads(raw_on_disk) == {"version": 1, "storage": "keychain"}
            assert stat.S_IMODE(secrets_file.stat().st_mode) == 0o600

            pub = get_public_ai_settings()
            assert pub["key_storage"] == "keychain"
            assert pub["key_source"] == "ui"
            assert pub["key_masked"] == "AIza...1234"

            # 2. Plain-text secrets.json auto-migrates to keychain and scrubs disk
            store.clear()
            secrets_file.write_text(
                json.dumps({"version": 1, "gemini_api_key": "AIzaMigrateMe9999"}),
                encoding="utf-8",
            )
            loaded = secrets.load_secrets()
            assert loaded["gemini_api_key"] == "AIzaMigrateMe9999"
            assert loaded["storage"] == "keychain"
            assert store[(keychain.KEYCHAIN_SERVICE, keychain.GEMINI_API_KEY_ACCOUNT)] == "AIzaMigrateMe9999"
            assert "AIzaMigrateMe9999" not in secrets_file.read_text(encoding="utf-8")

            # 3. Encrypted backup excludes secrets.json/API keys by design (in_backup=False)
            bkp = backup.create_backup(backup_dir=backups_dir, password="strong-password-1")
            store.clear()
            secrets_file.unlink(missing_ok=True)
            res = backup.restore_backup_from_file(
                tmp_path / "backups" / bkp["filename"],
                backup_dir=backups_dir,
                create_safety_backup=False,
                password="strong-password-1",
            )
            assert res["restored"] is True
            assert "secrets.json" not in res["restored_configs"]
            assert (keychain.KEYCHAIN_SERVICE, keychain.GEMINI_API_KEY_ACCOUNT) not in store
            assert not secrets_file.exists()

            # 4. Factory reset removes key from keychain as well
            backup.reset_all_data(include_synced_configs=True, include_backups=False)
            assert (keychain.KEYCHAIN_SERVICE, keychain.GEMINI_API_KEY_ACCOUNT) not in store

            # 5. KeychainUnavailableError falls back cleanly to secrets.json (0o600)
            with (
                patch.object(keychain, "get_secret", side_effect=keychain.KeychainUnavailableError("no kc")),
                patch.object(keychain, "set_secret", side_effect=keychain.KeychainUnavailableError("no kc")),
            ):
                info = secrets.save_gemini_api_key("AIzaFallback5678")
                assert info["key_storage"] == "file"
                assert info["key_source"] == "ui"
                assert json.loads(secrets_file.read_text(encoding="utf-8"))["gemini_api_key"] == "AIzaFallback5678"
                assert stat.S_IMODE(secrets_file.stat().st_mode) == 0o600
    finally:
        close_pools()
        init_pools()


def test_linux_secret_tool_passes_secret_via_stdin_not_argv(monkeypatch):
    """INFRA-22: Ensure secret-tool store passes secret via stdin, never in argv."""
    from types import SimpleNamespace
    from app.config_store import keychain

    calls: list[tuple[list[str], object]] = []

    def fake_run(cmd, **kwargs):
        calls.append((list(cmd), kwargs.get("input")))
        return SimpleNamespace(returncode=0, stdout=b"", stderr=b"")

    monkeypatch.delenv("CORBASE_DISABLE_KEYCHAIN", raising=False)
    monkeypatch.setenv("DBUS_SESSION_BUS_ADDRESS", "unix:path=/run/user/1000/bus")
    with (
        patch.object(keychain.sys, "platform", "linux"),
        patch.object(keychain.shutil, "which", return_value="/usr/bin/secret-tool"),
        patch.object(keychain.subprocess, "run", side_effect=fake_run),
    ):
        keychain.set_secret("app.corbase.secrets", "gemini_api_key", "TOP-SECRET-VALUE")

    assert len(calls) == 1
    cmd, stdin_data = calls[0]
    assert "TOP-SECRET-VALUE" not in " ".join(cmd)
    assert stdin_data == b"TOP-SECRET-VALUE"


def test_open_ai_readonly_connection_blocks_writes_at_engine_level():
    """INFRA-22: DuckDB READ ONLY transaction blocks mutating SQL even bypassing regex."""
    import duckdb
    from app.db import open_ai_readonly_connection

    with open_ai_readonly_connection(dict_rows=True) as conn:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM metric_catalog").fetchone()
        assert row is not None and row["cnt"] > 0

        for stmt in (
            "INSERT INTO chat_sessions (title) VALUES ('evil')",
            "UPDATE chat_sessions SET title = 'evil'",
            "DELETE FROM chat_sessions",
            "CREATE TABLE _ai_evil_tbl (id INT)",
            "DROP TABLE metric_catalog",
            "SELECT nextval('seq_workouts_id')",
        ):
            with pytest.raises(duckdb.TransactionException):
                conn.execute(stmt)


def test_csp_header_and_testserver_host_gated(monkeypatch):
    with TestClient(app) as client:
        r_ok = client.get("/api/health")
        assert r_ok.status_code == 200
        headers_low = {k.lower(): v for k, v in r_ok.headers.items()}
        csp = headers_low.get("content-security-policy", "")
        assert "default-src 'self'" in csp
        assert "object-src 'none'" in csp
        assert "frame-ancestors 'none'" in csp

        # Outside pytest, Host: testserver must be rejected
        monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
        r_blocked = client.get("/api/health", headers={"Host": "testserver"})
        assert r_blocked.status_code == 403


def test_upload_path_rejects_symlinks_unauth_web_and_sanitizes_errors(tmp_path, monkeypatch):
    from app.config import get_settings

    real_csv = tmp_path / "real.csv"
    real_csv.write_text("Date,Metric,Value,Unit,Source\n", encoding="utf-8")
    link_csv = tmp_path / "link.csv"
    link_csv.symlink_to(real_csv)

    with TestClient(app) as client:
        # Symlink final component rejected before resolve()
        r_link = client.post("/api/ingest/upload-path", json={"path": str(link_csv)})
        assert r_link.status_code == 400
        assert "symlink" in r_link.json()["detail"].lower()

        # Parser exception detail is sanitized
        with patch("app.routers.ingest.ingest_csv_bytes", side_effect=RuntimeError("secret_internal_trace")):
            r_err = client.post("/api/ingest/upload-path", json={"path": str(real_csv)})
            assert r_err.status_code == 400
            assert r_err.json()["detail"] == "Failed to parse export file."
            assert "secret_internal_trace" not in r_err.text

        # Unauthenticated web mode (no CORBASE_TOKEN and no PYTEST_CURRENT_TEST) rejects upload-path
        cfg = get_settings()
        with patch.object(cfg, "corbase_token", ""):
            monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
            r_web = client.post(
                "/api/ingest/upload-path",
                json={"path": str(real_csv)},
                headers={"Host": "127.0.0.1"},
            )
            assert r_web.status_code == 403


def test_journal_get_latest_shareable_entry_respects_privacy(tmp_path):
    from app.config import get_settings
    from app.journal import store as jstore

    cfg = get_settings()
    with patch.object(cfg, "config_dir", tmp_path):
        jstore.upsert_entry("2026-01-10", ["alcohol"], "Older shareable note", share_with_ai=True)
        jstore.upsert_entry("2026-01-11", ["sex"], "", share_with_ai=True)
        jstore.upsert_entry("2026-01-12", ["alcohol"], "Private day", share_with_ai=False)

        latest = jstore.get_latest_shareable_entry(lang="en")
        assert latest is not None
        assert latest["day"] == "2026-01-10"
        assert latest["note_preview"] == "Older shareable note"
        assert "Alcohol" in latest["tags"]


def test_watcher_prunes_stale_size_cache_entries(tmp_path):
    from app.config import get_settings
    from app.ingest.watcher import InboxWatcher

    cfg = get_settings()
    inbox = tmp_path / "inbox"
    inbox.mkdir()
    sample = inbox / "corbase-test.csv"
    sample.write_text("Date,Metric,Value,Unit,Source\n", encoding="utf-8")

    w = InboxWatcher()
    with (
        patch.object(cfg, "inbox_dir", inbox),
        patch.object(cfg, "downloads_dir", tmp_path / "dl_missing"),
        patch.object(cfg, "icloud_root_dir", tmp_path / "ic_missing"),
        patch.object(cfg, "corbase_icloud_dir", tmp_path / "cic_missing"),
    ):
        w.scan_once()
        assert str(sample) in w._size_cache
        sample.unlink()
        w.scan_once()
        assert str(sample) not in w._size_cache
