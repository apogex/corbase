"""Unit tests for atomic filesystem helpers in app.fs_atomic."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path
from unittest.mock import patch

import pytest

from app import fs_atomic


def test_atomic_write_bytes_text_and_json_permissions(tmp_path: Path):
    bin_path = tmp_path / "nested" / "payload.bin"
    fs_atomic.atomic_write_bytes(bin_path, b"\x00\x01\x02corbase", mode=0o600)
    assert bin_path.read_bytes() == b"\x00\x01\x02corbase"
    assert stat.S_IMODE(os.stat(bin_path).st_mode) == 0o600

    # Overwrite existing file atomically
    fs_atomic.atomic_write_bytes(bin_path, b"updated", mode=0o600)
    assert bin_path.read_bytes() == b"updated"

    txt_path = tmp_path / "note.txt"
    fs_atomic.atomic_write_text(txt_path, "Привет, Corbase!\n", mode=0o600)
    assert txt_path.read_text(encoding="utf-8") == "Привет, Corbase!\n"
    assert stat.S_IMODE(os.stat(txt_path).st_mode) == 0o600

    json_path = tmp_path / "data.json"
    payload = {"ok": True, "label": "Бег"}
    fs_atomic.atomic_write_json(json_path, payload, mode=0o600, ensure_ascii=False)
    raw = json_path.read_text(encoding="utf-8")
    assert raw.endswith("\n")
    assert "Бег" in raw
    assert json.loads(raw) == payload
    assert stat.S_IMODE(os.stat(json_path).st_mode) == 0o600

    # No stray .tmp files left behind
    assert [p for p in tmp_path.rglob("*.tmp")] == []


def test_atomic_copy_and_stream_copy(tmp_path: Path):
    src = tmp_path / "source.bin"
    content = os.urandom(128 * 1024 + 17)
    src.write_bytes(content)

    dst_small = tmp_path / "copy_small.bin"
    fs_atomic.atomic_copy_file(src, dst_small, mode=0o600)
    assert dst_small.read_bytes() == content
    assert stat.S_IMODE(os.stat(dst_small).st_mode) == 0o600

    dst_stream = tmp_path / "sub" / "copy_stream.bin"
    fs_atomic.atomic_stream_copy(src, dst_stream, mode=0o600, chunk_bytes=16 * 1024)
    assert dst_stream.read_bytes() == content
    assert stat.S_IMODE(os.stat(dst_stream).st_mode) == 0o600
    assert [p for p in tmp_path.rglob("*.tmp")] == []


def test_atomic_write_and_stream_copy_clean_up_temp_on_failure(tmp_path: Path):
    dest = tmp_path / "target.txt"
    dest.write_text("original", encoding="utf-8")

    with patch("app.fs_atomic.os.replace", side_effect=OSError("disk full")):
        with pytest.raises(OSError, match="disk full"):
            fs_atomic.atomic_write_text(dest, "new content")

    assert dest.read_text(encoding="utf-8") == "original"
    assert [p for p in tmp_path.iterdir() if p.name.endswith(".tmp")] == []

    src = tmp_path / "src.bin"
    src.write_bytes(b"hello world")
    dst_stream = tmp_path / "stream.bin"
    with patch("app.fs_atomic._copy_fh", side_effect=RuntimeError("boom")):
        with pytest.raises(RuntimeError, match="boom"):
            fs_atomic.atomic_stream_copy(src, dst_stream)

    assert not dst_stream.exists()
    assert [p for p in tmp_path.iterdir() if p.name.endswith(".tmp")] == []


def test_safe_chmod_ignores_oserror(tmp_path: Path):
    missing = tmp_path / "does_not_exist"
    # Must not raise on OSError
    fs_atomic.safe_chmod(missing, 0o600)
