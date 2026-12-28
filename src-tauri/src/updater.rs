use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::async_runtime::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{AppState, GITHUB_URL};

const PROGRESS_EVENT_NAME: &str = "update-download-progress";
const PROGRESS_MIN_INTERVAL: Duration = Duration::from_millis(100);
const PROGRESS_MIN_BYTES: u64 = 262_144;

pub struct UpdaterState {
    pending: Mutex<Option<Update>>,
    busy: AtomicBool,
}

impl Default for UpdaterState {
    fn default() -> Self {
        Self::new()
    }
}

impl UpdaterState {
    pub fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            busy: AtomicBool::new(false),
        }
    }

    fn try_acquire(&self) -> Result<BusyGuard<'_>, String> {
        if self
            .busy
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Err("An update operation is already in progress.".to_string());
        }
        Ok(BusyGuard { flag: &self.busy })
    }
}

struct BusyGuard<'a> {
    flag: &'a AtomicBool,
}

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::Release);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub release_notes: Option<String>,
    pub published_at: Option<String>,
    pub release_url: String,
    pub can_auto_install: bool,
    pub manual_reason: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub phase: String,
    pub downloaded: u64,
    pub total: Option<u64>,
}

fn is_safe_semver_tag(ver: &str) -> bool {
    if ver.is_empty() || ver.len() > 64 || ver.contains("..") {
        return false;
    }
    let bytes = ver.as_bytes();
    if !bytes[0].is_ascii_digit() {
        return false;
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'.' || *b == b'-' || *b == b'+')
    {
        return false;
    }
    let core = ver.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.');
    let Some(major) = parts.next() else { return false };
    let Some(minor) = parts.next() else { return false };
    let Some(patch) = parts.next() else { return false };
    if parts.next().is_some() {
        return false;
    }
    [major, minor, patch]
        .iter()
        .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) fn format_release_url(version: Option<&str>) -> String {
    let clean = version
        .map(str::trim)
        .map(|v| v.strip_prefix('v').unwrap_or(v))
        .filter(|v| is_safe_semver_tag(v));
    match clean {
        Some(ver) => format!("{GITHUB_URL}/releases/tag/v{ver}"),
        None => format!("{GITHUB_URL}/releases/latest"),
    }
}

fn is_dir_writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".corbase_write_probe_{}", std::process::id()));
    match fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

