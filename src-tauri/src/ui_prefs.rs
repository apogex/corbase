use std::fs;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri::window::Color;
use tauri::{AppHandle, Manager, Runtime, Theme};

use crate::paths::resolve_config_dir;

#[derive(Debug, Default, Deserialize)]
struct UiPrefsFile {
    #[serde(default)]
    theme: Option<String>,
}

fn ui_prefs_path() -> PathBuf {
    resolve_config_dir().join("ui.json")
}

pub fn parse_theme_str(raw: &str) -> Result<Theme, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "dark" => Ok(Theme::Dark),
        "light" => Ok(Theme::Light),
        other => Err(format!("Unsupported theme: {other}")),
    }
}

pub fn theme_to_str(theme: Theme) -> &'static str {
    match theme {
        Theme::Light => "light",
        _ => "dark",
    }
}

pub fn theme_background_color(theme: Theme) -> Color {
    match theme {
        Theme::Light => Color(243, 245, 248, 255),
        _ => Color(6, 6, 8, 255),
    }
}

pub fn load_theme_from_path(path: &Path) -> Theme {
    let Ok(text) = fs::read_to_string(path) else {
        return Theme::Dark;
    };
    let Ok(parsed) = serde_json::from_str::<UiPrefsFile>(&text) else {
        return Theme::Dark;
    };
    match parsed.theme.as_deref() {
        Some(raw) if raw.trim().eq_ignore_ascii_case("light") => Theme::Light,
        _ => Theme::Dark,
    }
}

pub fn load_initial_theme() -> Theme {
    load_theme_from_path(&ui_prefs_path())
}

pub fn apply_window_theme<R: Runtime>(app: &AppHandle<R>, raw_theme: &str) -> Result<String, String> {
    let theme = parse_theme_str(raw_theme)?;
    let bg = theme_background_color(theme);
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_theme(Some(theme))
            .map_err(|err| format!("Failed to set window theme: {err}"))?;
        window
            .set_background_color(Some(bg))
            .map_err(|err| format!("Failed to set window background color: {err}"))?;
    }
    Ok(theme_to_str(theme).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_default_dark_and_parses_light_with_corrupt_fallback() {
        let dir = std::env::temp_dir().join(format!("corbase_ui_prefs_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("ui.json");

        assert_eq!(load_theme_from_path(&path), Theme::Dark);

        fs::write(&path, r#"{"theme":"light","lang":"ru"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), Theme::Light);

        fs::write(&path, r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), Theme::Dark);

        fs::write(&path, "{not json").unwrap();
        assert_eq!(load_theme_from_path(&path), Theme::Dark);

        assert_eq!(parse_theme_str("light"), Ok(Theme::Light));
        assert_eq!(parse_theme_str("dark"), Ok(Theme::Dark));
        assert!(parse_theme_str("sepia").is_err());

        let _ = fs::remove_dir_all(&dir);
    }
}
