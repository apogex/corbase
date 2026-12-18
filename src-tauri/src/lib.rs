mod menu;
mod paths;
mod sidecar;
mod ui_prefs;
mod zoom;

use std::fs;
use std::sync::Arc;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager, RunEvent, Runtime, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use paths::{
    resolve_config_dir, resolve_data_dir, resolve_data_subfolder, resolve_sidecar_command,
};
use sidecar::{BackendConfig, SidecarManager};
use zoom::{ZoomState, ZOOM_STEP};

const SIDECAR_READY_TIMEOUT: Duration = Duration::from_secs(30);
const GITHUB_URL: &str = "https://github.com/apogex/corbase";

pub struct AppState {
    pub sidecar: Arc<SidecarManager>,
    pub zoom: Arc<ZoomState>,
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
    paths::migrate_legacy_dirs_if_needed();
    let sidecar_mgr = Arc::new(SidecarManager::new());
    let zoom_state = Arc::new(ZoomState::load_initial());
    let state = AppState {
        sidecar: Arc::clone(&sidecar_mgr),
        zoom: Arc::clone(&zoom_state),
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
        .invoke_handler(tauri::generate_handler![
            get_backend_config,
            open_data_folder,
            get_app_info,
            get_ui_zoom,
            set_ui_zoom,
            zoom_in,
            zoom_out,
            zoom_reset,
            set_window_theme
        ])
        .setup(move |app| {
            let initial_zoom = app.state::<AppState>().zoom.current();
            let initial_theme = ui_prefs::load_initial_theme();
            let initial_bg = ui_prefs::theme_background_color(initial_theme);
            if let Some(window) = app.get_webview_window("main") {
                if let Err(err) = window.set_zoom(initial_zoom) {
                    eprintln!("[tauri] warning: failed to restore zoom {initial_zoom}: {err}");
                }
                if let Err(err) = window.set_theme(Some(initial_theme)) {
                    eprintln!("[tauri] warning: failed to restore theme: {err}");
                }
                if let Err(err) = window.set_background_color(Some(initial_bg)) {
                    eprintln!("[tauri] warning: failed to restore background color: {err}");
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

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { .. } = event {
                if window.label() == "main" {
                    window.app_handle().exit(0);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Corbase application");

    app.run(move |_app_handle, event| {
        if let RunEvent::Exit = event {
            sidecar_for_exit.shutdown();
        }
    });
}
