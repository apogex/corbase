#!/usr/bin/env python3
"""Extract release notes for a specific version section from CHANGELOG.md."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

_LINK_REF_RE = re.compile(r"^\[([^\]]+)\]:\s+(https?://\S+)\s*$")


def extract_changelog_section(changelog_text: str, version: str) -> str:
    """Return the markdown body for `## [X.Y.Z]` from CHANGELOG.md, or raise ValueError."""
    clean_version = version.lstrip("v").strip()
    if not clean_version:
        raise ValueError("Version must not be empty.")

    lines = changelog_text.splitlines()
    header_re = re.compile(
        rf"^##\s+\[{re.escape(clean_version)}\](?:\s+-\s+.*)?\s*$"
    )
    next_section_re = re.compile(r"^##\s+\[")

    start_idx: int | None = None
    for idx, line in enumerate(lines):
        if header_re.match(line):
            start_idx = idx + 1
            break

    if start_idx is None:
        raise ValueError(f"Version section [{clean_version}] not found in changelog.")

    link_refs: dict[str, str] = {}
    for line in lines:
        m = _LINK_REF_RE.match(line.strip())
        if m:
            link_refs[m.group(1)] = m.group(2)

    body_lines: list[str] = []
    for line in lines[start_idx:]:
        if next_section_re.match(line) or _LINK_REF_RE.match(line.strip()):
            break
        body_lines.append(line)

    while body_lines and not body_lines[0].strip():
        body_lines.pop(0)
    while body_lines and not body_lines[-1].strip():
        body_lines.pop()

    if not body_lines:
        raise ValueError(f"Version section [{clean_version}] is empty.")

    footer_parts = [
        "Full changelog: [CHANGELOG.md](https://github.com/apogex/corbase/blob/main/CHANGELOG.md)"
    ]
    compare_url = link_refs.get(clean_version)
    if compare_url:
        footer_parts.append(f"[Full diff]({compare_url})")

    return "\n".join(body_lines) + "\n\n---\n" + " · ".join(footer_parts) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract a version section from CHANGELOG.md")
    parser.add_argument("--version", required=True, help="Release version (e.g. 1.0.3 or v1.0.3)")
    parser.add_argument("--changelog", type=Path, default=Path("CHANGELOG.md"), help="Path to CHANGELOG.md")
    parser.add_argument("--output", type=Path, default=None, help="Optional output markdown file path")
    args = parser.parse_args()

    try:
        changelog_text = args.changelog.read_text(encoding="utf-8")
        notes = extract_changelog_section(changelog_text, args.version)
    except (OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(notes, encoding="utf-8")
    else:
        sys.stdout.write(notes)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
