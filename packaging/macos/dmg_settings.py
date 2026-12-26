from pathlib import Path

repo_root = Path(defines.get("repo_root", str(Path.cwd()))).resolve()
app_path = Path(defines.get("app", str(repo_root / "src-tauri/target/release/bundle/macos/Corbase.app")))
placeholder_mode = defines.get("placeholder", "0") == "1"

format = "UDRW" if placeholder_mode else "UDZO"
compression_level = 9
size = defines.get("size", "600M") if placeholder_mode else None

files = [(str(app_path), "Corbase.app")]
symlinks = {"Applications": "/Applications"}

icon = str(repo_root / "src-tauri/icons/icon.icns")
background = str(repo_root / "packaging/macos/dmg-background.tiff")

window_rect = ((200, 140), (600, 380))
default_view = "icon-view"

show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False

arrange_by = None
grid_offset = (0, 0)
grid_spacing = 100
scroll_position = (0, 0)

label_pos = "bottom"
text_size = 13
icon_size = 104

icon_locations = {
    "Corbase.app": (160, 168),
    "Applications": (440, 168),
}
