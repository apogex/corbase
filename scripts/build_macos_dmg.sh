#!/usr/bin/env bash
set -euo pipefail

APP_PATH=""
OUT_DMG=""
DMGBUILD_BIN="dmgbuild"
VOLNAME="Corbase"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app)
      [[ $# -ge 2 ]] || { echo "error: missing value for $1" >&2; exit 1; }
      APP_PATH="$2"; shift 2 ;;
    --output)
      [[ $# -ge 2 ]] || { echo "error: missing value for $1" >&2; exit 1; }
      OUT_DMG="$2"; shift 2 ;;
    --dmgbuild)
      [[ $# -ge 2 ]] || { echo "error: missing value for $1" >&2; exit 1; }
      DMGBUILD_BIN="$2"; shift 2 ;;
    --volname)
      [[ $# -ge 2 ]] || { echo "error: missing value for $1" >&2; exit 1; }
      VOLNAME="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 1 ;;
  esac
done

if [[ -z "$APP_PATH" || -z "$OUT_DMG" ]]; then
  echo "Usage: $0 --app <Corbase.app> --output <out.dmg> [--dmgbuild <bin>] [--volname <name>]" >&2
  exit 1
fi

if [[ ! -d "$APP_PATH" ]]; then
  echo "error: app bundle not found: $APP_PATH" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SETTINGS="$REPO_ROOT/packaging/macos/dmg_settings.py"
BG_TIFF="$REPO_ROOT/packaging/macos/dmg-background.tiff"

if [[ ! -f "$BG_TIFF" ]]; then
  echo "error: missing DMG background asset: $BG_TIFF" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUT_DMG")"
rm -f "$OUT_DMG"

# Measure app size + headroom so our read-write DMG comfortably fits ditto'd Corbase.app
APP_MB="$(du -sm "$APP_PATH" | awk '{print $1}')"
DMG_MB="$((APP_MB + 120))"

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/corbase-dmg.XXXXXX")"
MOUNT_DIR=""
cleanup() {
  if [[ -n "$MOUNT_DIR" && -d "$MOUNT_DIR" ]]; then
    hdiutil detach "$MOUNT_DIR" -force >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT

# Build a styled UDRW image using a tiny placeholder folder so dmgbuild lays out
# .DS_Store, background TIFF, window bounds, icon positions, and volume icon
# deterministically without touching nested Mach-O signatures inside Corbase.app.
PLACEHOLDER_APP="$TMP_DIR/Corbase.app"
mkdir -p "$PLACEHOLDER_APP"
RW_DMG="$TMP_DIR/Corbase-rw.dmg"

echo "==> Generating styled DMG layout via dmgbuild (${DMG_MB}M staging volume)..."
"$DMGBUILD_BIN" \
  -s "$SETTINGS" \
  -D "repo_root=$REPO_ROOT" \
  -D "app=$PLACEHOLDER_APP" \
  -D "placeholder=1" \
  -D "size=${DMG_MB}M" \
  "$VOLNAME" \
  "$RW_DMG"

echo "==> Resizing read-write DMG to ${DMG_MB}m and replacing placeholder with ditto-copied Corbase.app..."
hdiutil resize -size "${DMG_MB}m" "$RW_DMG" >/dev/null
MOUNT_DIR="$TMP_DIR/mnt"
mkdir -p "$MOUNT_DIR"
hdiutil attach -readwrite -noverify -noautoopen -mountpoint "$MOUNT_DIR" "$RW_DMG" >/dev/null
rm -rf "$MOUNT_DIR/Corbase.app"
ditto "$APP_PATH" "$MOUNT_DIR/Corbase.app"
sync
hdiutil detach "$MOUNT_DIR" >/dev/null
MOUNT_DIR=""

echo "==> Converting read-write DMG to compressed UDZO..."
hdiutil convert "$RW_DMG" -format UDZO -imagekey zlib-level=9 -o "$OUT_DMG" >/dev/null

echo "==> Verifying DMG root layout and mounted app bundle..."
MOUNT_DIR="$TMP_DIR/verify-mnt"
mkdir -p "$MOUNT_DIR"
hdiutil attach -nobrowse -readonly -noverify -mountpoint "$MOUNT_DIR" "$OUT_DMG" >/dev/null

test -f "$MOUNT_DIR/.DS_Store"
test -d "$MOUNT_DIR/Corbase.app"
test -L "$MOUNT_DIR/Applications"

VISIBLE_ENTRIES="$(ls -1 "$MOUNT_DIR" | sort | tr '\n' ' ' | sed 's/ $//')"
echo "Visible DMG root entries: $VISIBLE_ENTRIES"
if [[ "$VISIBLE_ENTRIES" != "Applications Corbase.app" ]]; then
  echo "error: unexpected DMG root entries: '$VISIBLE_ENTRIES' (expected 'Applications Corbase.app')" >&2
  exit 1
fi

if codesign --verify --deep --strict "$APP_PATH" >/dev/null 2>&1; then
  echo "==> Verifying nested Developer ID signature on mounted Corbase.app..."
  codesign --verify --deep --strict --verbose=1 "$MOUNT_DIR/Corbase.app"
fi

hdiutil detach "$MOUNT_DIR" >/dev/null
MOUNT_DIR=""

echo "DMG_OK: $OUT_DMG ($(ls -lh "$OUT_DMG" | awk '{print $5}'))"
