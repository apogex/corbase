# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller --onedir specification for the Corbase FastAPI/DuckDB sidecar."""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

backend_dir = Path(SPECPATH).resolve()
repo_root = backend_dir.parent

datas: list[tuple[str, str]] = []

license_file = repo_root / "LICENSE"
if license_file.is_file():
    datas.append((str(license_file), "."))

third_party_file = repo_root / "dist" / "licenses" / "THIRD_PARTY_LICENSES.txt"
if third_party_file.is_file():
    datas.append((str(third_party_file), "."))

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
            "h11",
            "anyio",
            "sniffio",
            "truststore",
            "lxml.etree",
            "lxml._elementpath",
            "google.genai",
            "google.genai.types",
            "pydantic",
            "pydantic_settings",
            "pydantic_core",
            "_cffi_backend",
        ]
        + collect_submodules("app")
        + collect_submodules(
            "uvicorn",
            filter=lambda name: not any(
                tok in name
                for tok in (
                    "watchfilesreload",
                    ".websockets",
                    ".uvloop",
                    ".zuvloop",
                    ".httptools_impl",
                )
            ),
        )
        + collect_submodules("cryptography")
        + collect_submodules(
            "google.genai",
            filter=lambda name: ".tests" not in name and not name.endswith(".tests"),
        )
    )
)

excludes = [
    "pytest",
    "_pytest",
    "tkinter",
    "_tkinter",
    "pygments",
    "setuptools",
    "pkg_resources",
    "_distutils_hack",
    "unittest",
    "doctest",
    "pydoc",
    "pydoc_data",
    "watchfiles",
    "uvloop",
    "httptools",
    "lxml.html",
    "lxml.objectify",
    "lxml.sax",
    "lxml.isoschematron",
    "lxml.cssselect",
    "google.genai.tests",
    "IPython",
    "matplotlib",
    "scipy",
]
if importlib.util.find_spec("httpx2") is not None:
    excludes.extend(["httpx", "httpcore"])

_STRIP_BINARIES = sys.platform.startswith("linux")

a = Analysis(
    [str(backend_dir / "app" / "server.py")],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=excludes,
    noarchive=False,
    optimize=1,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="corbase-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=_STRIP_BINARIES,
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
    strip=_STRIP_BINARIES,
    upx=False,
    upx_exclude=[],
    name="corbase-backend",
)
