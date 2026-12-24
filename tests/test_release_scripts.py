"""Tests for release helper scripts (CHANGELOG extraction)."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT_PATH = REPO_ROOT / "scripts" / "extract_changelog.py"
CHANGELOG_PATH = REPO_ROOT / "CHANGELOG.md"


def test_extract_changelog_existing_version(tmp_path: Path):
    out_file = tmp_path / "notes.md"
    proc = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--version",
            "1.0.2",
            "--changelog",
            str(CHANGELOG_PATH),
            "--output",
            str(out_file),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    text = out_file.read_text(encoding="utf-8")
    assert "### Fixed" in text
    assert "Apple Health `export.zip` with ECG CSVs" in text
    assert "## [1.0.1]" not in text
    assert "https://github.com/apogex/corbase/compare/v1.0.1...v1.0.2" in text
    assert "CHANGELOG.md" in text


def test_extract_changelog_v_prefix_and_1_0_0(tmp_path: Path):
    out_file = tmp_path / "notes-100.md"
    proc = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--version",
            "v1.0.0",
            "--changelog",
            str(CHANGELOG_PATH),
            "--output",
            str(out_file),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    text = out_file.read_text(encoding="utf-8")
    assert "First public standalone desktop release" in text
    assert "### Sports Science & Analytics" in text
    assert "[1.0.2]:" not in text
    assert "https://github.com/apogex/corbase/releases/tag/v1.0.0" in text


def test_extract_changelog_missing_version_returns_nonzero(tmp_path: Path):
    out_file = tmp_path / "missing.md"
    proc = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--version",
            "9.9.9",
            "--changelog",
            str(CHANGELOG_PATH),
            "--output",
            str(out_file),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode != 0
    assert not out_file.exists()


def test_generate_third_party_licenses(tmp_path: Path):
    out_file = tmp_path / "THIRD_PARTY_LICENSES.txt"
    script = REPO_ROOT / "scripts" / "generate_third_party_licenses.py"
    proc = subprocess.run(
        [
            sys.executable,
            str(script),
            "--repo-root",
            str(REPO_ROOT),
            "--output",
            str(out_file),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr
    text = out_file.read_text(encoding="utf-8")
    assert "PYTHON RUNTIME & BUNDLED DEPENDENCIES" in text
    assert "PSF-2.0" in text
    assert "PyInstaller Bootloader Exception" in text
    assert "MPL-2.0" in text
    assert "certifi" in text
    assert "fastapi" in text.lower()
    assert "duckdb" in text.lower()
    assert "FRONTEND PRODUCTION DEPENDENCIES (npm)" in text
    assert "react" in text.lower()
    assert "echarts" in text.lower()
    assert "RUST / TAURI DEPENDENCIES (Cargo)" in text
    assert "tauri" in text.lower()
