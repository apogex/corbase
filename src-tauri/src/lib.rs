mod menu;
mod paths;
mod sidecar;
mod ui_prefs;
mod updater;
mod zoom;

use std::fs;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, RunEvent, Runtime, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use paths::{
    resolve_config_dir, resolve_data_dir, resolve_data_subfolder, resolve_sidecar_command,
    resolve_third_party_licenses_path,
};
use sidecar::{BackendConfig, SidecarManager};
use updater::UpdaterState;
use zoom::{ZoomState, ZOOM_STEP};

const SIDECAR_READY_TIMEOUT: Duration = Duration::from_secs(30);
const GITHUB_URL: &str = "https://github.com/apogex/corbase";
const WIZARD_TARGET_WIDTH: f64 = 780.0;
const WIZARD_TARGET_HEIGHT: f64 = 760.0;
const WIZARD_MIN_WIDTH: f64 = 660.0;
const WIZARD_MIN_HEIGHT: f64 = 600.0;
const WIZARD_MARGIN: f64 = 16.0;
#[cfg(target_os = "macos")]
const WIZARD_TITLEBAR_RESERVE: f64 = 28.0;
#[cfg(not(target_os = "macos"))]
const WIZARD_TITLEBAR_RESERVE: f64 = 0.0;
const MAIN_MIN_WIDTH: f64 = 640.0;
const MAIN_MIN_HEIGHT: f64 = 520.0;
#[cfg(any(target_os = "linux", test))]
const SCALE_FACTOR_EPSILON: f64 = 1e-4;

#[cfg(any(target_os = "linux", test))]
fn is_tiling_wm_env<F>(get_var: F) -> bool
where
    F: Fn(&str) -> Option<String>,
{
    for key in [
        "HYPRLAND_INSTANCE_SIGNATURE",
        "SWAYSOCK",
        "NIRI_SOCKET",
        "I3SOCK",
    ] {
        if get_var(key)
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
        {
            return true;
        }
    }
    for key in [
        "XDG_CURRENT_DESKTOP",
        "XDG_SESSION_DESKTOP",
        "DESKTOP_SESSION",
    ] {
        if let Some(desktop) = get_var(key) {
            for part in desktop.split(':') {
                let raw = part.trim();
                let base = raw.rsplit('/').next().unwrap_or(raw);
                let norm = base.to_ascii_lowercase();
                let name = norm.strip_suffix(".desktop").unwrap_or(&norm);
                if matches!(
                    name,
                    "hyprland"
                        | "sway"
                        | "niri"
                        | "river"
                        | "i3"
                        | "bspwm"
                        | "awesome"
                        | "qtile"
                        | "dwm"
                        | "xmonad"
                ) {
                    return true;
                }
            }
        }
    }
    false
}

fn should_maximize_main_on_show_for(is_linux: bool, is_tiling: bool) -> bool {
    if is_linux {
        !is_tiling
    } else {
        true
    }
}

fn should_maximize_main_on_show() -> bool {
    #[cfg(target_os = "linux")]
    let is_tiling = is_tiling_wm_env(|key| std::env::var(key).ok());
    #[cfg(not(target_os = "linux"))]
    let is_tiling = false;
    should_maximize_main_on_show_for(cfg!(target_os = "linux"), is_tiling)
}

fn main_window_min_size_for(is_linux: bool) -> Option<tauri::Size> {
    // On Linux/GTK3 (especially Wayland/Hyprland tiling WMs), declaring GDK_HINT_MIN_SIZE
    // larger than a tiled slot causes GTK3/WebKitGTK to misalign surface geometry and
    // pointer hitboxes. Leave min_size unconstrained on Linux so compositors control tiling cleanly.
    if is_linux {
        None
    } else {
        Some(tauri::Size::Logical(tauri::LogicalSize::new(
            MAIN_MIN_WIDTH,
            MAIN_MIN_HEIGHT,
        )))
    }
}

fn main_window_min_size() -> Option<tauri::Size> {
    main_window_min_size_for(cfg!(target_os = "linux"))
}

