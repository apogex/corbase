#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SIDECAR_DIR="${REPO_ROOT}/dist/sidecar/corbase-backend"
IDENTITY="${APPLE_SIGNING_IDENTITY:-}"
ENTITLEMENTS="${REPO_ROOT}/src-tauri/entitlements.sidecar.plist"
MAIN_BIN="corbase-backend"

usage() {
  cat <<'EOF'
Usage: scripts/sign_macos_sidecar.sh [options]

Recursively code-sign all Mach-O binaries, dylibs, and Python extension
modules inside a PyInstaller --onedir macOS sidecar bundle with Hardened
Runtime and secure timestamps (inside-out order).

Options:
  --dir <path>           Sidecar directory (default: dist/sidecar/corbase-backend)
  --identity <str>       codesign identity (default: $APPLE_SIGNING_IDENTITY)
  --entitlements <path>  Entitlements plist path (default: src-tauri/entitlements.sidecar.plist)
  --main-bin <name>      Main sidecar executable name (default: corbase-backend)
  -h, --help             Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir)
      SIDECAR_DIR="$2"
      shift 2
      ;;
    --identity)
      IDENTITY="$2"
      shift 2
      ;;
    --entitlements)
      ENTITLEMENTS="$2"
      shift 2
      ;;
    --main-bin)
      MAIN_BIN="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "error: sign_macos_sidecar.sh must run on macOS (Darwin)." >&2
  exit 1
fi

if [[ -z "${IDENTITY}" ]]; then
  echo "error: signing identity is required (--identity or APPLE_SIGNING_IDENTITY)." >&2
  exit 1
fi

if [[ ! -f "${ENTITLEMENTS}" ]]; then
  echo "error: entitlements plist not found: ${ENTITLEMENTS}" >&2
  exit 1
fi

MAIN_PATH="${SIDECAR_DIR}/${MAIN_BIN}"
if [[ ! -f "${MAIN_PATH}" ]]; then
  echo "error: main sidecar binary not found: ${MAIN_PATH}" >&2
  exit 1
fi

MAIN_REAL="$(cd "$(dirname "${MAIN_PATH}")" && pwd)/$(basename "${MAIN_PATH}")"
SIGNED_COUNT=0

echo "==> Signing Mach-O files inside ${SIDECAR_DIR} (inside-out)..."

# Sort deepest paths first so nested Mach-O files are signed before outer ones.
while IFS= read -r target; do
  [[ -z "${target}" ]] && continue

  target_real="$(cd "$(dirname "${target}")" && pwd)/$(basename "${target}")"
  if [[ "${target_real}" == "${MAIN_REAL}" ]]; then
    continue
  fi

  file_desc="$(file -b "${target}")"
  if [[ "${file_desc}" != *"Mach-O"* ]]; then
    continue
  fi

  if [[ "${file_desc}" == *"executable"* ]]; then
    codesign --force --options runtime --timestamp --entitlements "${ENTITLEMENTS}" --sign "${IDENTITY}" "${target}"
  else
    codesign --force --options runtime --timestamp --sign "${IDENTITY}" "${target}"
  fi
  SIGNED_COUNT=$((SIGNED_COUNT + 1))
done < <(find "${SIDECAR_DIR}" -type f | awk '{ print length, $0 }' | sort -rn | cut -d' ' -f2-)

echo "==> Signing main sidecar binary: ${MAIN_PATH}"
codesign --force --options runtime --timestamp --entitlements "${ENTITLEMENTS}" --sign "${IDENTITY}" "${MAIN_PATH}"
SIGNED_COUNT=$((SIGNED_COUNT + 1))

echo "==> Verifying main sidecar signature..."
codesign --verify --strict --verbose=2 "${MAIN_PATH}"

echo "==> Signed ${SIGNED_COUNT} Mach-O files in ${SIDECAR_DIR}"
