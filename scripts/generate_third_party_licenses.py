#!/usr/bin/env python3
"""Generate THIRD_PARTY_LICENSES.txt for Python, npm, and Rust dependencies.

Standard-library only. Exits non-zero if the generated output is empty or
missing required Python / npm sections.
"""

from __future__ import annotations

import argparse
import importlib.metadata as importlib_metadata
import json
import re
import subprocess
import sys
from collections import deque
from pathlib import Path
from typing import Iterable, Optional

_SEP = "=" * 78
_SUBSEP = "-" * 78
_REQ_NAME_RE = re.compile(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)")
_LICENSE_FILE_RE = re.compile(
    r"^(?:li[cs]en[cs]e|copying|notice|copyright)(?:[-_.].*)?$",
    re.IGNORECASE,
)


def _norm_pkg(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name.strip()).lower()


def _parse_requirements_names(req_file: Path) -> list[str]:
    names: list[str] = []
    if not req_file.is_file():
        return names
    for line in req_file.read_text(encoding="utf-8").splitlines():
        raw = line.split("#", 1)[0].strip()
        if not raw or raw.startswith("-"):
            continue
        m = _REQ_NAME_RE.match(raw)
        if m:
            names.append(m.group(1))
    return names


def _parse_dep_name(req_str: str) -> Optional[str]:
    """Return normalized dependency name if requirement is non-extra (always active)."""
    parts = req_str.split(";", 1)
    if len(parts) == 2 and re.search(r"\bextra\s*==", parts[1]):
        return None
    m = _REQ_NAME_RE.match(parts[0])
    return _norm_pkg(m.group(1)) if m else None


def _read_text_safe(path: Path, max_bytes: int = 200_000) -> str:
    try:
        data = path.read_bytes()[:max_bytes]
        return data.decode("utf-8", errors="replace").strip()
    except OSError:
        return ""


def _collect_dist_license_texts(dist: importlib_metadata.Distribution) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    seen_paths: set[str] = set()
    files = dist.files or []
    for f in files:
        # Look inside dist-info/licenses or top-level dist-info files
        name = Path(f.parts[-1]).name if f.parts else ""
        if not _LICENSE_FILE_RE.match(name):
            continue
        parts_lower = [p.lower() for p in f.parts]
        in_dist_info = any(p.endswith(".dist-info") for p in parts_lower)
        if not in_dist_info and len(f.parts) > 2:
            continue
        try:
            abs_path = Path(dist.locate_file(f))
        except Exception:
            continue
        key = str(abs_path)
        if key in seen_paths or not abs_path.is_file():
            continue
        seen_paths.add(key)
        text = _read_text_safe(abs_path)
        if text:
            found.append((str(f), text))
    return found


def _collect_dir_license_texts(directory: Path) -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    if not directory.is_dir():
        return found
    for entry in sorted(directory.iterdir()):
        if entry.is_file() and _LICENSE_FILE_RE.match(entry.name):
            text = _read_text_safe(entry)
            if text:
                found.append((entry.name, text))
    return found


def _license_from_metadata(dist: importlib_metadata.Distribution) -> str:
    meta = dist.metadata
    spdx = (meta.get("License-Expression") or "").strip()
    if spdx:
        return spdx
    lic = (meta.get("License") or "").strip()
    if lic and len(lic.splitlines()) == 1 and len(lic) <= 120:
        return lic
    classifiers = [
        c.split("::", 1)[-1].strip()
        for c in (meta.get_all("Classifier") or [])
        if c.startswith("License ::")
    ]
    if classifiers:
        return "; ".join(classifiers)
    if lic:
        return lic.splitlines()[0][:120]
    return "See license text below"