fn wizard_window_min_size_for(is_linux: bool) -> Option<tauri::Size> {
    if is_linux {
        None
    } else {
        Some(tauri::Size::Logical(tauri::LogicalSize::new(
            WIZARD_MIN_WIDTH,
            WIZARD_MIN_HEIGHT,
        )))
    }
}

fn wizard_window_min_size() -> Option<tauri::Size> {
    wizard_window_min_size_for(cfg!(target_os = "linux"))
}

fn physical_size_to_logical(size: tauri::PhysicalSize<u32>, scale: f64) -> Option<(f64, f64)> {
    if !scale.is_finite() || !scale.is_normal() || scale <= 0.0 {
        return None;
    }
    let logical = size.to_logical::<f64>(scale);
    if !logical.width.is_finite()
        || !logical.height.is_finite()
        || logical.width <= 0.0
        || logical.height <= 0.0
    {
        return None;
    }
    Some((logical.width, logical.height))
}

fn logical_work_area<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Option<(f64, f64)> {
    let monitor = window.current_monitor().ok().flatten()?;
    physical_size_to_logical(monitor.work_area().size, monitor.scale_factor())
}

#[cfg(any(target_os = "linux", test))]
fn record_scale_factor_change(last_scale_bits: &AtomicU64, scale_factor: f64) -> bool {
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return false;
    }
    let next_bits = scale_factor.to_bits();
    let mut prev_bits = last_scale_bits.load(Ordering::Relaxed);
    loop {
        let prev = f64::from_bits(prev_bits);
        if prev.is_finite() && prev > 0.0 && (scale_factor - prev).abs() < SCALE_FACTOR_EPSILON {
            return false;
        }
        match last_scale_bits.compare_exchange_weak(
            prev_bits,
            next_bits,
            Ordering::AcqRel,
            Ordering::Relaxed,
        ) {
            Ok(_) => return true,
            Err(actual) => prev_bits = actual,
        }
    }
}

#[cfg(any(target_os = "linux", test))]
fn handle_scale_factor_changed(app_handle: &AppHandle, scale_factor: f64) {
    let state = app_handle.state::<AppState>();
    if !record_scale_factor_change(&state.last_scale_factor, scale_factor) {
        return;
    }
    let current_zoom = state.zoom.current();
    if (current_zoom - zoom::DEFAULT_ZOOM).abs() <= f64::EPSILON {
        return;
    }
    let target_scale_bits = scale_factor.to_bits();
    let app_for_main = app_handle.clone();
    let _ = app_handle.run_on_main_thread(move || {
        let state = app_for_main.state::<AppState>();
        if state.last_scale_factor.load(Ordering::Acquire) != target_scale_bits {
            return;
        }
        let latest_zoom = state.zoom.current();
        if (latest_zoom - zoom::DEFAULT_ZOOM).abs() > f64::EPSILON {
            if let Some(webview) = app_for_main.get_webview_window("main") {
                let _ = webview.set_zoom(latest_zoom);
            }
        }
    });
}

fn apply_main_min_size<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let _ = window.set_min_size(main_window_min_size());
}

fn compute_wizard_window_size(work_area_logical: Option<(f64, f64)>) -> (f64, f64) {
    let Some((avail_w, avail_h)) = work_area_logical else {
        return (WIZARD_TARGET_WIDTH, WIZARD_TARGET_HEIGHT);
    };
    let w = if avail_w < WIZARD_MIN_WIDTH {
        avail_w.min(WIZARD_TARGET_WIDTH)
    } else {
        (avail_w - WIZARD_MARGIN).clamp(WIZARD_MIN_WIDTH, WIZARD_TARGET_WIDTH)
    };
    let max_h = (avail_h - WIZARD_MARGIN - WIZARD_TITLEBAR_RESERVE).max(0.0);
    let h = if avail_h < WIZARD_MIN_HEIGHT {
        avail_h.min(WIZARD_TARGET_HEIGHT)
    } else {
        max_h.clamp(WIZARD_MIN_HEIGHT.min(max_h), WIZARD_TARGET_HEIGHT)
    };
    (w, h)
}

