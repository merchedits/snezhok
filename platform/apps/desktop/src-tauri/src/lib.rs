pub mod autostart;
pub mod commands;
pub mod db;
pub mod error;
pub mod hotkey;
pub mod http;
pub mod origin;
pub mod transfer;
pub mod tray;
pub mod vault;

use parking_lot::Mutex;
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, WindowEvent};
use tracing::warn;

use crate::db::{LocalDatabase, WindowGeometry};
use crate::http::DesktopHttpClient;
use crate::transfer::TransferManager;
use crate::vault::SessionVault;

pub struct AppState {
    pub db: LocalDatabase,
    pub vault: SessionVault,
    pub transfers: TransferManager,
    pub http: DesktopHttpClient,
    pub active_shortcuts: Mutex<Vec<String>>,
    pub auth_cache: Mutex<Option<(String, String)>>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "snezhok_desktop=info".into()),
        )
        .try_init();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            tray::focus_main_window(app);
            if let Some(deep_link) = args.iter().find(|arg| arg.starts_with("snezhok://")) {
                let _ = app.emit("desktop://deep-link", deep_link.clone());
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("snezhok-media", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<AppState>();
                let (origin, token) = {
                    let cached = state.auth_cache.lock().clone();
                    match cached {
                        Some((orig, tok)) => (orig, Some(tok)),
                        None => (
                            state
                                .db
                                .load_preferences()
                                .map(|p| p.server_origin)
                                .unwrap_or_else(|_| crate::origin::DEFAULT_SERVER_ORIGIN.to_string()),
                            None,
                        ),
                    }
                };
                let response = state.http.proxy_media(&origin, token.as_deref(), &request).await;
                responder.respond(response);
            });
        })
        .setup(|app| {
            let data_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| std::io::Error::other(e.to_string()))?;

            let db = LocalDatabase::open(data_dir.join("snezhok-desktop.sqlite"))?;
            let vault = SessionVault::new(data_dir.join("vault"))?;
            let transfers = TransferManager::new()?;
            let http = DesktopHttpClient::new()?;
            let initial_auth = vault
                .load()
                .ok()
                .flatten()
                .map(|s| (s.server_origin, s.access_token));

            let prefs = db.load_preferences().unwrap_or_default();
            let bound_shortcuts = match hotkey::sync_shortcuts(app.handle(), &prefs) {
                Ok(list) => list,
                Err(err) => {
                    warn!("Global shortcuts could not all be bound: {err}");
                    Vec::new()
                }
            };

            if let Ok(Some(geom)) = db.load_window_geometry() {
                if let Some(window) = app.get_webview_window("main") {
                    if geom.width >= 720 && geom.height >= 540 {
                        let _ = window.set_size(PhysicalSize::new(geom.width, geom.height));
                        let monitors: Vec<(i32, i32, u32, u32)> = window
                            .available_monitors()
                            .map(|list| {
                                list.into_iter()
                                    .map(|m| {
                                        let p = m.position();
                                        let s = m.size();
                                        (p.x, p.y, s.width, s.height)
                                    })
                                    .collect()
                            })
                            .unwrap_or_default();
                        if is_position_on_monitors(geom.x, geom.y, &monitors) {
                            let _ = window.set_position(PhysicalPosition::new(geom.x, geom.y));
                        } else {
                            let _ = window.center();
                        }
                    }
                    if geom.maximized {
                        let _ = window.maximize();
                    }
                }
            }

            // Start minimized to tray when launched automatically on login.
            if std::env::args().any(|arg| arg == "--minimized") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            if let Err(err) = tray::setup_tray(app.handle()) {
                warn!("Tray initialization failed: {err}");
            }

            app.manage(AppState {
                db,
                vault,
                transfers,
                http,
                active_shortcuts: Mutex::new(bound_shortcuts),
                auth_cache: Mutex::new(initial_auth),
            });

            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. } => {
                if let Some(state) = window.try_state::<AppState>() {
                    let signed_in = state.auth_cache.lock().is_some();
                    if signed_in {
                        if let Ok(prefs) = state.db.load_preferences() {
                            if prefs.close_to_tray {
                                api.prevent_close();
                                let _ = window.hide();
                            }
                        }
                    }
                }
            }
            WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                if let Some(state) = window.try_state::<AppState>() {
                    if window.is_minimized().unwrap_or(false) {
                        return;
                    }
                    if let (Ok(pos), Ok(size), Ok(maximized)) = (
                        window.outer_position(),
                        window.outer_size(),
                        window.is_maximized(),
                    ) {
                        if maximized {
                            if let Ok(Some(mut prev)) = state.db.load_window_geometry() {
                                prev.maximized = true;
                                let _ = state.db.save_window_geometry(&prev);
                            }
                        } else if size.width >= 720
                            && size.height >= 540
                            && pos.x > -10_000
                            && pos.y > -10_000
                        {
                            let _ = state.db.save_window_geometry(&WindowGeometry {
                                x: pos.x,
                                y: pos.y,
                                width: size.width,
                                height: size.height,
                                maximized: false,
                            });
                        }
                    }
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_desktop_preferences,
            commands::update_desktop_preferences,
            commands::load_vault_session,
            commands::save_vault_session,
            commands::clear_vault_session,
            commands::db_save_kv,
            commands::db_load_kv,
            commands::db_upsert_messages,
            commands::db_load_messages,
            commands::db_search_messages_fts,
            commands::db_upsert_outbox,
            commands::db_remove_outbox,
            commands::db_list_outbox,
            commands::db_save_draft,
            commands::db_load_draft,
            commands::db_wipe_account,
            commands::native_upload_file,
            commands::native_download_file,
            commands::native_cancel_transfer,
            commands::update_badge_status,
            commands::notify_desktop,
            commands::get_desktop_diagnostics,
            commands::desktop_http_request,
            commands::window_minimize,
            commands::window_toggle_maximize,
            commands::window_close,
            commands::window_start_drag,
            commands::window_is_maximized,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Snezhok desktop application");
}

fn is_position_on_monitors(x: i32, y: i32, monitors: &[(i32, i32, u32, u32)]) -> bool {
    monitors.iter().any(|&(mx, my, mw, mh)| {
        let right = mx.saturating_add(mw as i32);
        let bottom = my.saturating_add(mh as i32);
        x + 80 > mx && x < right - 80 && y + 40 > my && y < bottom - 80
    })
}

#[cfg(test)]
mod tests {
    use super::is_position_on_monitors;

    #[test]
    fn rejects_minimized_and_unplugged_monitor_positions() {
        let primary = vec![(0, 0, 1920, 1080)];
        assert!(is_position_on_monitors(100, 100, &primary));
        assert!(!is_position_on_monitors(-32000, -32000, &primary));
        assert!(!is_position_on_monitors(2400, 120, &primary));
        assert!(!is_position_on_monitors(100, 100, &[]));
    }
}
