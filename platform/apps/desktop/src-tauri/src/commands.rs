use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType};
use tauri_plugin_notification::NotificationExt;

use crate::autostart;
use crate::db::{
    CachedMessageRecord, DatabaseStats, DesktopPreferences, FtsSearchHit, OutboxRecord,
};
use crate::error::AppError;
use crate::hotkey;
use crate::http::{DesktopHttpRequest, DesktopHttpResponse};
use crate::origin::ServerOrigin;
use crate::transfer::{DownloadRequest, DownloadResult, UploadRequest};
use crate::tray;
use crate::vault::StoredSession;
use crate::AppState;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopDiagnostics {
    pub app_version: &'static str,
    pub os: &'static str,
    pub arch: &'static str,
    pub vault_backend: &'static str,
    pub autostart_enabled: bool,
    pub active_transfers: usize,
    pub active_shortcuts: Vec<String>,
    pub db_stats: Option<DatabaseStats>,
}

#[tauri::command]
pub fn get_desktop_preferences(state: State<'_, AppState>) -> Result<DesktopPreferences, AppError> {
    let mut prefs = state.db.load_preferences()?;
    if let Ok(actual_autostart) = autostart::is_enabled() {
        prefs.start_on_login = actual_autostart;
    }
    Ok(prefs)
}

#[tauri::command]
pub fn update_desktop_preferences(
    app: AppHandle,
    state: State<'_, AppState>,
    mut prefs: DesktopPreferences,
) -> Result<DesktopPreferences, AppError> {
    let parsed_origin = ServerOrigin::parse(&prefs.server_origin)?;
    prefs.server_origin = parsed_origin.canonical();
    prefs.start_on_login = autostart::set_enabled(prefs.start_on_login)?;
    let bound = hotkey::sync_shortcuts(&app, &prefs)?;
    *state.active_shortcuts.lock() = bound;
    state.db.save_preferences(&prefs)?;
    Ok(prefs)
}

#[tauri::command]
pub fn load_vault_session(state: State<'_, AppState>) -> Result<Option<StoredSession>, AppError> {
    let loaded = state.vault.load()?;
    *state.auth_cache.lock() = loaded
        .as_ref()
        .map(|s| (s.server_origin.clone(), s.access_token.clone()));
    Ok(loaded)
}

#[tauri::command]
pub fn save_vault_session(
    state: State<'_, AppState>,
    mut session: StoredSession,
) -> Result<(), AppError> {
    session.server_origin = ServerOrigin::parse(&session.server_origin)?.canonical();
    state.vault.save(&session)?;
    *state.auth_cache.lock() = Some((session.server_origin.clone(), session.access_token.clone()));
    Ok(())
}

