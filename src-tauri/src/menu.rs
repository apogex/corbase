#[cfg(target_os = "macos")]
use tauri::{
    menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder},
    AppHandle, Emitter, Manager, Runtime,
};

#[cfg(target_os = "macos")]
pub const MENU_ABOUT_ID: &str = "app_about";
#[cfg(target_os = "macos")]
pub const MENU_CHECK_UPDATES_ID: &str = "app_check_updates";
#[cfg(target_os = "macos")]
pub const MENU_SETTINGS_ID: &str = "app_settings";
#[cfg(target_os = "macos")]
pub const MENU_OPEN_DATA_DIR_ID: &str = "app_open_data_dir";
#[cfg(target_os = "macos")]
pub const MENU_ZOOM_RESET_ID: &str = "view_zoom_reset";
#[cfg(target_os = "macos")]
pub const MENU_ZOOM_IN_ID: &str = "view_zoom_in";
#[cfg(target_os = "macos")]
pub const MENU_ZOOM_OUT_ID: &str = "view_zoom_out";

#[cfg(target_os = "macos")]
pub fn build_macos_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let about_item = MenuItemBuilder::with_id(MENU_ABOUT_ID, "About Corbase").build(app)?;
    let check_updates_item =
        MenuItemBuilder::with_id(MENU_CHECK_UPDATES_ID, "Check for Updates...").build(app)?;
    let settings_item = MenuItemBuilder::with_id(MENU_SETTINGS_ID, "Settings...")
        .accelerator("CmdOrCtrl+,")
        .build(app)?;
    let open_data_item =
        MenuItemBuilder::with_id(MENU_OPEN_DATA_DIR_ID, "Open Data Folder...").build(app)?;

    let app_submenu = SubmenuBuilder::new(app, "Corbase")
        .item(&about_item)
        .item(&check_updates_item)
        .separator()
        .item(&settings_item)
        .item(&open_data_item)
        .separator()
        .item(&PredefinedMenuItem::services(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::hide(app, None)?)
        .item(&PredefinedMenuItem::hide_others(app, None)?)
        .item(&PredefinedMenuItem::show_all(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::quit(app, None)?)
        .build()?;

    let edit_submenu = SubmenuBuilder::new(app, "Edit")
        .item(&PredefinedMenuItem::undo(app, None)?)
        .item(&PredefinedMenuItem::redo(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::cut(app, None)?)
        .item(&PredefinedMenuItem::copy(app, None)?)
        .item(&PredefinedMenuItem::paste(app, None)?)
        .item(&PredefinedMenuItem::select_all(app, None)?)
        .build()?;

    let zoom_reset_item = MenuItemBuilder::with_id(MENU_ZOOM_RESET_ID, "Actual Size")
        .accelerator("CmdOrCtrl+0")
        .build(app)?;
    let zoom_in_item = MenuItemBuilder::with_id(MENU_ZOOM_IN_ID, "Zoom In")
        .accelerator("CmdOrCtrl+=")
        .build(app)?;
    let zoom_out_item = MenuItemBuilder::with_id(MENU_ZOOM_OUT_ID, "Zoom Out")
        .accelerator("CmdOrCtrl+-")
        .build(app)?;

    let view_submenu = SubmenuBuilder::new(app, "View")
        .item(&zoom_reset_item)
        .item(&zoom_in_item)
        .item(&zoom_out_item)
        .separator()
        .item(&PredefinedMenuItem::fullscreen(app, None)?)
        .build()?;

    let window_submenu = SubmenuBuilder::new(app, "Window")
        .item(&PredefinedMenuItem::minimize(app, None)?)
        .item(&PredefinedMenuItem::maximize(app, None)?)
        .separator()
        .item(&PredefinedMenuItem::close_window(app, None)?)
        .build()?;

    MenuBuilder::new(app)
        .item(&app_submenu)
        .item(&edit_submenu)
        .item(&view_submenu)
        .item(&window_submenu)
        .build()
}

#[cfg(target_os = "macos")]
pub fn handle_menu_event<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        MENU_ABOUT_ID => {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit("open-about", ());
        }
        MENU_CHECK_UPDATES_ID => {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit("check-updates", ());
        }
        MENU_SETTINGS_ID => {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
            let _ = app.emit("open-settings", ());
        }
        MENU_OPEN_DATA_DIR_ID => {
            let _ = crate::open_data_folder_impl(app, None);
        }
        MENU_ZOOM_RESET_ID => {
            let _ = app.state::<crate::AppState>().zoom.reset(app);
        }
        MENU_ZOOM_IN_ID => {
            let _ = app
                .state::<crate::AppState>()
                .zoom
                .step(app, crate::zoom::ZOOM_STEP);
        }
        MENU_ZOOM_OUT_ID => {
            let _ = app
                .state::<crate::AppState>()
                .zoom
                .step(app, -crate::zoom::ZOOM_STEP);
        }
        _ => {}
    }
}