fn compute_fitted_wizard_size(
    requested_height: f64,
    work_area_logical: Option<(f64, f64)>,
) -> (f64, f64) {
    let (w, _) = compute_wizard_window_size(work_area_logical);
    let max_h = match work_area_logical {
        Some((_, avail_h)) => {
            if avail_h < WIZARD_MIN_HEIGHT {
                avail_h
            } else {
                (avail_h - WIZARD_MARGIN - WIZARD_TITLEBAR_RESERVE).max(0.0)
            }
        }
        None => 960.0,
    };
    let min_h = WIZARD_MIN_HEIGHT.min(max_h);
    let h = requested_height.clamp(min_h, max_h);
    (w, h)
}

pub struct AppState {
    pub sidecar: Arc<SidecarManager>,
    pub zoom: Arc<ZoomState>,
    pub updater: Arc<UpdaterState>,
    pub main_maximized_on_setup: AtomicBool,
    pub last_scale_factor: AtomicU64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub platform: String,
    pub data_dir: String,
    pub config_dir: String,
    pub backups_dir: String,
    pub github_url: String,
}

#[tauri::command]
async fn get_backend_config(state: State<'_, AppState>) -> Result<BackendConfig, String> {
    let sidecar = Arc::clone(&state.sidecar);
    tauri::async_runtime::spawn_blocking(move || sidecar.wait_until_ready(SIDECAR_READY_TIMEOUT))
        .await
        .map_err(|err| format!("Failed while waiting for backend startup: {err}"))?
}

#[tauri::command]
fn get_app_info(app: AppHandle) -> AppInfo {
    let data_dir = resolve_data_dir();
    let config_dir = resolve_config_dir();
    let backups_dir = data_dir.join("backups");
    AppInfo {
        version: app.package_info().version.to_string(),
        platform: std::env::consts::OS.to_string(),
        data_dir: data_dir.to_string_lossy().into_owned(),
        config_dir: config_dir.to_string_lossy().into_owned(),
        backups_dir: backups_dir.to_string_lossy().into_owned(),
        github_url: GITHUB_URL.to_string(),
    }
}

pub(crate) fn open_data_folder_impl<R: Runtime>(
    app: &AppHandle<R>,
    subfolder: Option<String>,
) -> Result<String, String> {
    let target = if subfolder.as_deref().map(str::trim) == Some("config") {
        resolve_config_dir()
    } else {
        let base = resolve_data_dir();
        resolve_data_subfolder(&base, subfolder.as_deref())?
    };
    if !target.exists() {
        fs::create_dir_all(&target)
            .map_err(|err| format!("Failed to create folder {}: {err}", target.display()))?;
    }
    let path_str = target.to_string_lossy().into_owned();
    app.opener()
        .open_path(&path_str, None::<&str>)
        .map_err(|err| format!("Failed to open {}: {err}", target.display()))?;
    Ok(path_str)
}

#[tauri::command]
fn open_data_folder(app: AppHandle, subfolder: Option<String>) -> Result<String, String> {
    open_data_folder_impl(&app, subfolder)
}

#[tauri::command]
fn open_third_party_licenses(app: AppHandle) -> Result<String, String> {
    let resource_dir = app.path().resource_dir().ok();
    let target = resolve_third_party_licenses_path(resource_dir.as_deref())
        .ok_or_else(|| "THIRD_PARTY_LICENSES.txt was not found in app resources.".to_string())?;
    let path_str = target.to_string_lossy().into_owned();
    app.opener()
        .open_path(&path_str, None::<&str>)
        .map_err(|err| format!("Failed to open {}: {err}", target.display()))?;
    Ok(path_str)
}

#[tauri::command]
fn get_ui_zoom(state: State<'_, AppState>) -> f64 {
    state.zoom.current()
}

#[tauri::command]
fn set_ui_zoom(app: AppHandle, state: State<'_, AppState>, zoom: f64) -> Result<f64, String> {
    state.zoom.apply(&app, zoom)
}

