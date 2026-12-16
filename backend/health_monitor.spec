# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller --onedir specification for the Health Monitor FastAPI/DuckDB sidecar."""

from __future__ import annotations

from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

backend_dir = Path(SPECPATH).resolve()
repo_root = backend_dir.parent

datas: list[tuple[str, str]] = []

migrations_dir = repo_root / "db" / "duckdb_migrations"
for sql_file in sorted(migrations_dir.glob("*.sql")):
    datas.append((str(sql_file), "db/duckdb_migrations"))

frontend_dist = repo_root / "frontend" / "dist"
if (frontend_dist / "index.html").is_file():
    datas.append((str(frontend_dist), "frontend/dist"))

datas += collect_data_files("tzdata")
datas += collect_data_files("certifi")
datas += copy_metadata("google-genai")
datas += copy_metadata("duckdb")

hiddenimports = sorted(
    set(
        [
            "duckdb",
            "yaml",
            "tzdata",
            "zoneinfo",
            "multipart",
            "python_multipart",
            "uvloop",
            "httptools",
            "websockets",
            "watchfiles",
            "h11",
            "anyio",
            "sniffio",
            "httpx",
            "httpcore",
            "truststore",
            "google.genai",
            "google.genai.types",
            "pydantic",
            "pydantic_settings",
            "pydantic_core",
            "_cffi_backend",
        ]
        + collect_submodules("app")
        + collect_submodules("uvicorn")
        + collect_submodules("lxml")
        + collect_submodules("cryptography")
        + collect_submodules("google.genai")
        + collect_submodules("google.auth")
    )
)

a = Analysis(
    [str(backend_dir / "app" / "server.py")],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "_pytest", "tkinter", "_tkinter"],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="health-monitor-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="health-monitor-backend",
)
