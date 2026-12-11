use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::error::AppError;
use crate::hotkey::AudioActionEvent;

pub const TRAY_ID: &str = "snezhok-tray";

pub fn setup_tray(app: &AppHandle) -> Result<(), AppError> {
    let show = MenuItem::with_id(app, "show", "Открыть Снежок / Open", true, None::<&str>)
        .map_err(|e| AppError::System(e.to_string()))?;
    let mute = MenuItem::with_id(app, "toggle-mute", "Микрофон / Toggle Mute", true, None::<&str>)
        .map_err(|e| AppError::System(e.to_string()))?;
    let deafen = MenuItem::with_id(app, "toggle-deafen", "Звук / Toggle Deafen", true, None::<&str>)
        .map_err(|e| AppError::System(e.to_string()))?;
    let sep = PredefinedMenuItem::separator(app).map_err(|e| AppError::System(e.to_string()))?;
    let quit = MenuItem::with_id(app, "quit", "Выйти / Quit", true, None::<&str>)
        .map_err(|e| AppError::System(e.to_string()))?;

    let menu = Menu::with_items(app, &[&show, &sep, &mute, &deafen, &sep, &quit])
        .map_err(|e| AppError::System(e.to_string()))?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Снежок")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => focus_main_window(app),
            "toggle-mute" => {
                let _ = app.emit(
                    "desktop://audio-action",
                    AudioActionEvent {
                        action: "toggle-mute",
                    },
                );
            }
            "toggle-deafen" => {
                let _ = app.emit(
                    "desktop://audio-action",
                    AudioActionEvent {
                        action: "toggle-deafen",
                    },
                );
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                focus_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder
        .build(app)
        .map_err(|e| AppError::System(e.to_string()))?;
    Ok(())
}

pub fn update_tray_tooltip(app: &AppHandle, unread: u32, in_call: bool) -> Result<(), AppError> {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = match (in_call, unread) {
            (true, 0) => "Снежок — В звонке".to_string(),
            (true, n) => format!("Снежок — В звонке ({n} непрочит.)"),
            (false, 0) => "Снежок".to_string(),
            (false, n) => format!("Снежок — {n} непрочитанных"),
        };
        tray.set_tooltip(Some(tooltip))
            .map_err(|e| AppError::System(e.to_string()))?;
    }
    Ok(())
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
