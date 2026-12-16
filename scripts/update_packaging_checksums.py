#!/usr/bin/env python3
"""Update version and SHA256 checksums in Homebrew Cask and AUR packaging files."""

from __future__ import annotations

import argparse
import re
from pathlib import Path

DEFAULT_REPO_ROOT = Path(__file__).resolve().parents[1]


def parse_sha256sums(sums_text: str) -> dict[str, str]:
    parsed: dict[str, str] = {}
    for line in sums_text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        match = re.match(r"^([0-9a-fA-F]{64})\s+\*?(.+)$", stripped)
        if not match:
            continue
        digest, filename = match.group(1).lower(), Path(match.group(2).strip()).name
        parsed[filename] = digest
    return parsed


def update_packaging_files(
    *,
    version: str,
    sums: dict[str, str],
    repo_root: Path = DEFAULT_REPO_ROOT,
) -> list[Path]:
    clean_version = version.lstrip("v").strip()
    if not clean_version:
        raise ValueError("Version must not be empty")

    dmg_name = f"Corbase_{clean_version}_aarch64.dmg"
    tar_name = f"corbase_{clean_version}_linux_x86_64.tar.gz"
    if dmg_name not in sums:
        raise KeyError(f"Missing {dmg_name} in SHA256SUMS.txt")
    if tar_name not in sums:
        raise KeyError(f"Missing {tar_name} in SHA256SUMS.txt")

    dmg_sha = sums[dmg_name]
    tar_sha = sums[tar_name]

    updated: list[Path] = []

    cask_path = repo_root / "packaging" / "homebrew" / "corbase.rb"
    if cask_path.is_file():
        text = cask_path.read_text(encoding="utf-8")
        text = re.sub(r'(^\s*version\s+)"[^"]+"', rf'\1"{clean_version}"', text, flags=re.M)
        text = re.sub(r'(^\s*sha256\s+)"[^"]+"', rf'\1"{dmg_sha}"', text, flags=re.M)
        cask_path.write_text(text, encoding="utf-8")
        updated.append(cask_path)

    pkgbuild_path = repo_root / "packaging" / "aur" / "PKGBUILD"
    if pkgbuild_path.is_file():
        text = pkgbuild_path.read_text(encoding="utf-8")
        text = re.sub(r"^pkgver=.*$", f"pkgver={clean_version}", text, flags=re.M)
        text = re.sub(r"^pkgrel=.*$", "pkgrel=1", text, flags=re.M)
        text = re.sub(r"^sha256sums=\('[^']*'\)$", f"sha256sums=('{tar_sha}')", text, flags=re.M)
        pkgbuild_path.write_text(text, encoding="utf-8")
        updated.append(pkgbuild_path)

    srcinfo_path = repo_root / "packaging" / "aur" / ".SRCINFO"
    if srcinfo_path.is_file():
        text = srcinfo_path.read_text(encoding="utf-8")
        text = re.sub(r"^(\tpkgver\s*=\s*).*$", rf"\g<1>{clean_version}", text, flags=re.M)
        text = re.sub(r"^(\tpkgrel\s*=\s*).*$", r"\g<1>1", text, flags=re.M)
        text = re.sub(
            r"^(\tsource\s*=\s*).*$",
            (
                rf"\g<1>corbase-bin-{clean_version}.tar.gz::"
                f"https://github.com/apogex/corbase/releases/download/v{clean_version}/"
                f"corbase_{clean_version}_linux_x86_64.tar.gz"
            ),
            text,
            flags=re.M,
        )
        text = re.sub(r"^(\tsha256sums\s*=\s*).*$", rf"\g<1>{tar_sha}", text, flags=re.M)
        srcinfo_path.write_text(text, encoding="utf-8")
        updated.append(srcinfo_path)

    return updated


def main() -> None:
    parser = argparse.ArgumentParser(description="Update packaging checksums from SHA256SUMS.txt")
    parser.add_argument("--version", required=True, help="Release version (e.g. 1.0.0 or v1.0.0)")
    parser.add_argument("--sums", required=True, type=Path, help="Path to SHA256SUMS.txt")
    args = parser.parse_args()

    sums = parse_sha256sums(args.sums.read_text(encoding="utf-8"))
    paths = update_packaging_files(version=args.version, sums=sums)
    for path in paths:
        print(f"Updated {path}")


if __name__ == "__main__":
    main()
