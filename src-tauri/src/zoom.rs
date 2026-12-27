use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::paths::resolve_config_dir;

pub const DEFAULT_ZOOM: f64 = 1.0;
pub const MIN_ZOOM: f64 = 0.70;
pub const MAX_ZOOM: f64 = 1.60;
pub const ZOOM_STEP: f64 = 0.10;

const PREFS_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
struct DesktopPrefs {
    #[serde(default = "default_version")]
    version: u32,
    #[serde(default = "default_zoom")]
    zoom: f64,
}

fn default_version() -> u32 {
    PREFS_VERSION
}

fn default_zoom() -> f64 {
    DEFAULT_ZOOM
}

impl Default for DesktopPrefs {
    fn default() -> Self {
        Self {
            version: PREFS_VERSION,
            zoom: DEFAULT_ZOOM,
        }
    }
}

pub fn clamp_and_round(raw: f64) -> f64 {
    if !raw.is_finite() {
        return DEFAULT_ZOOM;
    }
    let clamped = raw.clamp(MIN_ZOOM, MAX_ZOOM);
    (clamped * 100.0).round() / 100.0
}

fn prefs_path() -> PathBuf {
    resolve_config_dir().join("desktop.json")
}

fn load_prefs_from_path(path: &Path) -> DesktopPrefs {
    let Ok(text) = fs::read_to_string(path) else {
        return DesktopPrefs::default();
    };
    let Ok(mut prefs) = serde_json::from_str::<DesktopPrefs>(&text) else {
        return DesktopPrefs::default();
    };
    prefs.zoom = clamp_and_round(prefs.zoom);
    prefs
}

fn save_prefs_to_path(path: &Path, prefs: &DesktopPrefs) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create config dir {}: {err}", parent.display()))?;
    }
    let normalized = DesktopPrefs {
        version: PREFS_VERSION,
        zoom: clamp_and_round(prefs.zoom),
    };
    let payload = serde_json::to_string_pretty(&normalized)
        .map_err(|err| format!("Failed to serialize desktop prefs: {err}"))?;
    let mut rand_bytes = [0u8; 8];
    getrandom::getrandom(&mut rand_bytes)
        .map_err(|err| format!("Failed to generate temp filename entropy: {err}"))?;
    let mut suffix = String::with_capacity(rand_bytes.len() * 2);
    for b in rand_bytes {
        use std::fmt::Write;
        let _ = write!(&mut suffix, "{b:02x}");
    }
    let tmp_path = path.with_extension(format!("json.tmp.{suffix}"));
    let write_res = (|| -> Result<(), String> {
        let mut file = File::create(&tmp_path)
            .map_err(|err| format!("Failed to create {}: {err}", tmp_path.display()))?;
        file.write_all(format!("{payload}\n").as_bytes())
            .map_err(|err| format!("Failed to write {}: {err}", tmp_path.display()))?;
        file.sync_all()
            .map_err(|err| format!("Failed to sync {}: {err}", tmp_path.display()))?;
        drop(file);
        fs::rename(&tmp_path, path)
            .map_err(|err| format!("Failed to save {}: {err}", path.display()))?;
        Ok(())
    })();
    if write_res.is_err() {
        let _ = fs::remove_file(&tmp_path);
    }
    write_res
}

pub struct ZoomState {
    current: Mutex<f64>,
    path: PathBuf,
}

impl ZoomState {
    pub fn load_initial() -> Self {
        let path = prefs_path();
        let prefs = load_prefs_from_path(&path);
        Self {
            current: Mutex::new(clamp_and_round(prefs.zoom)),
            path,
        }
    }

    pub fn current(&self) -> f64 {
        *self.current.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn apply<R: Runtime>(&self, app: &AppHandle<R>, target: f64) -> Result<f64, String> {
        let next = clamp_and_round(target);
        {
            let mut guard = self.current.lock().unwrap_or_else(|e| e.into_inner());
            *guard = next;
        }
        if let Some(window) = app.get_webview_window("main") {
            window
                .set_zoom(next)
                .map_err(|err| format!("Failed to set webview zoom: {err}"))?;
        }
        if let Err(err) = save_prefs_to_path(
            &self.path,
            &DesktopPrefs {
                version: PREFS_VERSION,
                zoom: next,
            },
        ) {
            eprintln!("[tauri] warning: {err}");
        }
        let _ = app.emit("zoom-changed", next);
        Ok(next)
    }

    pub fn step<R: Runtime>(&self, app: &AppHandle<R>, delta: f64) -> Result<f64, String> {
        let next = self.current() + delta;
        self.apply(app, next)
    }

    pub fn reset<R: Runtime>(&self, app: &AppHandle<R>) -> Result<f64, String> {
        self.apply(app, DEFAULT_ZOOM)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_and_rounds_without_float_drift() {
        assert_eq!(clamp_and_round(1.0 + 0.1 + 0.1 + 0.1), 1.3);
        assert_eq!(clamp_and_round(0.1), MIN_ZOOM);
        assert_eq!(clamp_and_round(3.5), MAX_ZOOM);
        assert_eq!(clamp_and_round(f64::NAN), DEFAULT_ZOOM);
        assert_eq!(clamp_and_round(f64::INFINITY), DEFAULT_ZOOM);
        assert_eq!(clamp_and_round(0.8999999999999999), 0.9);
    }

    #[test]
    fn persists_and_reloads_desktop_prefs_with_corrupt_fallback() {
        let dir = std::env::temp_dir().join(format!("corbase_zoom_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("desktop.json");

        assert_eq!(load_prefs_from_path(&path).zoom, DEFAULT_ZOOM);

        save_prefs_to_path(
            &path,
            &DesktopPrefs {
                version: PREFS_VERSION,
                zoom: 1.2,
            },
        )
        .unwrap();
        let raw_json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(raw_json["version"], 1);
        assert_eq!(load_prefs_from_path(&path).zoom, 1.2);

        fs::write(&path, "{corrupt json").unwrap();
        assert_eq!(load_prefs_from_path(&path).zoom, DEFAULT_ZOOM);

        let _ = fs::remove_dir_all(&dir);
    }
}
