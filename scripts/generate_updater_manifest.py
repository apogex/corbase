#!/usr/bin/env python3
"""Generate Tauri v2 updater manifest (latest.json) from signed release artifacts."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

DEFAULT_REPO = "apogex/corbase"


def _utc_now_rfc3339() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_updater_manifest(
    version: str,
    assets_dir: Path,
    *,
    repo: str = DEFAULT_REPO,
    notes: str = "",
    pub_date: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    """Build a Tauri v2 updater JSON manifest, or return None if no signed artifacts exist."""
    clean_version = version.lstrip("v").strip()
    if not clean_version:
        raise ValueError("Version must not be empty.")

    clean_repo = repo.strip().strip("/")
    if not clean_repo or "/" not in clean_repo:
        raise ValueError(f"Invalid GitHub repository slug: {repo!r}")

    candidates: tuple[tuple[str, str], ...] = (
        ("darwin-aarch64", f"Corbase_{clean_version}_aarch64.app.tar.gz"),
        ("linux-x86_64", f"Corbase_{clean_version}_amd64.AppImage"),
    )

    platforms: dict[str, dict[str, str]] = {}
    for target, filename in candidates:
        artifact = assets_dir / filename
        sig_file = assets_dir / f"{filename}.sig"
        if not artifact.is_file() or not sig_file.is_file():
            continue
        signature = sig_file.read_text(encoding="utf-8").strip()
        if not signature:
            continue
        platforms[target] = {
            "signature": signature,
            "url": f"https://github.com/{clean_repo}/releases/download/v{clean_version}/{filename}",
        }

    if not platforms:
        return None

    return {
        "version": clean_version,
        "notes": notes.strip(),
        "pub_date": pub_date.strip() if pub_date and pub_date.strip() else _utc_now_rfc3339(),
        "platforms": platforms,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Tauri v2 latest.json updater manifest")
    parser.add_argument("--version", required=True, help="Release version (with or without leading v)")
    parser.add_argument("--assets-dir", type=Path, required=True, help="Directory with signed release assets")
    parser.add_argument("--notes-file", type=Path, default=None, help="Optional markdown release notes file")
    parser.add_argument("--repo", default=DEFAULT_REPO, help="GitHub owner/repo slug")
    parser.add_argument("--pub-date", default=None, help="Optional RFC3339 UTC publication timestamp")
    parser.add_argument("--output", type=Path, required=True, help="Output path for latest.json")
    parser.add_argument(
        "--optional",
        action="store_true",
        help="Exit 0 without writing output if no signed updater artifacts are found",
    )
    args = parser.parse_args()

    notes = ""
    if args.notes_file is not None and args.notes_file.is_file():
        notes = args.notes_file.read_text(encoding="utf-8")

    try:
        manifest = build_updater_manifest(
            args.version,
            args.assets_dir,
            repo=args.repo,
            notes=notes,
            pub_date=args.pub_date,
        )
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if manifest is None:
        if args.optional:
            print("No signed updater artifacts found; skipping latest.json generation.")
            return 0
        print("error: no signed updater artifacts found.", file=sys.stderr)
        return 2

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote updater manifest to {args.output} ({', '.join(sorted(manifest['platforms']))})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