pub(crate) fn resolve_macos_app_bundle(exe_path: &Path) -> Option<PathBuf> {
    exe_path
        .ancestors()
        .find(|p| p.extension().and_then(OsStr::to_str) == Some("app"))
        .map(Path::to_path_buf)
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn validate_macos_app_bundle(bundle: &Path) -> Option<PathBuf> {
    let meta = fs::symlink_metadata(bundle).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    if !bundle.join("Contents/MacOS").is_dir() {
        return None;
    }
    fs::canonicalize(bundle).ok()
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn build_macos_relaunch_args(bundle_path: &Path, pid: u32) -> (Vec<OsString>, &'static str) {
    // Wait briefly for current PID to exit (capped at 10s), then open via LaunchServices.
    // Paths and PID are passed strictly as positional arguments ($1, $2) — zero string interpolation.
    let script = r#"i=0; while kill -0 "$2" 2>/dev/null && [ "$i" -lt 100 ]; do /bin/sleep 0.1; i=$((i + 1)); done; /bin/sleep 0.2; exec /usr/bin/open -- "$1""#;
    (
        vec![
            OsStr::new("-c").to_os_string(),
            OsStr::new(script).to_os_string(),
            OsStr::new("corbase-relaunch").to_os_string(), // $0
            bundle_path.as_os_str().to_os_string(),        // $1
            OsStr::new(&pid.to_string()).to_os_string(),   // $2
        ],
        "/bin/sh",
    )
}

pub(crate) fn detect_macos_bundle_writable(exe_path: &Path) -> bool {
    let Some(bundle) = resolve_macos_app_bundle(exe_path) else {
        // Running unbundled (e.g. cargo run / dev mode).
        return true;
    };
    let parent_writable = bundle.parent().map(is_dir_writable).unwrap_or(false);
    let bundle_writable = fs::metadata(&bundle)
        .map(|m| !m.permissions().readonly())
        .unwrap_or(false)
        && is_dir_writable(&bundle);
    parent_writable && bundle_writable
}

pub(crate) fn detect_install_capability(
    target_os: &str,
    exe_path: Option<&Path>,
    appimage_env: Option<&OsStr>,
) -> (bool, Option<&'static str>) {
    match target_os {
        "macos" => match exe_path {
            Some(path) if !detect_macos_bundle_writable(path) => (false, Some("readonly_bundle")),
            _ => (true, None),
        },
        "linux" => {
            let has_appimage = appimage_env
                .and_then(OsStr::to_str)
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);
            if has_appimage {
                (true, None)
            } else {
                (false, Some("linux_package"))
            }
        }
        _ => (true, None),
    }
}

pub(crate) fn friendly_updater_error(raw: &str) -> String {
    let low = raw.to_ascii_lowercase();
    if low.contains("404") || low.contains("not found") || low.contains("did not contain a release")
    {
        return "No published update manifest was found for this release yet.".to_string();
    }
    if low.contains("signature") || low.contains("minisign") || low.contains("invalid encoding") {
        return "Update signature verification failed. Please update manually from GitHub Releases."
            .to_string();
    }
    if low.contains("dns")
        || low.contains("resolve")
        || low.contains("timed out")
        || low.contains("timeout")
        || low.contains("connect")
        || low.contains("network")
    {
        return "Could not reach GitHub Releases. Check your internet connection and try again."
            .to_string();
    }
    if low.contains("permission denied") || low.contains("read-only") {
        return "Corbase cannot replace the app at this location. Move it to Applications or update manually."
            .to_string();
    }
    raw.to_string()
}

fn current_install_capability() -> (bool, Option<&'static str>) {
    let exe_path = std::env::current_exe().ok();
    let appimage_env = std::env::var_os("APPIMAGE");
    detect_install_capability(
        std::env::consts::OS,
        exe_path.as_deref(),
        appimage_env.as_deref(),
    )
}

#[tauri::command]
pub async fn check_for_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateCheckResult, String> {
    let _guard = state.updater.try_acquire()?;
    let current_version = app.package_info().version.to_string();
    let (can_auto_install, manual_reason) = current_install_capability();

    let updater = app
        .updater()
        .map_err(|err| friendly_updater_error(&err.to_string()))?;
    let maybe_update = updater
        .check()
        .await
        .map_err(|err| friendly_updater_error(&err.to_string()))?;

    let mut pending = state.updater.pending.lock().await;
    if let Some(update) = maybe_update {
        let latest_version = update.version.clone();
        let release_notes = update
            .body
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let published_at = update.date.map(|d| format!("{d}"));
        let release_url = format_release_url(Some(&latest_version));
        *pending = Some(update);
        Ok(UpdateCheckResult {
            status: "available".to_string(),
            current_version,
            latest_version: Some(latest_version),
            release_notes,
            published_at,
            release_url,
            can_auto_install,
            manual_reason: manual_reason.map(str::to_string),
        })
    } else {
        *pending = None;
        Ok(UpdateCheckResult {
            status: "up_to_date".to_string(),
            current_version,
            latest_version: None,
            release_notes: None,
            published_at: None,
            release_url: format_release_url(None),
            can_auto_install,
            manual_reason: manual_reason.map(str::to_string),
        })
    }
}

#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let _guard = state.updater.try_acquire()?;
    let (can_auto_install, manual_reason) = current_install_capability();
    if !can_auto_install {
        return Err(match manual_reason {
            Some("linux_package") => {
                "Automatic updates are only available for AppImage builds on Linux. Please update via your package manager or GitHub Releases."
                    .to_string()
            }
            Some("readonly_bundle") => {
                "Corbase is running from a read-only location. Move it to Applications or download the latest release manually."
                    .to_string()
            }
            _ => "Automatic updates are not available for this installation.".to_string(),
        });
    }

    let update = {
        let mut pending = state.updater.pending.lock().await;
        pending.take()
    };
    let update = match update {
        Some(u) => u,
        None => {
            let updater = app
                .updater()
                .map_err(|err| friendly_updater_error(&err.to_string()))?;
            match updater
                .check()
                .await
                .map_err(|err| friendly_updater_error(&err.to_string()))?
            {
                Some(u) => u,
                None => return Err("Already up to date.".to_string()),
            }
        }
    };

    let _ = app.emit(
        PROGRESS_EVENT_NAME,
        UpdateProgressEvent {
            phase: "downloading".to_string(),
            downloaded: 0,
            total: None,
        },
    );

    let app_for_progress = app.clone();
    let app_for_finish = app.clone();
    let mut downloaded: u64 = 0;
    let mut last_emitted_bytes: u64 = 0;
    let mut last_emitted_at: Option<Instant> = None;

    let bytes = update
        .download(
            move |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                let now = Instant::now();
                let is_complete = content_length.is_some_and(|total| downloaded >= total);
                let elapsed_ok = last_emitted_at
                    .is_none_or(|t| now.duration_since(t) >= PROGRESS_MIN_INTERVAL);
                let bytes_ok = downloaded.saturating_sub(last_emitted_bytes) >= PROGRESS_MIN_BYTES;
                if is_complete || elapsed_ok || bytes_ok {
                    last_emitted_at = Some(now);
                    last_emitted_bytes = downloaded;
                    let _ = app_for_progress.emit(
                        PROGRESS_EVENT_NAME,
                        UpdateProgressEvent {
                            phase: "downloading".to_string(),
                            downloaded,
                            total: content_length,
                        },
                    );
                }
            },
            move || {
                let _ = app_for_finish.emit(
                    PROGRESS_EVENT_NAME,
                    UpdateProgressEvent {
                        phase: "installing".to_string(),
                        downloaded,
                        total: Some(downloaded),
                    },
                );
            },
        )
        .await
        .map_err(|err| friendly_updater_error(&err.to_string()))?;

    let _ = app.emit(
        PROGRESS_EVENT_NAME,
        UpdateProgressEvent {
            phase: "installing".to_string(),
            downloaded,
            total: Some(bytes.len() as u64),
        },
    );

    #[cfg(target_os = "macos")]
    let macos_relaunch_bundle = std::env::current_exe()
        .ok()
        .and_then(|p| resolve_macos_app_bundle(&p))
        .and_then(|b| validate_macos_app_bundle(&b));

    update
        .install(bytes)
        .map_err(|err| friendly_updater_error(&err.to_string()))?;

    let _ = app.emit(
        PROGRESS_EVENT_NAME,
        UpdateProgressEvent {
            phase: "relaunching".to_string(),
            downloaded,
            total: Some(downloaded),
        },
    );

    let sidecar = Arc::clone(&state.sidecar);
    let _ = tauri::async_runtime::spawn_blocking(move || sidecar.shutdown()).await;

    #[cfg(target_os = "macos")]
    {
        use std::os::unix::process::CommandExt;

        if let Some(bundle_path) = macos_relaunch_bundle {
            let (args, shell) = build_macos_relaunch_args(&bundle_path, std::process::id());
            match std::process::Command::new(shell)
                .args(args)
                .env("PATH", "/usr/bin:/bin")
                .process_group(0)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
            {
                Ok(_child) => {
                    app.exit(0);
                    return Ok(());
                }
                Err(err) => {
                    eprintln!(
                        "[updater] warning: failed to spawn macOS LaunchServices relaunch helper ({shell}): {err}; falling back to app.restart()"
                    );
                }
            }
        }
        app.restart();
    }
    #[cfg(not(target_os = "macos"))]
    {
        app.restart();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_release_urls_with_or_without_version() {
        assert_eq!(
            format_release_url(None),
            format!("{GITHUB_URL}/releases/latest")
        );
        assert_eq!(
            format_release_url(Some("   ")),
            format!("{GITHUB_URL}/releases/latest")
        );
        assert_eq!(
            format_release_url(Some("1.2.0")),
            format!("{GITHUB_URL}/releases/tag/v1.2.0")
        );
        assert_eq!(
            format_release_url(Some("v1.2.0")),
            format!("{GITHUB_URL}/releases/tag/v1.2.0")
        );
    }

    #[test]
    fn detects_linux_and_macos_install_capabilities() {
        let linux_deb = detect_install_capability("linux", None, None);
        assert_eq!(linux_deb, (false, Some("linux_package")));

        let linux_empty_env = detect_install_capability("linux", None, Some(OsStr::new("  ")));
        assert_eq!(linux_empty_env, (false, Some("linux_package")));

        let linux_appimage =
            detect_install_capability("linux", None, Some(OsStr::new("/tmp/Corbase.AppImage")));
        assert_eq!(linux_appimage, (true, None));

        let unbundled_mac =
            detect_install_capability("macos", Some(Path::new("/tmp/corbase")), None);
        assert_eq!(unbundled_mac, (true, None));

        let temp_base = std::env::temp_dir().join(format!(
            "corbase_updater_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_base);
        let app_exe = temp_base.join("Corbase.app/Contents/MacOS/corbase");
        fs::create_dir_all(app_exe.parent().unwrap()).unwrap();
        assert_eq!(
            detect_install_capability("macos", Some(&app_exe), None),
            (true, None)
        );
        let _ = fs::remove_dir_all(&temp_base);

        let missing_bundle_exe = PathBuf::from("/Volumes/Corbase_ReadOnly/Corbase.app/Contents/MacOS/corbase");
        assert_eq!(
            detect_install_capability("macos", Some(&missing_bundle_exe), None),
            (false, Some("readonly_bundle"))
        );
    }

    #[test]
    fn maps_common_updater_errors_to_friendly_text() {
        assert!(friendly_updater_error("HTTP 404 Not Found")
            .contains("No published update manifest"));
        assert!(friendly_updater_error("invalid minisign signature")
            .contains("signature verification failed"));
        assert!(friendly_updater_error("dns error: failed to resolve host")
            .contains("Could not reach GitHub Releases"));
        assert!(friendly_updater_error("Permission denied (os error 13)")
            .contains("cannot replace the app"));
        assert_eq!(friendly_updater_error("custom detail"), "custom detail");
    }

    #[test]
    fn format_release_url_rejects_traversal_and_malformed_versions() {
        assert_eq!(
            format_release_url(Some("1.2.3")),
            "https://github.com/apogex/corbase/releases/tag/v1.2.3"
        );
        assert_eq!(
            format_release_url(Some("v2.0.0-beta.1")),
            "https://github.com/apogex/corbase/releases/tag/v2.0.0-beta.1"
        );
        for bad in [
            "1.2.0/../../../../attacker/repo/releases/latest",
            "1.2.0?redirect=https://evil.test",
            "1.2.0#frag",
            "1.2..3",
            "../latest",
            "",
        ] {
            assert_eq!(
                format_release_url(Some(bad)),
                "https://github.com/apogex/corbase/releases/latest",
                "Expected fallback for {bad}"
            );
        }
    }

    #[test]
    fn resolves_macos_app_bundle_paths() {
        assert_eq!(
            resolve_macos_app_bundle(Path::new("/Applications/Corbase.app/Contents/MacOS/corbase")),
            Some(PathBuf::from("/Applications/Corbase.app"))
        );
        assert_eq!(
            resolve_macos_app_bundle(Path::new(
                "/Users/test/My Apps/Corbase.app/Contents/MacOS/corbase"
            )),
            Some(PathBuf::from("/Users/test/My Apps/Corbase.app"))
        );
        assert_eq!(
            resolve_macos_app_bundle(Path::new(
                r#"/Users/dima/Мои "Apps" '$HOME'/Corbase.app/Contents/MacOS/corbase"#
            )),
            Some(PathBuf::from(r#"/Users/dima/Мои "Apps" '$HOME'/Corbase.app"#))
        );
        assert_eq!(resolve_macos_app_bundle(Path::new("/tmp/corbase")), None);
    }

    #[test]
    fn builds_safe_macos_relaunch_args_without_shell_interpolation() {
        let bundle_path = Path::new(r#"/Users/dima/My "Apps" '$HOME'/Corbase.app"#);
        let (args, shell) = build_macos_relaunch_args(bundle_path, 42424);

        assert_eq!(shell, "/bin/sh");
        assert_eq!(args.len(), 5);
        assert_eq!(args[0], OsStr::new("-c"));
        assert_eq!(args[2], OsStr::new("corbase-relaunch"));
        assert_eq!(args[3], bundle_path.as_os_str());
        assert_eq!(args[4], OsStr::new("42424"));

        let script = args[1].to_str().expect("script must be valid UTF-8");
        assert!(script.contains("/bin/sleep 0.1"));
        assert!(script.contains("/bin/sleep 0.2"));
        assert!(!script.contains(" sleep "));
        assert!(script.contains(r#"[ "$i" -lt 100 ]"#));
        assert!(script.contains(r#"exec /usr/bin/open -- "$1""#));
        assert!(!script.contains(" -n "));
        assert!(!script.contains("$HOME"));
        assert!(!script.contains(r#"My "Apps""#));
        assert!(!script.contains("42424"));
    }

    #[test]
    fn validates_macos_app_bundle_structure_and_rejects_symlinks() {
        let temp_base = std::env::temp_dir().join(format!(
            "corbase_validate_bundle_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&temp_base);

        let valid_bundle = temp_base.join("Corbase.app");
        fs::create_dir_all(valid_bundle.join("Contents/MacOS")).unwrap();
        let expected_canonical = fs::canonicalize(&valid_bundle).unwrap();
        assert_eq!(
            validate_macos_app_bundle(&valid_bundle),
            Some(expected_canonical)
        );

        let incomplete_bundle = temp_base.join("Incomplete.app");
        fs::create_dir_all(&incomplete_bundle).unwrap();
        assert_eq!(validate_macos_app_bundle(&incomplete_bundle), None);

        #[cfg(unix)]
        {
            let symlink_bundle = temp_base.join("Symlink.app");
            std::os::unix::fs::symlink(&valid_bundle, &symlink_bundle).unwrap();
            assert_eq!(validate_macos_app_bundle(&symlink_bundle), None);
        }

        assert_eq!(
            validate_macos_app_bundle(&temp_base.join("Missing.app")),
            None
        );

        let _ = fs::remove_dir_all(&temp_base);
    }
}
