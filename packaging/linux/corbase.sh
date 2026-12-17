#!/usr/bin/env bash
set -euo pipefail

# Mitigate WebKitGTK DMABUF white-screen/glitches on NVIDIA Wayland/Hyprland setups,
# keeping hardware-accelerated DMABUF compositing enabled on AMD/Intel Mesa GPUs,
# while preserving explicit user overrides (e.g. WEBKIT_DISABLE_DMABUF_RENDERER=0).
if [[ -n "${WAYLAND_DISPLAY:-}" || "${XDG_SESSION_TYPE:-}" == "wayland" ]]; then
  if [[ -z "${WEBKIT_DISABLE_DMABUF_RENDERER+x}" ]] && [[ -e /dev/nvidia0 || -d /proc/driver/nvidia ]]; then
    export WEBKIT_DISABLE_DMABUF_RENDERER=1
  fi
  export GTK_USE_PORTAL="${GTK_USE_PORTAL:-1}"
fi

SELF_PATH="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "${SELF_PATH}")"
if [[ -x "${SCRIPT_DIR}/corbase-bin" && "$(readlink -f "${SCRIPT_DIR}/corbase-bin")" != "${SELF_PATH}" ]]; then
  exec -a corbase "${SCRIPT_DIR}/corbase-bin" "$@"
elif [[ -x "${SCRIPT_DIR}/corbase" && "$(readlink -f "${SCRIPT_DIR}/corbase")" != "${SELF_PATH}" ]]; then
  exec -a corbase "${SCRIPT_DIR}/corbase" "$@"
elif [[ -x "/usr/lib/corbase/corbase" ]]; then
  exec -a corbase "/usr/lib/corbase/corbase" "$@"
else
  echo "corbase binary not found" >&2
  exit 1
fi