#[tauri::command]
pub fn clear_vault_session(
    state: State<'_, AppState>,
    wipe_account_id: Option<String>,
) -> Result<(), AppError> {
    *state.auth_cache.lock() = None;
    state.vault.clear()?;
    if let Some(account_id) = wipe_account_id {
        if !account_id.trim().is_empty() {
            state.db.wipe_account(&account_id)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn db_save_kv(
    state: State<'_, AppState>,
    account_id: String,
    key: String,
    value: Value,
) -> Result<(), AppError> {
    state.db.save_kv(&account_id, &key, &value)
}

#[tauri::command]
pub fn db_load_kv(
    state: State<'_, AppState>,
    account_id: String,
    key: String,
) -> Result<Option<Value>, AppError> {
    state.db.load_kv(&account_id, &key)
}

#[tauri::command]
pub fn db_upsert_messages(
    state: State<'_, AppState>,
    account_id: String,
    stream_id: String,
    records: Vec<CachedMessageRecord>,
) -> Result<usize, AppError> {
    state.db.upsert_messages(&account_id, &stream_id, &records)
}

#[tauri::command]
pub fn db_load_messages(
    state: State<'_, AppState>,
    account_id: String,
    stream_id: String,
    limit: Option<i64>,
) -> Result<Vec<Value>, AppError> {
    state
        .db
        .load_messages(&account_id, &stream_id, limit.unwrap_or(150))
}

#[tauri::command]
pub fn db_search_messages_fts(
    state: State<'_, AppState>,
    account_id: String,
    query: String,
    stream_id: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<FtsSearchHit>, AppError> {
    state.db.search_messages_fts(
        &account_id,
        &query,
        stream_id.as_deref(),
        limit.unwrap_or(40),
    )
}

#[tauri::command]
pub fn db_upsert_outbox(
    state: State<'_, AppState>,
    account_id: String,
    record: OutboxRecord,
) -> Result<(), AppError> {
    state.db.upsert_outbox(&account_id, &record)
}

#[tauri::command]
pub fn db_remove_outbox(
    state: State<'_, AppState>,
    account_id: String,
    client_id: String,
) -> Result<(), AppError> {
    state.db.remove_outbox(&account_id, &client_id)
}

#[tauri::command]
pub fn db_list_outbox(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<Vec<OutboxRecord>, AppError> {
    state.db.list_outbox(&account_id)
}

#[tauri::command]
pub fn db_save_draft(
    state: State<'_, AppState>,
    account_id: String,
    stream_id: String,
    text: String,
) -> Result<(), AppError> {
    state.db.save_draft(&account_id, &stream_id, &text)
}

#[tauri::command]
pub fn db_load_draft(
    state: State<'_, AppState>,
    account_id: String,
    stream_id: String,
) -> Result<String, AppError> {
    state.db.load_draft(&account_id, &stream_id)
}

#[tauri::command]
pub fn db_wipe_account(state: State<'_, AppState>, account_id: String) -> Result<(), AppError> {
    state.db.wipe_account(&account_id)
}

#[tauri::command]
pub async fn native_upload_file(
    app: AppHandle,
    state: State<'_, AppState>,
    request: UploadRequest,
) -> Result<Value, AppError> {
    let app_handle = app.clone();
    state
        .transfers
        .upload_file(request, move |event| {
            let _ = app_handle.emit("desktop://transfer-progress", &event);
        })
        .await
}

#[tauri::command]
pub async fn native_download_file(
    app: AppHandle,
    state: State<'_, AppState>,
    request: DownloadRequest,
) -> Result<DownloadResult, AppError> {
    let app_handle = app.clone();
    state
        .transfers
        .download_file(request, move |event| {
            let _ = app_handle.emit("desktop://transfer-progress", &event);
        })
        .await
}

#[tauri::command]
pub fn native_cancel_transfer(state: State<'_, AppState>, transfer_id: String) -> bool {
    state.transfers.cancel(&transfer_id)
}

#[tauri::command]
pub fn update_badge_status(
    app: AppHandle,
    unread_count: u32,
    in_call: bool,
) -> Result<(), AppError> {
    tray::update_tray_tooltip(&app, unread_count, in_call)?;
    if let Some(window) = app.get_webview_window("main") {
        let title = if in_call {
            "Снежок — В звонке".to_string()
        } else if unread_count > 0 {
            format!("({unread_count}) Снежок")
        } else {
            "Снежок".to_string()
        };
        let _ = window.set_title(&title);
    }
    Ok(())
}

#[tauri::command]
pub fn notify_desktop(
    app: AppHandle,
    title: String,
    body: String,
    urgent: Option<bool>,
) -> Result<(), AppError> {
    let _ = app.notification().builder().title(&title).body(&body).show();
    if let Some(window) = app.get_webview_window("main") {
        let focused = window.is_focused().unwrap_or(false);
        if !focused {
            let attention = if urgent.unwrap_or(false) {
                UserAttentionType::Critical
            } else {
                UserAttentionType::Informational
            };
            let _ = window.request_user_attention(Some(attention));
        }
    }
    Ok(())
}

#[tauri::command]
pub fn get_desktop_diagnostics(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> Result<DesktopDiagnostics, AppError> {
    let db_stats = match account_id {
        Some(id) if !id.trim().is_empty() => state.db.stats(&id).ok(),
        _ => None,
    };
    Ok(DesktopDiagnostics {
        app_version: env!("CARGO_PKG_VERSION"),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        vault_backend: state.vault.backend_name(),
        autostart_enabled: autostart::is_enabled().unwrap_or(false),
        active_transfers: state.transfers.active_count(),
        active_shortcuts: state.active_shortcuts.lock().clone(),
        db_stats,
    })
}

#[tauri::command]
pub async fn desktop_http_request(
    state: State<'_, AppState>,
    request: DesktopHttpRequest,
) -> Result<DesktopHttpResponse, AppError> {
    let allowed_origin = state
        .auth_cache
        .lock()
        .as_ref()
        .map(|(orig, _)| orig.clone())
        .or_else(|| state.db.load_preferences().ok().map(|p| p.server_origin))
        .unwrap_or_else(|| crate::origin::DEFAULT_SERVER_ORIGIN.to_string());
    state.http.send(&allowed_origin, request).await
}

#[tauri::command]
pub fn window_minimize(app: AppHandle) -> Result<(), AppError> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.minimize();
    }
    Ok(())
}

#[tauri::command]
pub fn window_toggle_maximize(app: AppHandle) -> Result<bool, AppError> {
    if let Some(window) = app.get_webview_window("main") {
        let maximized = window.is_maximized().unwrap_or(false);
        if maximized {
            let _ = window.unmaximize();
            return Ok(false);
        } else {
            let _ = window.maximize();
            return Ok(true);
        }
    }
    Ok(false)
}

#[tauri::command]
pub fn window_is_maximized(app: AppHandle) -> Result<bool, AppError> {
    Ok(app
        .get_webview_window("main")
        .and_then(|w| w.is_maximized().ok())
        .unwrap_or(false))
}

#[tauri::command]
pub fn window_close(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    if let Some(window) = app.get_webview_window("main") {
        let signed_in = state.auth_cache.lock().is_some();
        let hide_to_tray = signed_in
            && state
                .db
                .load_preferences()
                .map(|p| p.close_to_tray)
                .unwrap_or(true);
        if hide_to_tray {
            let _ = window.hide();
        } else {
            let _ = window.close();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn window_start_drag(app: AppHandle) -> Result<(), AppError> {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.start_dragging();
    }
    Ok(())
}
