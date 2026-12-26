"""Concurrency tests ensuring batch imports release DuckDB's global _write_lock."""

from __future__ import annotations

import csv
import io
import json
import threading
import uuid
import zipfile
from datetime import datetime, timedelta, timezone

import pytest

import app.ingest.corbase_zip as corbase_zip_mod
import app.ingest.xml_import as xml_import_mod
from app.db import get_writer_pool, open_ro_connection, open_writer_connection, refresh_sample_aggregates
from app.ingest.corbase_zip import ingest_corbase_zip_bytes
from app.ingest.xml_import import import_xml


def _make_xml_export(source_name: str, count: int) -> bytes:
    records = []
    base = datetime(2098, 3, 1, 8, 0, tzinfo=timezone.utc)
    for i in range(count):
        ts = (base + timedelta(minutes=i)).strftime("%Y-%m-%d %H:%M:%S +0000")
        records.append(
            f'  <Record type="HKQuantityTypeIdentifierHeartRate" '
            f'sourceName="{source_name}" unit="count/min" '
            f'startDate="{ts}" endDate="{ts}" value="{60 + i}" />'
        )
    body = "\n".join(records)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<HealthData>\n"
        f"{body}\n"
        "</HealthData>\n"
    ).encode("utf-8")


def _make_corbase_zip(source_name: str, count: int) -> bytes:
    base = datetime(2098, 3, 2, 8, 0, tzinfo=timezone.utc)
    manifest = {
        "schema_version": 1,
        "format": "corbase-ios",
        "app_version": "1.0.0",
        "exported_at": "2098-03-02T09:00:00+00:00",
        "range_start": "2098-03-02T08:00:00+00:00",
        "range_end": "2098-03-02T09:00:00+00:00",
        "device_tz": "UTC",
        "counts": {"samples": count},
    }
    csv_buf = io.StringIO()
    writer = csv.writer(csv_buf)
    writer.writerow(
        ["metric_code", "start_at", "end_at", "value_num", "value_text", "unit", "source_name", "device"]
    )
    for i in range(count):
        ts = (base + timedelta(minutes=i)).isoformat()
        writer.writerow(
            [
                "HKQuantityTypeIdentifierHeartRate",
                ts,
                ts,
                str(65 + i),
                "",
                "count/min",
                source_name,
                "TestWatch",
            ]
        )

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("manifest.json", json.dumps(manifest).encode("utf-8"))
        zf.writestr("samples.csv", csv_buf.getvalue().encode("utf-8"))
    return out.getvalue()


def _cleanup_synthetic(
    *,
    sources: list[str],
    filenames: list[str],
    session_ids: list[object],
    refresh_range: tuple[datetime, datetime] | None = None,
) -> None:
    with open_writer_connection() as conn:
        for src in sources:
            conn.execute("DELETE FROM health_samples WHERE source_name = ?", (src,))
        for fname in filenames:
            conn.execute("DELETE FROM ingest_log WHERE filename = ?", (fname,))
        for sid in session_ids:
            conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (sid,))
            conn.execute("DELETE FROM chat_sessions WHERE id = ?", (sid,))
        if refresh_range is not None:
            refresh_sample_aggregates(conn, refresh_range[0], refresh_range[1])
        conn.commit()


