# AUR Packaging for Corbase (`corbase-bin`)

This directory contains the Arch Linux / Omarchy AUR package files for **Corbase**, built from the pre-compiled Linux `x86_64` release tarball published on GitHub Releases.

## Updating after a GitHub Release

1. Download `SHA256SUMS.txt` from the GitHub Release page (`vX.Y.Z`).
2. Update versions and checksums in `PKGBUILD`, `.SRCINFO`, and `packaging/homebrew/corbase.rb`:
   ```bash
   python3 scripts/update_packaging_checksums.py --version X.Y.Z --sums /path/to/SHA256SUMS.txt
   ```
3. On Arch Linux / Omarchy, test the package locally before pushing to AUR:
   ```bash
   cd packaging/aur
   makepkg -si
   ```
4. Regenerate `.SRCINFO` on Arch (recommended check) and push to `aur.archlinux.org`:
   ```bash
   makepkg --printsrcinfo > .SRCINFO
   ```
