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

Recursively code-sign all Mach-O binaries, dylibs, Python extension modules,
and .framework bundles inside a PyInstaller --onedir macOS sidecar bundle
with Hardened Runtime and secure timestamps (inside-out order).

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

is_framework_main_binary() {
  local path="$1"
  local base fw_dir fw_name
  base="$(basename "${path}")"
  if [[ "${path}" == *".framework/Versions/"*"/${base}" ]]; then
    fw_dir="${path%%.framework/Versions/*}.framework"
    fw_name="$(basename "${fw_dir}" .framework)"
    if [[ "${base}" == "${fw_name}" ]]; then
      return 0
    fi
  fi
  return 1
}

MAIN_REAL="$(cd "$(dirname "${MAIN_PATH}")" && pwd)/$(basename "${MAIN_PATH}")"
SIGNED_COUNT=0
FRAMEWORK_COUNT=0

echo "==> Pass 1: Signing inner Mach-O files inside ${SIDECAR_DIR} (inside-out)..."

# Sort deepest paths first so nested Mach-O files are signed before outer ones.
while IFS= read -r target; do
  [[ -z "${target}" ]] && continue

  target_real="$(cd "$(dirname "${target}")" && pwd)/$(basename "${target}")"
  if [[ "${target_real}" == "${MAIN_REAL}" ]]; then
    continue
  fi

  if is_framework_main_binary "${target}"; then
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

echo "==> Pass 2: Signing .framework bundles inside ${SIDECAR_DIR}..."
while IFS= read -r fw; do
  [[ -z "${fw}" ]] && continue
  echo "    Signing framework bundle: ${fw}"
  codesign --force --options runtime --timestamp --sign "${IDENTITY}" "${fw}"
  codesign --verify --strict --verbose=2 "${fw}"
  FRAMEWORK_COUNT=$((FRAMEWORK_COUNT + 1))
done < <(find "${SIDECAR_DIR}" -type d -name '*.framework' | awk '{ print length, $0 }' | sort -rn | cut -d' ' -f2-)

echo "==> Pass 3: Signing main sidecar binary: ${MAIN_PATH}"
codesign --force --options runtime --timestamp --entitlements "${ENTITLEMENTS}" --sign "${IDENTITY}" "${MAIN_PATH}"
SIGNED_COUNT=$((SIGNED_COUNT + 1))

echo "==> Verifying main sidecar signature..."
codesign --verify --strict --verbose=2 "${MAIN_PATH}"

echo "==> Signed ${SIGNED_COUNT} Mach-O files and ${FRAMEWORK_COUNT} framework bundle(s) in ${SIDECAR_DIR}"