def _gather_python_section(repo_root: Path) -> tuple[str, int]:
    dist_map: dict[str, importlib_metadata.Distribution] = {}
    for d in importlib_metadata.distributions():
        name = d.metadata.get("Name")
        if name:
            dist_map[_norm_pkg(name)] = d

    seeds = _parse_requirements_names(repo_root / "backend" / "requirements.txt")
    # Also include bundled runtime/packaging components explicitly mentioned in corbase.spec
    seeds.extend(["certifi", "tzdata", "truststore", "pyinstaller"])

    visited: set[str] = set()
    queue: deque[str] = deque(_norm_pkg(s) for s in seeds)
    selected: list[importlib_metadata.Distribution] = []

    while queue:
        pkg = queue.popleft()
        if pkg in visited:
            continue
        visited.add(pkg)
        dist = dist_map.get(pkg)
        if dist is None:
            continue
        selected.append(dist)
        for req in dist.requires or []:
            dep = _parse_dep_name(req)
            if dep and dep not in visited:
                queue.append(dep)

    selected.sort(key=lambda d: (d.metadata.get("Name") or "").lower())

    lines: list[str] = [
        _SEP,
        "1. PYTHON RUNTIME & BUNDLED DEPENDENCIES",
        _SEP,
        "",
        "CPython Runtime",
        f"  Version: {sys.version.split()[0]}",
        "  License: PSF-2.0 (Python Software Foundation License Version 2)",
        "  Source:  https://www.python.org/",
        "",
        "PyInstaller Bootloader Exception",
        "  Corbase bundles its Python sidecar using PyInstaller (GPL-2.0-or-later with",
        "  the PyInstaller Bootloader Exception), which explicitly permits bundling",
        "  and distributing applications under any license of the author's choice.",
        "",
    ]

    for dist in selected:
        name = dist.metadata.get("Name") or "unknown"
        version = dist.version or "unknown"
        lic = _license_from_metadata(dist)
        homepage = (dist.metadata.get("Home-page") or "").strip()
        if not homepage:
            for pu in dist.metadata.get_all("Project-URL") or []:
                if any(k in pu.lower() for k in ("homepage", "repository", "source", "github")):
                    homepage = pu.split(",", 1)[-1].strip()
                    break

        lines.append(_SUBSEP)
        lines.append(f"{name} {version}")
        lines.append(f"  License: {lic}")
        if homepage:
            lines.append(f"  URL:     {homepage}")
        if _norm_pkg(name) == "certifi":
            lines.append("  Note:    Licensed under MPL-2.0; source at https://github.com/certifi/python-certifi")

        lic_files = _collect_dist_license_texts(dist)
        if lic_files:
            for rel, text in lic_files:
                lines.append("")
                lines.append(f"  --- {rel} ---")
                lines.append(text)
        else:
            raw_lic = (dist.metadata.get("License") or "").strip()
            if raw_lic and len(raw_lic.splitlines()) > 1:
                lines.append("")
                lines.append(raw_lic[:200_000])
        lines.append("")

    return "\n".join(lines), len(selected)


def _gather_npm_section(repo_root: Path) -> tuple[str, int]:
    lock_path = repo_root / "frontend" / "package-lock.json"
    node_modules = repo_root / "frontend" / "node_modules"
    if not lock_path.is_file():
        return "", 0

    lock_data = json.loads(lock_path.read_text(encoding="utf-8"))
    packages = lock_data.get("packages") or {}

    entries: list[tuple[str, str, str, Path]] = []
    for rel_key, meta in packages.items():
        if not rel_key.startswith("node_modules/"):
            continue
        if meta.get("dev") is True:
            continue
        name = rel_key.split("node_modules/")[-1]
        version = str(meta.get("version") or "unknown")
        lic = str(meta.get("license") or "See license text below")
        pkg_dir = repo_root / "frontend" / rel_key
        entries.append((name, version, lic, pkg_dir))

    # Fallback if a lockfile lacks full entries
    if not entries and node_modules.is_dir():
        for entry in sorted(node_modules.iterdir()):
            if entry.name.startswith("."):
                continue
            pkg_json = entry / "package.json"
            if pkg_json.is_file():
                meta = json.loads(pkg_json.read_text(encoding="utf-8"))
                entries.append((meta.get("name", entry.name), meta.get("version", "unknown"), str(meta.get("license", "")), entry))

    entries.sort(key=lambda item: (item[0].lower(), item[1]))

    lines: list[str] = [
        _SEP,
        "2. FRONTEND PRODUCTION DEPENDENCIES (npm)",
        _SEP,
        "",
    ]

    for name, version, lic, pkg_dir in entries:
        lines.append(_SUBSEP)
        lines.append(f"{name} {version}")
        lines.append(f"  License: {lic}")
        pkg_json = pkg_dir / "package.json"
        if pkg_json.is_file():
            try:
                pj = json.loads(pkg_json.read_text(encoding="utf-8"))
                author = pj.get("author")
                if isinstance(author, dict):
                    author = author.get("name")
                if author:
                    lines.append(f"  Author:  {author}")
                repo = pj.get("repository")
                if isinstance(repo, dict):
                    repo = repo.get("url")
                if repo:
                    lines.append(f"  URL:     {repo}")
            except (OSError, json.JSONDecodeError) as exc:
                print(
                    f"warning: failed to read {pkg_json}: {exc}",
                    file=sys.stderr,
                )
        for fname, text in _collect_dir_license_texts(pkg_dir):
            lines.append("")
            lines.append(f"  --- {fname} ---")
            lines.append(text)
        lines.append("")

    return "\n".join(lines), len(entries)


def _gather_rust_cargo_lock_fallback(cargo_lock: Path) -> list[tuple[str, str, str, list[str], str, Optional[Path]]]:
    if not cargo_lock.is_file():
        return []
    text = cargo_lock.read_text(encoding="utf-8")
    out: list[tuple[str, str, str, list[str], str, Optional[Path]]] = []
    for block in text.split("[[package]]")[1:]:
        name_m = re.search(r'^name\s*=\s*"([^"]+)"', block, re.MULTILINE)
        ver_m = re.search(r'^version\s*=\s*"([^"]+)"', block, re.MULTILINE)
        if not name_m or not ver_m:
            continue
        if name_m.group(1) == "corbase":
            continue
        out.append((name_m.group(1), ver_m.group(1), "See crate license in Cargo registry", [], "", None))
    return out


