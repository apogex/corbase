"""Tests for cross-platform OS Trash helper (INFRA-17)."""

from __future__ import annotations

import sys
import uuid
from pathlib import Path
from urllib.parse import quote

import pytest

from app.ingest.trash import (
    _abs_no_follow,
    _trash_linux_xdg,
    _trash_macos_fallback,
    move_to_trash,
)
from app.ingest.watcher import InboxWatcher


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


def test_watcher_skips_symlinks(tmp_path: Path):
    inbox = tmp_path / "inbox"
    outside = tmp_path / "outside"
    inbox.mkdir()
    outside.mkdir()

    real_file = inbox / "real.csv"
    real_file.write_text("col\n1\n", encoding="utf-8")

    external_target = outside / "secret.csv"
    external_target.write_text("secret", encoding="utf-8")
    symlink_file = inbox / "link.csv"
    symlink_file.symlink_to(external_target)

    watcher = InboxWatcher()
    ready, stubs, ignored = watcher._collect_stable_files(
        inbox,
        source_kind="healthsave",
        force_immediate=True,
    )

    ready_paths = [p for p, _ in ready]
    assert real_file in ready_paths
    assert symlink_file not in ready_paths
    assert stubs == []
    assert ignored == []


def test_abs_no_follow_preserves_symlink_name(tmp_path: Path):
    outside = tmp_path / "outside"
    outside.mkdir()
    target = outside / "target.csv"
    target.write_text("keep", encoding="utf-8")
    link = tmp_path / "link.csv"
    link.symlink_to(target)

    resolved = _abs_no_follow(link)
    assert resolved.name == "link.csv"
    assert resolved == tmp_path.resolve(strict=False) / "link.csv"
    assert resolved != target.resolve(strict=False)


def test_xdg_trash_does_not_follow_symlink_target(tmp_path: Path):
    data_home = tmp_path / "xdg_data"
    outside = tmp_path / "outside"
    src_dir = tmp_path / "src"
    outside.mkdir()
    src_dir.mkdir()

    target = outside / "secret_target.csv"
    target.write_text("do-not-delete", encoding="utf-8")
    link = src_dir / "linked.csv"
    link.symlink_to(target)

    trashed = _trash_linux_xdg(link, data_home=data_home)

    assert not link.is_symlink()
    assert target.is_file()
    assert target.read_text(encoding="utf-8") == "do-not-delete"
    assert trashed.is_symlink()
    info = data_home / "Trash" / "info" / f"{trashed.name}.trashinfo"
    info_text = info.read_text(encoding="utf-8")
    expected_path = quote(str(_abs_no_follow(link)), safe="/")
    assert f"Path={expected_path}\n" in info_text
    assert "secret_target.csv" not in info_text


def test_xdg_trash_respects_env_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    custom_xdg = tmp_path / "custom_xdg"
    src_file = tmp_path / "sample.csv"
    src_file.write_text("env-test", encoding="utf-8")
    monkeypatch.setenv("XDG_DATA_HOME", str(custom_xdg))

    trashed = _trash_linux_xdg(src_file)

    assert not src_file.exists()
    assert trashed.parent == custom_xdg / "Trash" / "files"
    assert trashed.read_text(encoding="utf-8") == "env-test"
    assert (custom_xdg / "Trash" / "info" / f"{trashed.name}.trashinfo").is_file()


def test_xdg_trash_rolls_back_trashinfo_on_move_failure(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    data_home = tmp_path / "xdg_data"
    src_file = tmp_path / "fail_move.csv"
    src_file.write_text("stay-put", encoding="utf-8")

    def _boom(src: str, dst: str) -> None:
        raise OSError("simulated move failure")

    monkeypatch.setattr("app.ingest.trash.shutil.move", _boom)

    with pytest.raises(OSError, match="simulated move failure"):
        _trash_linux_xdg(src_file, data_home=data_home)

    assert src_file.is_file()
    assert src_file.read_text(encoding="utf-8") == "stay-put"
    assert list((data_home / "Trash" / "info").iterdir()) == []
    assert list((data_home / "Trash" / "files").iterdir()) == []


def test_macos_fallback_avoids_overwriting_existing_file(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
):
    fake_home = tmp_path / "home"
    trash_dir = fake_home / ".Trash"
    trash_dir.mkdir(parents=True)
    existing = trash_dir / "dup.csv"
    existing.write_text("original", encoding="utf-8")

    src = tmp_path / "dup.csv"
    src.write_text("incoming", encoding="utf-8")
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: fake_home))

    dest = _trash_macos_fallback(src)

    assert not src.exists()
    assert dest != existing
    assert dest.name == "dup 2.csv"
    assert existing.read_text(encoding="utf-8") == "original"
    assert dest.read_text(encoding="utf-8") == "incoming"


@pytest.mark.skipif(sys.platform != "darwin", reason="macOS NSFileManager Trash test")
def test_macos_move_to_trash_symlink_preserves_target(tmp_path: Path):
    target = tmp_path / f"corbase_target_{uuid.uuid4().hex[:8]}.csv"
    target.write_text("preserve-me", encoding="utf-8")
    link = tmp_path / f"corbase_link_{uuid.uuid4().hex[:8]}.csv"
    link.symlink_to(target)
    trashed: Path | None = None
    try:
        trashed = move_to_trash(link)
        assert not link.is_symlink()
        assert target.is_file()
        assert target.read_text(encoding="utf-8") == "preserve-me"
        assert trashed is not None
        assert trashed.is_symlink()
    finally:
        if trashed is not None and trashed.is_symlink():
            trashed.unlink(missing_ok=True)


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
