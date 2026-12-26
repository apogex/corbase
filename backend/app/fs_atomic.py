"""Shared atomic file I/O helpers with fsync, best-effort chmod, and safe replacement."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any, BinaryIO, Optional


def safe_chmod(path: str | Path, mode: int = 0o600) -> None:
    """Best-effort chmod that ignores PermissionError/EROFS on cloud/network filesystems."""
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def atomic_write_bytes(dest: Path, data: bytes, *, mode: Optional[int] = 0o600) -> None:
    """Write raw bytes to dest atomically using mkstemp + fsync + os.replace."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dest.stem}_",
        suffix=f"{dest.suffix}.tmp",
        dir=str(dest.parent),
    )
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        if mode is not None:
            safe_chmod(tmp_name, mode)
        os.replace(tmp_name, dest)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def atomic_write_text(dest: Path, text: str, *, mode: Optional[int] = 0o600) -> None:
    """Write UTF-8 text to dest atomically using mkstemp + fsync + os.replace."""
    atomic_write_bytes(dest, text.encode("utf-8"), mode=mode)


def atomic_write_json(
    dest: Path,
    payload: Any,
    *,
    mode: Optional[int] = 0o600,
    ensure_ascii: bool = False,
    indent: int = 2,
) -> None:
    """Serialize payload as formatted JSON and write it atomically with trailing newline."""
    raw = json.dumps(payload, indent=indent, ensure_ascii=ensure_ascii) + "\n"
    atomic_write_text(dest, raw, mode=mode)


def atomic_copy_file(src: Path, dst: Path, *, mode: Optional[int] = 0o600) -> None:
    """Copy a small file to dst atomically with fsync."""
    atomic_write_bytes(dst, src.read_bytes(), mode=mode)


def atomic_stream_copy(
    src: Path,
    dst: Path,
    *,
    mode: Optional[int] = 0o600,
    chunk_bytes: int = 1024 * 1024,
) -> None:
    """Stream-copy a potentially large file (e.g. DuckDB) atomically with fsync."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{dst.stem}_",
        suffix=f"{dst.suffix}.tmp",
        dir=str(dst.parent),
    )
    try:
        with src.open("rb") as src_fh, os.fdopen(fd, "wb") as dst_fh:
            _copy_fh(src_fh, dst_fh, chunk_bytes)
            dst_fh.flush()
            os.fsync(dst_fh.fileno())
        if mode is not None:
            safe_chmod(tmp_name, mode)
        os.replace(tmp_name, dst)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _copy_fh(src_fh: BinaryIO, dst_fh: BinaryIO, chunk_bytes: int) -> None:
    shutil.copyfileobj(src_fh, dst_fh, length=chunk_bytes)