def _gather_rust_section(repo_root: Path) -> tuple[str, int]:
    manifest = repo_root / "src-tauri" / "Cargo.toml"
    crates: list[tuple[str, str, str, list[str], str, Optional[Path]]] = []

    fallback_reason: Optional[str] = None
    if manifest.is_file():
        try:
            proc = subprocess.run(
                ["cargo", "metadata", "--format-version", "1", "--manifest-path", str(manifest)],
                capture_output=True,
                text=True,
                check=False,
                timeout=120,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                meta = json.loads(proc.stdout)
                ws_members = set(meta.get("workspace_members") or [])
                seen: set[tuple[str, str]] = set()
                for pkg in meta.get("packages") or []:
                    if pkg.get("id") in ws_members:
                        continue
                    name = str(pkg.get("name") or "")
                    version = str(pkg.get("version") or "")
                    if not name or (name, version) in seen:
                        continue
                    seen.add((name, version))
                    lic = str(pkg.get("license") or "See license text below")
                    authors = [str(a) for a in (pkg.get("authors") or [])]
                    url = str(pkg.get("repository") or pkg.get("homepage") or "")
                    mpath = pkg.get("manifest_path")
                    cdir = Path(mpath).parent if mpath else None
                    crates.append((name, version, lic, authors, url, cdir))
            else:
                stderr_lines = proc.stderr.strip().splitlines()
                detail = stderr_lines[-1] if stderr_lines else f"exit code {proc.returncode}"
                fallback_reason = f"cargo metadata failed ({detail})"
        except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
            fallback_reason = f"cargo metadata failed ({exc})"
    else:
        fallback_reason = f"missing manifest {manifest}"

    if not crates:
        reason = fallback_reason or "cargo metadata returned no external crates"
        print(
            f"warning: {reason}; falling back to Cargo.lock",
            file=sys.stderr,
        )
        crates = _gather_rust_cargo_lock_fallback(repo_root / "src-tauri" / "Cargo.lock")

    crates.sort(key=lambda item: (item[0].lower(), item[1]))

    lines: list[str] = [
        _SEP,
        "3. RUST / TAURI DEPENDENCIES (Cargo)",
        _SEP,
        "",
    ]

    for name, version, lic, authors, url, cdir in crates:
        lines.append(_SUBSEP)
        lines.append(f"{name} {version}")
        lines.append(f"  License: {lic}")
        if authors:
            lines.append(f"  Authors: {', '.join(authors)}")
        if url:
            lines.append(f"  URL:     {url}")
        if cdir is not None:
            for fname, text in _collect_dir_license_texts(cdir):
                lines.append("")
                lines.append(f"  --- {fname} ---")
                lines.append(text)
        lines.append("")

    return "\n".join(lines), len(crates)


def generate(repo_root: Path, output_path: Path, *, skip_rust: bool = False) -> None:
    py_text, py_count = _gather_python_section(repo_root)
    npm_text, npm_count = _gather_npm_section(repo_root)
    rust_text, rust_count = ("", 0) if skip_rust else _gather_rust_section(repo_root)

    if py_count == 0:
        raise SystemExit("error: no Python runtime dependencies discovered.")
    if npm_count == 0:
        raise SystemExit("error: no npm production dependencies discovered.")

    header = [
        _SEP,
        "CORBASE — THIRD-PARTY SOFTWARE LICENSES AND NOTICES",
        _SEP,
        "",
        "Corbase itself is licensed under GNU AGPLv3 (AGPL-3.0-only).",
        "See the accompanying LICENSE file for the full text of the Corbase license.",
        "",
        "This file lists third-party open-source components bundled with Corbase:",
        f"  - Python runtime & dependencies: {py_count} packages (+ CPython PSF-2.0)",
        f"  - Frontend npm dependencies:     {npm_count} production packages",
    ]
    if not skip_rust:
        header.append(f"  - Rust / Tauri dependencies:     {rust_count} crates")
    header.append("")

    sections = ["\n".join(header), py_text, npm_text]
    if not skip_rust:
        sections.append(rust_text)

    content = "\n".join(sections).strip() + "\n"
    if not content.strip():
        raise SystemExit("error: generated THIRD_PARTY_LICENSES.txt is empty.")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(content, encoding="utf-8")


def main(argv: Optional[Iterable[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Generate THIRD_PARTY_LICENSES.txt for Corbase releases.")
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=Path(__file__).resolve().parents[1],
        help="Repository root directory",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "dist" / "licenses" / "THIRD_PARTY_LICENSES.txt",
        help="Output file path",
    )
    parser.add_argument(
        "--skip-rust",
        action="store_true",
        help="Skip Rust / Cargo metadata collection",
    )
    args = parser.parse_args(list(argv) if argv is not None else None)
    generate(args.repo_root.resolve(), args.output.resolve(), skip_rust=args.skip_rust)
    print(f"Generated {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
