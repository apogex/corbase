"""Regression tests ensuring heavy optional libraries are not imported at sidecar boot."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

_HEAVY_MODULES = (
    "pandas",
    "numpy",
    "lxml",
    "cryptography",
    "yaml",
    "google.genai",
)


def _backend_env(extra: dict[str, str] | None = None) -> dict[str, str]:
    repo_root = Path(__file__).resolve().parents[1]
    env = dict(os.environ)
    backend_path = str(repo_root / "backend")
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = f"{backend_path}{os.pathsep}{existing}" if existing else backend_path
    if extra:
        env.update(extra)
    return env


def test_boot_imports_stay_lean():
    script = (
        "import sys, app.server, app.main\n"
        f"heavy = {_HEAVY_MODULES!r}\n"
        "loaded = [m for m in heavy if m in sys.modules]\n"
        "assert not loaded, f'Heavy modules loaded at boot: {loaded}'\n"
        "print('OK')\n"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        env=_backend_env(),
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert proc.returncode == 0, f"stdout={proc.stdout}\nstderr={proc.stderr}"
    assert "OK" in proc.stdout


def test_summary_and_read_endpoints_do_not_load_heavy_libs(tmp_path: Path):
    data_dir = tmp_path / "data"
    cfg_dir = tmp_path / "config"
    db_path = tmp_path / "test.duckdb"
    data_dir.mkdir(parents=True, exist_ok=True)
    cfg_dir.mkdir(parents=True, exist_ok=True)

    script = (
        "import sys\n"
        "from fastapi.testclient import TestClient\n"
        "from app.main import app\n"
        "with TestClient(app) as client:\n"
        "    for ep in ('/api/health', '/api/categories', '/api/summary', '/api/ingest/status'):\n"
        "        r = client.get(ep)\n"
        "        assert r.status_code == 200, f'{ep} returned {r.status_code}: {r.text}'\n"
        f"heavy = {_HEAVY_MODULES!r}\n"
        "loaded = [m for m in heavy if m in sys.modules]\n"
        "assert not loaded, f'Heavy modules loaded during read endpoints: {loaded}'\n"
        "print('OK')\n"
    )
    env = _backend_env(
        {
            "CORBASE_DATA_DIR": str(data_dir),
            "CORBASE_CONFIG_DIR": str(cfg_dir),
            "CORBASE_DB_PATH": str(db_path),
            "CORBASE_TOKEN": "",
        }
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert proc.returncode == 0, f"stdout={proc.stdout}\nstderr={proc.stderr}"
    assert "OK" in proc.stdout
