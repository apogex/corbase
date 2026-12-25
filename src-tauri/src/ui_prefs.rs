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

pub fn parse_theme_str(raw: &str) -> Result<Option<Theme>, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "system" => Ok(None),
        "dark" => Ok(Some(Theme::Dark)),
        "light" => Ok(Some(Theme::Light)),
        other => Err(format!("Unsupported theme: {other}")),
    }
}

pub fn theme_pref_to_str(theme: Option<Theme>) -> &'static str {
    match theme {
        Some(Theme::Light) => "light",
        Some(Theme::Dark) => "dark",
        Some(_) => "dark",
        None => "system",
    }
}

pub fn theme_background_color(theme: Theme) -> Color {
    match theme {
        Theme::Light => Color(243, 245, 248, 255),
        _ => Color(6, 6, 8, 255),
    }
}

pub fn load_theme_from_path(path: &Path) -> Option<Theme> {
    let text = fs::read_to_string(path).ok()?;
    let parsed = serde_json::from_str::<UiPrefsFile>(&text).ok()?;
    parsed
        .theme
        .as_deref()
        .and_then(|raw| parse_theme_str(raw).ok().flatten())
}

pub fn load_initial_theme() -> Option<Theme> {
    load_theme_from_path(&ui_prefs_path())
}

pub fn apply_window_theme<R: Runtime>(app: &AppHandle<R>, raw_theme: &str) -> Result<String, String> {
    let theme_opt = parse_theme_str(raw_theme)?;
    if let Some(window) = app.get_webview_window("main") {
        window
            .set_theme(theme_opt)
            .map_err(|err| format!("Failed to set window theme: {err}"))?;
        let bg_theme = theme_opt
            .or_else(|| window.theme().ok())
            .unwrap_or(Theme::Dark);
        let bg = theme_background_color(bg_theme);
        window
            .set_background_color(Some(bg))
            .map_err(|err| format!("Failed to set window background color: {err}"))?;
    }
    Ok(theme_pref_to_str(theme_opt).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDirGuard(PathBuf);

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn loads_none_when_unset_and_parses_explicit_themes_with_corrupt_fallback() {
        let dir = std::env::temp_dir().join(format!("corbase_ui_prefs_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let _guard = TempDirGuard(dir.clone());
        let path = dir.join("ui.json");

        assert_eq!(load_theme_from_path(&path), None);

        fs::write(&path, r#"{"lang":"ru"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), None);

        fs::write(&path, r#"{"theme":"system","lang":"ru"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), None);

        fs::write(&path, r#"{"theme":"light","lang":"ru"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), Some(Theme::Light));

        fs::write(&path, r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), Some(Theme::Dark));

        fs::write(&path, r#"{"theme":"sepia"}"#).unwrap();
        assert_eq!(load_theme_from_path(&path), None);

        fs::write(&path, "{not json").unwrap();
        assert_eq!(load_theme_from_path(&path), None);

        assert_eq!(parse_theme_str("system"), Ok(None));
        assert_eq!(parse_theme_str("light"), Ok(Some(Theme::Light)));
        assert_eq!(parse_theme_str("dark"), Ok(Some(Theme::Dark)));
        assert!(parse_theme_str("sepia").is_err());

        assert_eq!(theme_pref_to_str(None), "system");
        assert_eq!(theme_pref_to_str(Some(Theme::Light)), "light");
        assert_eq!(theme_pref_to_str(Some(Theme::Dark)), "dark");
    }
}