#[tauri::command]
fn zoom_in(app: AppHandle, state: State<'_, AppState>) -> Result<f64, String> {
    state.zoom.step(&app, ZOOM_STEP)
}

#[tauri::command]
fn zoom_out(app: AppHandle, state: State<'_, AppState>) -> Result<f64, String> {
    state.zoom.step(&app, -ZOOM_STEP)
}

#[tauri::command]
fn zoom_reset(app: AppHandle, state: State<'_, AppState>) -> Result<f64, String> {
    state.zoom.reset(&app)
}

#[tauri::command]
fn set_window_theme(app: AppHandle, theme: String) -> Result<String, String> {
    ui_prefs::apply_window_theme(&app, &theme)
}

fn should_show_main_immediately(config_dir: &std::path::Path, data_dir: &std::path::Path) -> bool {
    let dash_path = config_dir.join("dashboard.json");
    if let Ok(text) = fs::read_to_string(&dash_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&text) {
            if val
                .get("onboarding_completed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
            {
                return true;
            }
        }
    }
    let db_path = data_dir.join("db").join("health.duckdb");
    if let Ok(meta) = fs::metadata(&db_path) {
        if meta.len() > 4 * 1024 * 1024 {
            return true;
        }
    }
    false
}

fn apply_wizard_inner_size<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    target_inner_h: f64,
    work_area: Option<(f64, f64)>,
) {
    let (w, clamped_h) = compute_fitted_wizard_size(target_inner_h, work_area);
    let _ = window.set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, clamped_h)));
}

fn show_and_maximize_main<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    apply_main_min_size(window);
    let _ = window.show();
    let _ = window.set_focus();
    if should_maximize_main_on_show() && !window.is_maximized().unwrap_or(false) {
        let _ = window.maximize();
    }
}

fn prepare_wizard_window<R: Runtime>(window: &tauri::WebviewWindow<R>, state: &AppState) {
    state.main_maximized_on_setup.store(false, Ordering::SeqCst);
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let work_area = logical_work_area(window);
    let zoom = state.zoom.current();
    let target_inner_h = (WIZARD_TARGET_HEIGHT * zoom).ceil();
    let _ = window.set_min_size(wizard_window_min_size());
    apply_wizard_inner_size(window, target_inner_h, work_area);
    let _ = window.center();
}

#[tauri::command]
fn set_window_mode(app: AppHandle, state: State<'_, AppState>, mode: String) -> Result<String, String> {
    let normalized = mode.trim();
    if !matches!(
        normalized,
        "hidden" | "wizard-prepare" | "wizard" | "main" | "main-maximized"
    ) {
        return Err(format!("Unsupported window mode: {mode}"));
    }

    let Some(window) = app.get_webview_window("main") else {
        return Ok(normalized.to_string());
    };

    match normalized {
        "hidden" => {
            state.main_maximized_on_setup.store(false, Ordering::SeqCst);
            let _ = window.hide();
            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            }
        }
        "wizard-prepare" => {
            let _ = window.hide();
            prepare_wizard_window(&window, &state);
        }
        "wizard" => {
            prepare_wizard_window(&window, &state);
            let _ = window.show();
            let _ = window.set_focus();
        }
        "main" => {
            apply_main_min_size(&window);
            let _ = window.show();
            let _ = window.set_focus();
        }
        "main-maximized" => {
            if state.main_maximized_on_setup.swap(false, Ordering::SeqCst) {
                apply_main_min_size(&window);
                let _ = window.show();
                let _ = window.set_focus();
            } else {
                show_and_maximize_main(&window);
            }
        }
        _ => unreachable!(),
    }

    Ok(normalized.to_string())
}

