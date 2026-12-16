#!/usr/bin/env bash
set -euo pipefail

# Mitigate WebKitGTK DMABUF white-screen/glitches on Wayland/Hyprland (especially GPU/NVIDIA)
# while preserving explicit user overrides (e.g. WEBKIT_DISABLE_DMABUF_RENDERER=0).
if [[ -n "${WAYLAND_DISPLAY:-}" || "${XDG_SESSION_TYPE:-}" == "wayland" ]]; then
  export WEBKIT_DISABLE_DMABUF_RENDERER="${WEBKIT_DISABLE_DMABUF_RENDERER:-1}"
  export GTK_USE_PORTAL="${GTK_USE_PORTAL:-1}"
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -x "${SCRIPT_DIR}/corbase-bin" ]]; then
  exec -a corbase "${SCRIPT_DIR}/corbase-bin" "$@"
elif [[ -x "${SCRIPT_DIR}/corbase" ]]; then
  exec -a corbase "${SCRIPT_DIR}/corbase" "$@"
elif [[ -x "/usr/lib/corbase/corbase" ]]; then
  exec -a corbase "/usr/lib/corbase/corbase" "$@"
else
  echo "corbase binary not found" >&2
  exit 1
fi
