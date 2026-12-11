use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::db::DesktopPreferences;
use crate::error::AppError;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PttEvent {
    pub active: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioActionEvent {
    pub action: &'static str,
}

/// Registers system-wide global hotkeys (Push-to-Talk, Toggle Mute, Toggle Deafen)
/// so voice controls work reliably even while in fullscreen games or other apps.
pub fn sync_shortcuts(app: &AppHandle, prefs: &DesktopPreferences) -> Result<Vec<String>, AppError> {
    let manager = app.global_shortcut();
    let _ = manager.unregister_all();

    let mut registered = Vec::new();

    if let Some(ptt) = parse_shortcut(&prefs.push_to_talk_shortcut)? {
        let app_handle = app.clone();
        match manager.on_shortcut(ptt, move |_app, _shortcut, event| {
            let active = matches!(event.state(), ShortcutState::Pressed);
            let _ = app_handle.emit("desktop://ptt-state", PttEvent { active });
        }) {
            Ok(()) => registered.push(prefs.push_to_talk_shortcut.clone()),
            Err(err) => tracing::warn!("Could not bind Push-to-Talk shortcut: {err}"),
        }
    }

    if let Some(mute) = parse_shortcut(&prefs.mute_shortcut)? {
        let app_handle = app.clone();
        match manager.on_shortcut(mute, move |_app, _shortcut, event| {
            if matches!(event.state(), ShortcutState::Pressed) {
                let _ = app_handle.emit(
                    "desktop://audio-action",
                    AudioActionEvent {
                        action: "toggle-mute",
                    },
                );
            }
        }) {
            Ok(()) => registered.push(prefs.mute_shortcut.clone()),
            Err(err) => tracing::warn!("Could not bind Mute shortcut: {err}"),
        }
    }

    if let Some(deafen) = parse_shortcut(&prefs.deafen_shortcut)? {
        let app_handle = app.clone();
        match manager.on_shortcut(deafen, move |_app, _shortcut, event| {
            if matches!(event.state(), ShortcutState::Pressed) {
                let _ = app_handle.emit(
                    "desktop://audio-action",
                    AudioActionEvent {
                        action: "toggle-deafen",
                    },
                );
            }
        }) {
            Ok(()) => registered.push(prefs.deafen_shortcut.clone()),
            Err(err) => tracing::warn!("Could not bind Deafen shortcut: {err}"),
        }
    }

    Ok(registered)
}

fn parse_shortcut(raw: &str) -> Result<Option<Shortcut>, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    trimmed
        .parse::<Shortcut>()
        .map(Some)
        .map_err(|err| AppError::Validation(format!("Invalid shortcut '{trimmed}': {err}")))
}

#[cfg(test)]
mod tests {
    use super::parse_shortcut;

    #[test]
    fn parses_common_recorded_shortcuts_and_blank() {
        assert!(parse_shortcut("").unwrap().is_none());
        assert!(parse_shortcut("Alt+V").unwrap().is_some());
        assert!(parse_shortcut("Ctrl+Shift+M").unwrap().is_some());
        assert!(parse_shortcut("Ctrl+Shift+D").unwrap().is_some());
        assert!(parse_shortcut("Ctrl+Space").unwrap().is_some());
        assert!(parse_shortcut("Alt+F8").unwrap().is_some());
    }
}