#[tauri::command]
fn fit_wizard_height(
    app: AppHandle,
    height: f64,
    recenter: Option<bool>,
    reveal: Option<bool>,
) -> Result<(), String> {
    if !height.is_finite() || height <= 0.0 {
        return Ok(());
    }
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    let work_area = logical_work_area(&window);
    let zoom = app.state::<AppState>().zoom.current();
    let target_inner_h = (height * zoom).ceil();
    apply_wizard_inner_size(&window, target_inner_h, work_area);
    if recenter.unwrap_or(false) {
        let _ = window.center();
    }
    if reveal.unwrap_or(false) {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Ok(())
}

#[cfg(unix)]
fn install_signal_handlers(app_handle: AppHandle, sidecar: Arc<SidecarManager>) {
    use signal_hook::consts::{SIGINT, SIGTERM};
    use signal_hook::iterator::Signals;

    match Signals::new([SIGINT, SIGTERM]) {
        Ok(mut signals) => {
            std::thread::Builder::new()
                .name("corbase-signal-watcher".into())
                .spawn(move || {
                    if let Some(sig) = signals.forever().next() {
                        eprintln!("[tauri] received signal {sig}; stopping sidecar...");
                        sidecar.shutdown();
                        app_handle.exit(0);
                        std::thread::sleep(Duration::from_millis(600));
                        std::process::exit(0);
                    }
                })
                .ok();
        }
        Err(err) => {
            eprintln!("[tauri] warning: failed to install SIGINT/SIGTERM handler: {err}");
        }
    }
}

pub fn run() {
    let sidecar_mgr = Arc::new(SidecarManager::new());
    let zoom_state = Arc::new(ZoomState::load_initial());
    let updater_state = Arc::new(UpdaterState::new());
    let state = AppState {
        sidecar: Arc::clone(&sidecar_mgr),
        zoom: Arc::clone(&zoom_state),
        updater: Arc::clone(&updater_state),
        main_maximized_on_setup: AtomicBool::new(false),
        last_scale_factor: AtomicU64::new(0),
    };

    let sidecar_for_setup = Arc::clone(&sidecar_mgr);
    let sidecar_for_exit = Arc::clone(&sidecar_mgr);

    let app = tauri::Builder::default()
        .manage(state)
        // Must be first plugin so duplicate launches focus the active window before touching DuckDB.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_backend_config,
            open_data_folder,
            open_third_party_licenses,
            get_app_info,
            get_ui_zoom,
            set_ui_zoom,
            zoom_in,
            zoom_out,
            zoom_reset,
            set_window_theme,
            set_window_mode,
            fit_wizard_height,
            updater::check_for_update,
            updater::install_update
        ])
        .setup(move |app| {
            let initial_zoom = app.state::<AppState>().zoom.current();
            let initial_theme = ui_prefs::load_initial_theme();
            if let Some(window) = app.get_webview_window("main") {
                apply_main_min_size(&window);
                if (initial_zoom - zoom::DEFAULT_ZOOM).abs() > f64::EPSILON {
                    if let Err(err) = window.set_zoom(initial_zoom) {
                        eprintln!("[tauri] warning: failed to restore zoom {initial_zoom}: {err}");
                    }
                }
                if let Some(explicit_theme) = initial_theme {
                    if let Err(err) = window.set_theme(Some(explicit_theme)) {
                        eprintln!("[tauri] warning: failed to restore theme: {err}");
                    }
                }
                let bg_theme = initial_theme
                    .or_else(|| window.theme().ok())
                    .unwrap_or(tauri::Theme::Dark);
                let initial_bg = ui_prefs::theme_background_color(bg_theme);
                if let Err(err) = window.set_background_color(Some(initial_bg)) {
                    eprintln!("[tauri] warning: failed to restore background color: {err}");
                }
                if should_show_main_immediately(&resolve_config_dir(), &resolve_data_dir()) {
                    app.state::<AppState>()
                        .main_maximized_on_setup
                        .store(true, Ordering::SeqCst);
                    show_and_maximize_main(&window);
                }
            }

            #[cfg(target_os = "macos")]
            {
                let native_menu = menu::build_macos_menu(app.handle())?;
                app.set_menu(native_menu)?;
                let app_handle_menu = app.handle().clone();
                app.on_menu_event(move |_app, event| {
                    menu::handle_menu_event(&app_handle_menu, event.id().as_ref());
                });
            }

            #[cfg(unix)]
            install_signal_handlers(app.handle().clone(), Arc::clone(&sidecar_for_setup));

            let resource_dir = app.path().resource_dir().ok();
            match resolve_sidecar_command(resource_dir.as_deref())
                .and_then(|spec| sidecar_for_setup.spawn(&spec))
            {
                Ok(()) => {}
                Err(err) => {
                    eprintln!("[tauri] fatal sidecar startup error: {err}");
                    app.dialog()
                        .message(err)
                        .title("Corbase Startup Error")
                        .kind(MessageDialogKind::Error)
                        .blocking_show();
                    return Err(std::io::Error::other("Sidecar failed to start").into());
                }
            }

            // Watch early startup failures asynchronously so a crashed sidecar surfaces an error dialog.
            let app_handle_watch = app.handle().clone();
            let sidecar_watch = Arc::clone(&sidecar_for_setup);
            std::thread::Builder::new()
                .name("corbase-sidecar-startup-watch".into())
                .spawn(move || {
                    if let Err(err) = sidecar_watch.wait_until_ready(SIDECAR_READY_TIMEOUT) {
                        // Ignore normal shutdown errors triggered by closing early.
                        if err != "Backend sidecar is shutting down." {
                            eprintln!("[tauri] backend readiness error: {err}");
                            app_handle_watch
                                .dialog()
                                .message(err)
                                .title("Corbase Backend Error")
                                .kind(MessageDialogKind::Error)
                                .blocking_show();
                        }
                    }
                })
                .ok();

            // Safety watchdog: never leave the main window stuck hidden if the frontend fails to boot.
            let app_handle_visible = app.handle().clone();
            std::thread::Builder::new()
                .name("corbase-window-visibility-watchdog".into())
                .spawn(move || {
                    std::thread::sleep(Duration::from_secs(15));
                    if let Some(window) = app_handle_visible.get_webview_window("main") {
                        if matches!(window.is_visible(), Ok(false)) {
                            eprintln!(
                                "[tauri] warning: main window still hidden after 15s; forcing show"
                            );
                            show_and_maximize_main(&window);
                        }
                    }
                })
                .ok();

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { .. } if window.label() == "main" => {
                window.app_handle().exit(0);
            }
            WindowEvent::ThemeChanged(new_theme) if window.label() == "main" => {
                if let Err(err) =
                    window.set_background_color(Some(ui_prefs::theme_background_color(*new_theme)))
                {
                    eprintln!("[corbase] failed to update window background color: {err}");
                }
            }
            #[cfg(target_os = "linux")]
            WindowEvent::ScaleFactorChanged { scale_factor, .. } if window.label() == "main" => {
                handle_scale_factor_changed(window.app_handle(), *scale_factor);
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building Corbase application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            sidecar_for_exit.shutdown();
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_wizard_size_for_desktop_compact_and_unknown_monitors() {
        assert_eq!(
            compute_wizard_window_size(None),
            (WIZARD_TARGET_WIDTH, WIZARD_TARGET_HEIGHT)
        );
        assert_eq!(
            compute_wizard_window_size(Some((1920.0, 1080.0))),
            (WIZARD_TARGET_WIDTH, WIZARD_TARGET_HEIGHT)
        );
        assert_eq!(
            compute_wizard_window_size(Some((1280.0, 720.0))),
            (WIZARD_TARGET_WIDTH, 720.0 - WIZARD_MARGIN - WIZARD_TITLEBAR_RESERVE)
        );
        assert_eq!(
            compute_wizard_window_size(Some((600.0, 560.0))),
            (600.0, 560.0)
        );
        assert_eq!(
            compute_fitted_wizard_size(890.0, Some((1920.0, 1080.0))),
            (WIZARD_TARGET_WIDTH, 890.0)
        );
        assert_eq!(
            compute_fitted_wizard_size(890.0, Some((1280.0, 720.0))),
            (WIZARD_TARGET_WIDTH, 720.0 - WIZARD_MARGIN - WIZARD_TITLEBAR_RESERVE)
        );
        assert_eq!(
            compute_fitted_wizard_size(500.0, None),
            (WIZARD_TARGET_WIDTH, WIZARD_MIN_HEIGHT)
        );
        assert_eq!(
            compute_fitted_wizard_size(1200.0, None),
            (WIZARD_TARGET_WIDTH, 960.0)
        );
    }

    #[test]
    fn detects_returning_vs_clean_first_run_launch() {
        let base = std::env::temp_dir().join(format!(
            "corbase_first_run_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        let cfg_dir = base.join("config");
        let data_dir = base.join("data");
        fs::create_dir_all(data_dir.join("db")).unwrap();
        fs::create_dir_all(&cfg_dir).unwrap();

        assert!(!should_show_main_immediately(&cfg_dir, &data_dir));

        fs::write(
            cfg_dir.join("dashboard.json"),
            r#"{"onboarding_completed": true}"#,
        )
        .unwrap();
        assert!(should_show_main_immediately(&cfg_dir, &data_dir));

        fs::remove_file(cfg_dir.join("dashboard.json")).unwrap();
        assert!(!should_show_main_immediately(&cfg_dir, &data_dir));

        let db_file = fs::File::create(data_dir.join("db").join("health.duckdb")).unwrap();
        db_file.set_len(1600 * 1024).unwrap();
        assert!(!should_show_main_immediately(&cfg_dir, &data_dir));

        db_file.set_len(5 * 1024 * 1024).unwrap();
        assert!(should_show_main_immediately(&cfg_dir, &data_dir));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn detects_linux_tiling_wm_environments() {
        assert!(is_tiling_wm_env(|k| {
            (k == "HYPRLAND_INSTANCE_SIGNATURE").then(|| "abc123".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "SWAYSOCK").then(|| "/run/user/1000/sway-ipc.sock".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "NIRI_SOCKET").then(|| "/run/user/1000/niri.sock".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "I3SOCK").then(|| "/run/user/1000/i3-ipc.sock".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "XDG_CURRENT_DESKTOP").then(|| "Hyprland".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "XDG_CURRENT_DESKTOP").then(|| "sway:wlroots".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "XDG_SESSION_DESKTOP").then(|| "dwm".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "XDG_SESSION_DESKTOP").then(|| "River".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "DESKTOP_SESSION").then(|| "bspwm".to_string())
        }));
        assert!(is_tiling_wm_env(|k| {
            (k == "DESKTOP_SESSION").then(|| "/usr/share/xsessions/qtile.desktop".to_string())
        }));
        assert!(is_tiling_wm_env(|k| match k {
            "XDG_CURRENT_DESKTOP" => Some("wlroots".to_string()),
            "XDG_SESSION_DESKTOP" => Some("river".to_string()),
            _ => None,
        }));
        assert!(is_tiling_wm_env(|k| match k {
            "XDG_CURRENT_DESKTOP" => Some("   ".to_string()),
            "DESKTOP_SESSION" => Some("xmonad".to_string()),
            _ => None,
        }));
        assert!(!is_tiling_wm_env(|k| {
            (k == "XDG_CURRENT_DESKTOP").then(|| "GNOME".to_string())
        }));
        assert!(!is_tiling_wm_env(|k| {
            (k == "XDG_CURRENT_DESKTOP").then(|| "KDE".to_string())
        }));
        assert!(!is_tiling_wm_env(|k| {
            (k == "XDG_SESSION_DESKTOP").then(|| "gnome".to_string())
        }));
        assert!(!is_tiling_wm_env(|k| {
            (k == "DESKTOP_SESSION").then(|| "plasma".to_string())
        }));
        assert!(!is_tiling_wm_env(|k| {
            (k == "HYPRLAND_INSTANCE_SIGNATURE").then(|| "   ".to_string())
        }));
        assert!(!is_tiling_wm_env(|_| None));
    }

    #[test]
    fn configures_platform_appropriate_min_sizes_and_maximize_policy() {
        assert!(main_window_min_size_for(true).is_none());
        assert!(wizard_window_min_size_for(true).is_none());
        let Some(tauri::Size::Logical(main_min)) = main_window_min_size_for(false) else {
            panic!("expected logical min size on non-Linux");
        };
        assert_eq!(
            main_min,
            tauri::LogicalSize::new(MAIN_MIN_WIDTH, MAIN_MIN_HEIGHT)
        );
        assert!(main_min.width <= 720.0);
        assert!(main_min.height <= 560.0);
        assert_eq!(
            wizard_window_min_size_for(false),
            Some(tauri::Size::Logical(tauri::LogicalSize::new(
                WIZARD_MIN_WIDTH,
                WIZARD_MIN_HEIGHT
            )))
        );

        assert_eq!(
            main_window_min_size(),
            main_window_min_size_for(cfg!(target_os = "linux"))
        );
        assert_eq!(
            wizard_window_min_size(),
            wizard_window_min_size_for(cfg!(target_os = "linux"))
        );

        assert!(!should_maximize_main_on_show_for(true, true));
        assert!(should_maximize_main_on_show_for(true, false));
        assert!(should_maximize_main_on_show_for(false, true));
        assert!(should_maximize_main_on_show_for(false, false));
    }

    #[test]
    fn validates_monitor_scale_when_computing_logical_work_area() {
        let size = tauri::PhysicalSize::new(3840, 2160);
        assert_eq!(physical_size_to_logical(size, 2.0), Some((1920.0, 1080.0)));
        assert_eq!(
            physical_size_to_logical(tauri::PhysicalSize::new(2560, 1440), 1.25),
            Some((2048.0, 1152.0))
        );
        assert_eq!(physical_size_to_logical(size, 0.0), None);
        assert_eq!(physical_size_to_logical(size, -0.0), None);
        assert_eq!(physical_size_to_logical(size, -1.5), None);
        assert_eq!(physical_size_to_logical(size, f64::NAN), None);
        assert_eq!(physical_size_to_logical(size, f64::INFINITY), None);
        assert_eq!(physical_size_to_logical(size, f64::NEG_INFINITY), None);
        assert_eq!(physical_size_to_logical(size, 1e-320), None);
        assert_eq!(physical_size_to_logical(size, f64::MIN_POSITIVE), None);
        assert_eq!(
            physical_size_to_logical(tauri::PhysicalSize::new(0, 1080), 1.0),
            None
        );
        assert_eq!(
            physical_size_to_logical(tauri::PhysicalSize::new(1920, 0), 1.0),
            None
        );
    }

    #[test]
    fn deduplicates_scale_factor_changes_with_epsilon() {
        let last_scale = AtomicU64::new(0);

        assert!(!record_scale_factor_change(&last_scale, 0.0));
        assert!(!record_scale_factor_change(&last_scale, -1.0));
        assert!(!record_scale_factor_change(&last_scale, f64::NAN));
        assert!(!record_scale_factor_change(&last_scale, f64::INFINITY));
        assert_eq!(last_scale.load(Ordering::Acquire), 0);

        assert!(record_scale_factor_change(&last_scale, 1.5));
        assert_eq!(f64::from_bits(last_scale.load(Ordering::Acquire)), 1.5);

        assert!(!record_scale_factor_change(&last_scale, 1.5));
        assert!(!record_scale_factor_change(&last_scale, 1.50005));
        assert!(!record_scale_factor_change(&last_scale, 1.49995));
        assert_eq!(f64::from_bits(last_scale.load(Ordering::Acquire)), 1.5);

        assert!(record_scale_factor_change(&last_scale, 2.0));
        assert_eq!(f64::from_bits(last_scale.load(Ordering::Acquire)), 2.0);
        assert!(!record_scale_factor_change(&last_scale, 2.0));

        assert!(record_scale_factor_change(&last_scale, 1.25));
        assert_eq!(f64::from_bits(last_scale.load(Ordering::Acquire)), 1.25);

        let _: fn(&AppHandle, f64) = handle_scale_factor_changed;
    }
}
