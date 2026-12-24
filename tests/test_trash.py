"""Tests for cross-platform OS Trash helper (INFRA-17)."""

from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

from app.ingest.trash import _trash_linux_xdg, move_to_trash


def test_xdg_trash_creates_info_and_handles_collisions(tmp_path: Path):
    data_home = tmp_path / "xdg_data"
    src_dir = tmp_path / "src"
    src_dir.mkdir()

    f1 = src_dir / "export sample.csv"
    f1.write_text("first", encoding="utf-8")
    trashed1 = _trash_linux_xdg(f1, data_home=data_home)

    assert not f1.exists()
    assert trashed1.is_file()
    assert trashed1.read_text(encoding="utf-8") == "first"
    info1 = data_home / "Trash" / "info" / f"{trashed1.name}.trashinfo"
    assert info1.is_file()
    info_text = info1.read_text(encoding="utf-8")
    assert info_text.startswith("[Trash Info]\n")
    assert "export%20sample.csv" in info_text
    assert "DeletionDate=" in info_text

    # Same filename again -> collision-safe numbering without overwriting
    f2 = src_dir / "export sample.csv"
    f2.write_text("second", encoding="utf-8")
    trashed2 = _trash_linux_xdg(f2, data_home=data_home)

    assert not f2.exists()
    assert trashed2 != trashed1
    assert trashed2.read_text(encoding="utf-8") == "second"
    assert trashed1.read_text(encoding="utf-8") == "first"
    assert (data_home / "Trash" / "info" / f"{trashed2.name}.trashinfo").is_file()


def test_move_to_trash_missing_file_returns_none(tmp_path: Path):
    missing = tmp_path / "does_not_exist.zip"
    assert move_to_trash(missing) is None


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS NSFileManager Trash test")
def test_macos_move_to_trash_and_cleanup(tmp_path: Path):
    target = tmp_path / f"corbase_trash_test_{uuid.uuid4().hex[:8]}.csv"
    target.write_text("trash-me", encoding="utf-8")
    trashed: Path | None = None
    try:
        trashed = move_to_trash(target)
        assert not target.exists()
        assert trashed is not None
        assert trashed.exists()
        assert trashed.read_text(encoding="utf-8") == "trash-me"
    finally:
        # Clean up our synthetic test file so host Trash is not polluted.
        if trashed is not None and trashed.exists():
            trashed.unlink(missing_ok=True)