def test_xml_import_releases_write_lock_between_batches(tmp_path, monkeypatch):
    tag = uuid.uuid4().hex[:8]
    source_name = f"TestConcurrencyXML-{tag}"
    filename = f"concurrency-{tag}.xml"
    xml_path = tmp_path / filename
    xml_path.write_bytes(_make_xml_export(source_name, 12))

    monkeypatch.setattr(xml_import_mod, "BATCH_SIZE", 4)

    mid_import_ready = threading.Event()
    concurrent_write_done = threading.Event()
    triggered = False
    trigger_lock = threading.Lock()
    thread_errors: list[BaseException] = []
    session_ids: list[object] = []

    orig_parse_timestamp = xml_import_mod.parse_timestamp

    def _wrapped_parse_timestamp(raw: str | None):
        nonlocal triggered
        if raw and raw.startswith("2098-03-01 08:04:00"):
            with trigger_lock:
                should_trigger = not triggered
                if should_trigger:
                    triggered = True
            if should_trigger:
                mid_import_ready.set()
                assert concurrent_write_done.wait(timeout=5.0), (
                    "Concurrent chat write was blocked by XML import holding _write_lock"
                )
        return orig_parse_timestamp(raw)

    monkeypatch.setattr(xml_import_mod, "parse_timestamp", _wrapped_parse_timestamp)

    def _concurrent_chat_writer() -> None:
        try:
            if not mid_import_ready.wait(timeout=5.0):
                raise TimeoutError("XML import never reached batch boundary")
            with get_writer_pool().connection() as conn:
                row = conn.execute(
                    "INSERT INTO chat_sessions (title) VALUES (?) RETURNING id",
                    (f"Concurrent XML {tag}",),
                ).fetchone()
                sid = row["id"]
                session_ids.append(sid)
                conn.execute(
                    "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)",
                    (sid, "Hello during XML import"),
                )
                conn.commit()
            concurrent_write_done.set()
        except BaseException as exc:  # pragma: no cover - surfaced via assertion below
            thread_errors.append(exc)
            concurrent_write_done.set()

    writer_thread = threading.Thread(target=_concurrent_chat_writer, daemon=True)
    writer_thread.start()
    try:
        result = import_xml(xml_path, force=True, display_filename=filename)
        writer_thread.join(timeout=5.0)
        assert not writer_thread.is_alive()
        assert not thread_errors, f"Concurrent writer failed: {thread_errors!r}"
        assert triggered is True
        assert result["status"] == "success"
        assert result["rows_inserted"] == 12
        assert len(session_ids) == 1

        with open_ro_connection() as conn:
            sample_cnt = conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = ?",
                (source_name,),
            ).fetchone()[0]
            msg_cnt = conn.execute(
                "SELECT COUNT(*) FROM chat_messages WHERE session_id = ?",
                (session_ids[0],),
            ).fetchone()[0]
        assert sample_cnt == 12
        assert msg_cnt == 1
    finally:
        writer_thread.join(timeout=1.0)
        _cleanup_synthetic(
            sources=[source_name],
            filenames=[filename],
            session_ids=session_ids,
            refresh_range=(
                datetime(2098, 2, 28, tzinfo=timezone.utc),
                datetime(2098, 3, 2, tzinfo=timezone.utc),
            ),
        )


def test_corbase_zip_releases_write_lock_between_batches(monkeypatch):
    tag = uuid.uuid4().hex[:8]
    source_name = f"TestConcurrencyZIP-{tag}"
    filename = f"corbase-concurrency-{tag}.zip"
    raw_zip = _make_corbase_zip(source_name, 12)

    monkeypatch.setattr(corbase_zip_mod, "_BATCH_SIZE", 4)

    mid_import_ready = threading.Event()
    concurrent_write_done = threading.Event()
    triggered = False
    trigger_lock = threading.Lock()
    thread_errors: list[BaseException] = []
    session_ids: list[object] = []

    orig_parse_timestamp = corbase_zip_mod.parse_timestamp

    def _wrapped_parse_timestamp(raw: str | None):
        nonlocal triggered
        if raw == "2098-03-02T08:04:00+00:00":
            with trigger_lock:
                should_trigger = not triggered
                if should_trigger:
                    triggered = True
            if should_trigger:
                mid_import_ready.set()
                assert concurrent_write_done.wait(timeout=5.0), (
                    "Concurrent chat write was blocked by Corbase ZIP import holding _write_lock"
                )
        return orig_parse_timestamp(raw)

    monkeypatch.setattr(corbase_zip_mod, "parse_timestamp", _wrapped_parse_timestamp)

    def _concurrent_chat_writer() -> None:
        try:
            if not mid_import_ready.wait(timeout=5.0):
                raise TimeoutError("Corbase ZIP import never reached batch boundary")
            with get_writer_pool().connection() as conn:
                row = conn.execute(
                    "INSERT INTO chat_sessions (title) VALUES (?) RETURNING id",
                    (f"Concurrent ZIP {tag}",),
                ).fetchone()
                sid = row["id"]
                session_ids.append(sid)
                conn.execute(
                    "INSERT INTO chat_messages (session_id, role, content) VALUES (?, 'user', ?)",
                    (sid, "Hello during ZIP import"),
                )
                conn.commit()
            concurrent_write_done.set()
        except BaseException as exc:  # pragma: no cover - surfaced via assertion below
            thread_errors.append(exc)
            concurrent_write_done.set()

    writer_thread = threading.Thread(target=_concurrent_chat_writer, daemon=True)
    writer_thread.start()
    try:
        result = ingest_corbase_zip_bytes(raw_zip, filename=filename)
        writer_thread.join(timeout=5.0)
        assert not writer_thread.is_alive()
        assert not thread_errors, f"Concurrent writer failed: {thread_errors!r}"
        assert triggered is True
        assert result["status"] == "success"
        assert result["rows_inserted"] == 12
        assert len(session_ids) == 1

        with open_ro_connection() as conn:
            sample_cnt = conn.execute(
                "SELECT COUNT(*) FROM health_samples WHERE source_name = ?",
                (source_name,),
            ).fetchone()[0]
            msg_cnt = conn.execute(
                "SELECT COUNT(*) FROM chat_messages WHERE session_id = ?",
                (session_ids[0],),
            ).fetchone()[0]
        assert sample_cnt == 12
        assert msg_cnt == 1
    finally:
        writer_thread.join(timeout=1.0)
        _cleanup_synthetic(
            sources=[source_name],
            filenames=[filename],
            session_ids=session_ids,
            refresh_range=(
                datetime(2098, 3, 1, tzinfo=timezone.utc),
                datetime(2098, 3, 3, tzinfo=timezone.utc),
            ),
        )


