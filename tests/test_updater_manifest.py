"""Tests for scripts/generate_updater_manifest.py."""

from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve().parents[1] / "scripts" / "generate_updater_manifest.py"


def _load_module():
    spec = importlib.util.spec_from_file_location("generate_updater_manifest", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_build_updater_manifest_macos_and_linux(tmp_path: Path):
    mod = _load_module()
    assets = tmp_path / "assets"
    assets.mkdir()
    (assets / "Corbase_1.2.0_aarch64.app.tar.gz").write_bytes(b"mac-tar")
    (assets / "Corbase_1.2.0_aarch64.app.tar.gz.sig").write_text("MAC_SIG_123\n", encoding="utf-8")
    (assets / "Corbase_1.2.0_amd64.AppImage").write_bytes(b"linux-appimage")
    (assets / "Corbase_1.2.0_amd64.AppImage.sig").write_text("LINUX_SIG_456\n", encoding="utf-8")

    manifest = mod.build_updater_manifest(
        "v1.2.0",
        assets,
        repo="apogex/corbase",
        notes="## Highlights\n- Faster sync\n",
        pub_date="2026-12-20T10:00:00Z",
    )
    assert manifest is not None
    assert manifest["version"] == "1.2.0"
    assert manifest["notes"] == "## Highlights\n- Faster sync"
    assert manifest["pub_date"] == "2026-12-20T10:00:00Z"
    assert set(manifest["platforms"].keys()) == {"darwin-aarch64", "linux-x86_64"}
    assert manifest["platforms"]["darwin-aarch64"] == {
        "signature": "MAC_SIG_123",
        "url": "https://github.com/apogex/corbase/releases/download/v1.2.0/Corbase_1.2.0_aarch64.app.tar.gz",
    }
    assert manifest["platforms"]["linux-x86_64"] == {
        "signature": "LINUX_SIG_456",
        "url": "https://github.com/apogex/corbase/releases/download/v1.2.0/Corbase_1.2.0_amd64.AppImage",
    }


def test_build_updater_manifest_skips_unsigned_and_supports_optional_cli(tmp_path: Path):
    mod = _load_module()
    assets = tmp_path / "assets"
    assets.mkdir()
    # Artifact without .sig must be skipped.
    (assets / "Corbase_1.2.0_aarch64.app.tar.gz").write_bytes(b"unsigned")

    assert mod.build_updater_manifest("1.2.0", assets) is None

    out = tmp_path / "latest.json"
    res = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--version",
            "1.2.0",
            "--assets-dir",
            str(assets),
            "--output",
            str(out),
            "--optional",
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res.returncode == 0
    assert not out.exists()

    # Now add a signed Linux AppImage + notes file and verify CLI output.
    (assets / "Corbase_1.2.0_amd64.AppImage").write_bytes(b"appimage")
    (assets / "Corbase_1.2.0_amd64.AppImage.sig").write_text("SIG_ONLY_LINUX", encoding="utf-8")
    notes_file = tmp_path / "notes.md"
    notes_file.write_text("Release notes body\n", encoding="utf-8")

    res2 = subprocess.run(
        [
            sys.executable,
            str(SCRIPT_PATH),
            "--version",
            "v1.2.0",
            "--assets-dir",
            str(assets),
            "--notes-file",
            str(notes_file),
            "--output",
            str(out),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res2.returncode == 0
    parsed = json.loads(out.read_text(encoding="utf-8"))
    assert parsed["version"] == "1.2.0"
    assert parsed["notes"] == "Release notes body"
    assert list(parsed["platforms"].keys()) == ["linux-x86_64"]
