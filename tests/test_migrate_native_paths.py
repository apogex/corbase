"""Tests for scripts/migrate_to_native_paths.py (configs + DuckDB copy into native paths)."""

from __future__ import annotations

import json
import os
import stat
import subprocess
import sys
from pathlib import Path

import duckdb

from app.config import get_settings

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRIPT = REPO_ROOT / "scripts" / "migrate_to_native_paths.py"


def _run(args: list[str], data_dir: Path) -> subprocess.CompletedProcess:
    env = dict(os.environ)
    env["HEALTH_MONITOR_DATA_DIR"] = str(data_dir)
    env.pop("HEALTH_MONITOR_CONFIG_DIR", None)
    return subprocess.run(
        [sys.executable, str(SCRIPT), *args],
        capture_output=True,
        text=True,
        env=env,
        cwd=str(REPO_ROOT),
        timeout=120,
    )


def test_migrate_configs_and_duckdb_into_native_paths(tmp_path: Path):
    src_cfg = tmp_path / "repo_config"
    src_cfg.mkdir()
    (src_cfg / "ai.json").write_text(json.dumps({"api_key": "AIzaSecret", "model": "m"}), encoding="utf-8")
    (src_cfg / "storage.json").write_text(json.dumps({"mode": "local", "configs_subfolder": "x"}), encoding="utf-8")
    (src_cfg / "journal.json").write_text(json.dumps({"version": 1, "entries": {}}), encoding="utf-8")
    (src_cfg / "unrelated.txt").write_text("ignore me", encoding="utf-8")

    # Snapshot of the seeded test DB as migration source
    from app.db import checkpoint_and_copy

    src_db = tmp_path / "src.duckdb"
    checkpoint_and_copy(src_db)

    data_dir = tmp_path / "native"
    target_db = data_dir / "db" / "health.duckdb"

    # Dry run writes nothing
    dry = _run(["--from-duckdb", str(src_db), "--source-config-dir", str(src_cfg), "--dry-run"], data_dir)
    assert dry.returncode == 0, dry.stderr
    assert not target_db.exists()
    assert not (data_dir / "config" / "ai.json").exists()

    # Real run
    res = _run(["--from-duckdb", str(src_db), "--source-config-dir", str(src_cfg)], data_dir)
    assert res.returncode == 0, res.stderr
    for name in ("ai.json", "storage.json", "journal.json"):
        dst = data_dir / "config" / name
        assert dst.read_bytes() == (src_cfg / name).read_bytes()
        assert stat.S_IMODE(os.stat(dst).st_mode) == 0o600
    assert not (data_dir / "config" / "unrelated.txt").exists()
    assert src_cfg.joinpath("ai.json").exists()  # source untouched

    conn = duckdb.connect(str(target_db), read_only=True)
    try:
        assert conn.execute("SELECT COUNT(*) FROM health_samples").fetchone()[0] > 0
    finally:
        conn.close()

    # Second run refuses to overwrite existing DB
    again = _run(["--from-duckdb", str(src_db), "--source-config-dir", str(src_cfg)], data_dir)
    assert again.returncode == 1
    assert "already exists" in again.stderr

    # --overwrite backs up previous target DB first
    over = _run(["--from-duckdb", str(src_db), "--source-config-dir", str(src_cfg), "--overwrite"], data_dir)
    assert over.returncode == 0, over.stderr
    backups = list((data_dir / "backups").glob("*_pre_native_migration.duckdb"))
    assert len(backups) == 1

    # Invalid source DB rejected without touching target
    bad = tmp_path / "bad.duckdb"
    c = duckdb.connect(str(bad))
    c.execute("CREATE TABLE t (x INT)")
    c.close()
    rej = _run(["--from-duckdb", str(bad), "--skip-configs", "--overwrite"], data_dir)
    assert rej.returncode == 1
    assert "not a Health Monitor DuckDB" in rej.stderr
    assert target_db.exists()

    assert Path(get_settings().duckdb_path) != target_db
