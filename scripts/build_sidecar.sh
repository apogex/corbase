#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON_BIN="${PYTHON:-}"
OUT_DIR="${REPO_ROOT}/dist/sidecar"
WORK_DIR="${REPO_ROOT}/build/pyinstaller"
SKIP_FRONTEND=0
CLEAN_FLAG=""

usage() {
  cat <<'EOF'
Usage: scripts/build_sidecar.sh [options]

Build the standalone Corbase Python sidecar (--onedir) via PyInstaller
for macOS or Linux.

Options:
  --skip-frontend   Skip running `npm run build` in frontend/ before packaging
  --out-dir <dir>   Output dist directory (default: dist/sidecar)
  --work-dir <dir>  PyInstaller work directory (default: build/pyinstaller)
  --python <path>   Python interpreter with PyInstaller installed (default: .venv/bin/python or python3)
  --clean           Pass --clean to PyInstaller
  -h, --help        Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --skip-frontend)
      SKIP_FRONTEND=1
      shift
      ;;
    --out-dir)
      OUT_DIR="$2"
      shift 2
      ;;
    --work-dir)
      WORK_DIR="$2"
      shift 2
      ;;
    --python)
      PYTHON_BIN="$2"
      shift 2
      ;;
    --clean)
      CLEAN_FLAG="--clean"
      shift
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

OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"
case "${OS_NAME}" in
  Darwin|Linux)
    ;;
  *)
    echo "Unsupported OS: ${OS_NAME} (expected Darwin or Linux)" >&2
    exit 1
    ;;
esac

if [[ -z "${PYTHON_BIN}" ]]; then
  if [[ -x "${REPO_ROOT}/.venv/bin/python" ]]; then
    PYTHON_BIN="${REPO_ROOT}/.venv/bin/python"
  else
    PYTHON_BIN="$(command -v python3 || true)"
  fi
fi

if [[ -z "${PYTHON_BIN}" || ! -x "${PYTHON_BIN}" ]]; then
  echo "Python interpreter not found. Create .venv or pass --python <path>." >&2
  exit 1
fi

if ! "${PYTHON_BIN}" -m PyInstaller --version >/dev/null 2>&1; then
  echo "PyInstaller is not installed in ${PYTHON_BIN}." >&2
  echo "Install build dependencies with: ${PYTHON_BIN} -m pip install -r ${REPO_ROOT}/backend/requirements-build.txt" >&2
  exit 1
fi

if [[ "${SKIP_FRONTEND}" -eq 0 ]]; then
  echo "==> Building frontend bundle (frontend/dist)..."
  (cd "${REPO_ROOT}/frontend" && npm run build)
elif [[ ! -f "${REPO_ROOT}/frontend/dist/index.html" ]]; then
  echo "Warning: frontend/dist/index.html not found; sidecar will start in API-only mode unless CORBASE_STATIC_DIR is provided." >&2
fi

mkdir -p "${OUT_DIR}" "${WORK_DIR}" "${REPO_ROOT}/dist/licenses"
export PYINSTALLER_CONFIG_DIR="${PYINSTALLER_CONFIG_DIR:-${WORK_DIR}/pyinstaller-cache}"
mkdir -p "${PYINSTALLER_CONFIG_DIR}"

echo "==> Generating THIRD_PARTY_LICENSES.txt..."
"${PYTHON_BIN}" "${REPO_ROOT}/scripts/generate_third_party_licenses.py" \
  --repo-root "${REPO_ROOT}" \
  --output "${REPO_ROOT}/dist/licenses/THIRD_PARTY_LICENSES.txt"

echo "==> Packaging Python sidecar (--onedir) for ${OS_NAME}/${ARCH_NAME}..."
PYINSTALLER_ARGS=(
  --noconfirm
  --distpath "${OUT_DIR}"
  --workpath "${WORK_DIR}"
)
if [[ -n "${CLEAN_FLAG}" ]]; then
  PYINSTALLER_ARGS+=("${CLEAN_FLAG}")
fi
PYINSTALLER_ARGS+=("${REPO_ROOT}/backend/corbase.spec")

"${PYTHON_BIN}" -m PyInstaller "${PYINSTALLER_ARGS[@]}"

SIDECAR_DIR="${OUT_DIR}/corbase-backend"
SIDECAR_BIN="${SIDECAR_DIR}/corbase-backend"
if [[ ! -f "${SIDECAR_BIN}" ]]; then
  echo "Build failed: expected binary not found at ${SIDECAR_BIN}" >&2
  exit 1
fi
chmod +x "${SIDECAR_BIN}"

BUNDLE_SIZE="$(du -sh "${SIDECAR_DIR}" | awk '{print $1}')"
echo "==> Sidecar build ready:"
echo "    OS/Arch: ${OS_NAME}/${ARCH_NAME}"
echo "    Binary:  ${SIDECAR_BIN}"
echo "    Bundle:  ${SIDECAR_DIR} (${BUNDLE_SIZE})"