def test_import_error_releases_write_lock_and_records_error_status(tmp_path, monkeypatch):
    tag = uuid.uuid4().hex[:8]
    xml_source = f"TestErrXML-{tag}"
    xml_filename = f"err-{tag}.xml"
    xml_path = tmp_path / xml_filename
    xml_path.write_bytes(_make_xml_export(xml_source, 8))

    zip_source = f"TestErrZIP-{tag}"
    zip_filename = f"corbase-err-{tag}.zip"
    raw_zip = _make_corbase_zip(zip_source, 8)

    monkeypatch.setattr(xml_import_mod, "BATCH_SIZE", 4)
    monkeypatch.setattr(corbase_zip_mod, "_BATCH_SIZE", 4)

    orig_flush_samples = xml_import_mod._flush_samples
    xml_calls = 0

    def _failing_flush_samples(*args, **kwargs):
        nonlocal xml_calls
        xml_calls += 1
        if xml_calls == 2:
            raise RuntimeError("boom-xml")
        return orig_flush_samples(*args, **kwargs)

    orig_insert_samples = corbase_zip_mod._insert_health_samples
    zip_calls = 0

    def _failing_insert_samples(*args, **kwargs):
        nonlocal zip_calls
        zip_calls += 1
        if zip_calls == 2:
            raise RuntimeError("boom-zip")
        return orig_insert_samples(*args, **kwargs)

    monkeypatch.setattr(xml_import_mod, "_flush_samples", _failing_flush_samples)
    monkeypatch.setattr(corbase_zip_mod, "_insert_health_samples", _failing_insert_samples)

    try:
        with pytest.raises(RuntimeError, match="boom-xml"):
            import_xml(xml_path, force=True, display_filename=xml_filename)

        with open_writer_connection() as conn:
            row = conn.execute(
                "SELECT status, error_message FROM ingest_log WHERE filename = ? ORDER BY id DESC LIMIT 1",
                (xml_filename,),
            ).fetchone()
        assert row is not None
        assert row[0] == "error"
        assert "boom-xml" in (row[1] or "")

        with pytest.raises(RuntimeError, match="boom-zip"):
            ingest_corbase_zip_bytes(raw_zip, filename=zip_filename)

        with open_writer_connection() as conn:
            row = conn.execute(
                "SELECT status, error_message FROM ingest_log WHERE filename = ? ORDER BY id DESC LIMIT 1",
                (zip_filename,),
            ).fetchone()
        assert row is not None
        assert row[0] == "error"
        assert "boom-zip" in (row[1] or "")
    finally:
        _cleanup_synthetic(
            sources=[xml_source, zip_source],
            filenames=[xml_filename, zip_filename],
            session_ids=[],
        )
