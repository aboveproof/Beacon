mod models;
mod platform;
mod sse_client;
mod state;

use chrono::Utc;
use models::{
    AppSettings, BootstrapPayload, BridgeHealthResult, BridgeStatus, MonitorInfo,
    NightyBridgeProfile, NightyToastItem, ToastAuthor, ToastContext,
};
use serde::Serialize;
use state::{passes_filters, AppState};
use std::sync::{atomic::Ordering, Arc};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewWindow, WindowEvent,
};
use uuid::Uuid;

const EMBEDDED_BRIDGE_SCRIPT: &str = include_str!("../../bridge/nighty_toast_bridge.py");

#[derive(Debug, Clone, Serialize)]
struct OverlayBootstrapPayload {
    settings: AppSettings,
    bridge_statuses: Vec<BridgeStatus>,
    overlay_gen: u64,
}

fn require_main_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Command restricted to main window".to_string());
    }
    Ok(())
}

pub async fn dispatch_nighty_toast(
    app: &AppHandle,
    state: &Arc<AppState>,
    item: NightyToastItem,
    bridge_id: Option<&str>,
) {
    let settings = state.settings.read().await.clone();

    if !passes_filters(&settings.filters, &item) {
        return;
    }

    if item.source != "local" && state.is_duplicate(&item.title, &item.text).await {
        return;
    }

    state.push_history(item.clone()).await;
    let _ = app.emit("beacon:history-added", item.clone());

    if settings.behavior.dnd {
        return;
    }

    let mut vps_side: Option<String> = None;
    if settings.behavior.follow_vps {
        if let Some(bid) = bridge_id {
            if let Some(vps) = state
                .bridge_statuses
                .read()
                .await
                .get(bid)
                .and_then(|s| s.vps_settings.clone())
            {
                if vps.follow_nighty_settings {
                    if !vps.enabled {
                        return;
                    }
                    vps_side = vps.side;
                }
            }
        }
    }

    if settings.behavior.suppress_in_fullscreen && platform::is_foreground_fullscreen() {
        return;
    }

    let gen = state.overlay_gen.fetch_add(1, Ordering::SeqCst) + 1;
    platform::position_overlay_window(app, &settings, vps_side.as_deref(), None);
    if let Some(overlay) = app.get_webview_window("toast-overlay") {
        let _ = overlay.show();
    }
    let _ = app.emit(
        "beacon:toast",
        serde_json::json!({ "item": item, "overlay_gen": gen }),
    );
}

#[tauri::command]
async fn get_bootstrap(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<BootstrapPayload, String> {
    require_main_window(&window)?;
    let settings = state.settings.read().await.clone();
    let bridges = state.bridges.read().await.clone();
    let bridge_statuses = state.bridge_statuses.read().await.values().cloned().collect();
    let history = state.history.read().await.clone();
    let monitors = platform::list_monitors(&app);
    Ok(BootstrapPayload {
        settings,
        bridges,
        bridge_statuses,
        history,
        monitors,
    })
}

#[tauri::command]
async fn get_overlay_bootstrap(
    state: State<'_, Arc<AppState>>,
) -> Result<OverlayBootstrapPayload, String> {
    let settings = state.settings.read().await.clone();
    let bridge_statuses = state.bridge_statuses.read().await.values().cloned().collect();
    let overlay_gen = state.overlay_gen.load(Ordering::SeqCst);
    Ok(OverlayBootstrapPayload {
        settings,
        bridge_statuses,
        overlay_gen,
    })
}

#[tauri::command]
async fn list_monitors(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Vec<MonitorInfo>, String> {
    require_main_window(&window)?;
    Ok(platform::list_monitors(&app))
}

#[tauri::command]
async fn update_settings(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    require_main_window(&window)?;
    let prev_autostart = state.settings.read().await.behavior.autostart;
    if prev_autostart != new_settings.behavior.autostart {
        platform::set_autostart(new_settings.behavior.autostart)?;
    }

    *state.settings.write().await = new_settings.clone();
    state.save_config().await;

    let vps_side = state
        .active_vps_settings()
        .await
        .filter(|v| v.follow_nighty_settings)
        .and_then(|v| v.side);
    platform::position_overlay_window(&app, &new_settings, vps_side.as_deref(), None);
    let _ = app.emit("beacon:settings-updated", new_settings.clone());

    Ok(new_settings)
}

#[tauri::command]
async fn save_bridges(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    bridges: Vec<NightyBridgeProfile>,
) -> Result<Vec<NightyBridgeProfile>, String> {
    require_main_window(&window)?;
    *state.bridges.write().await = bridges.clone();
    state.save_config().await;
    sse_client::sync_all_bridges(app, state.inner().clone()).await;
    Ok(bridges)
}

#[tauri::command]
async fn test_bridge_connection(
    window: WebviewWindow,
    profile: NightyBridgeProfile,
) -> Result<BridgeHealthResult, String> {
    require_main_window(&window)?;
    Ok(sse_client::check_bridge_health(&profile).await)
}

#[tauri::command]
async fn send_bridge_notify(
    window: WebviewWindow,
    profile: NightyBridgeProfile,
    title: String,
    text: String,
    kind: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    sse_client::post_bridge_test(&profile, &title, &text, &kind).await
}

#[tauri::command]
async fn send_local_test_toast(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    title: String,
    text: String,
    kind: String,
    url: Option<String>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let item = NightyToastItem {
        id: Uuid::new_v4().to_string(),
        seq: None,
        bridge_id: "local".to_string(),
        bridge_name: "Local Preview".to_string(),
        title,
        text,
        url,
        kind: kind.to_uppercase(),
        source: "local".to_string(),
        author: Some(ToastAuthor {
            name: Some("Nighty".to_string()),
            id: None,
            avatar: None,
        }),
        context: Some(ToastContext {
            guild: Some("Nighty".to_string()),
            guild_id: None,
            channel: Some("notifications".to_string()),
            channel_id: None,
            message_id: None,
        }),
        attachments: Vec::new(),
        image_url: None,
        timestamp: Utc::now().to_rfc3339(),
        read: false,
    };
    dispatch_nighty_toast(&app, state.inner(), item, None).await;
    Ok(())
}

#[tauri::command]
async fn replay_notification(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    notification_id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    let item = {
        let hist = state.history.read().await;
        hist.iter()
            .find(|n| n.id == notification_id)
            .cloned()
            .ok_or_else(|| "Notification not found".to_string())?
    };
    let settings = state.settings.read().await.clone();
    let vps_side = state
        .active_vps_settings()
        .await
        .filter(|v| v.follow_nighty_settings)
        .and_then(|v| v.side);
    let gen = state.overlay_gen.fetch_add(1, Ordering::SeqCst) + 1;
    platform::position_overlay_window(&app, &settings, vps_side.as_deref(), None);
    if let Some(overlay) = app.get_webview_window("toast-overlay") {
        let _ = overlay.show();
    }
    let _ = app.emit(
        "beacon:toast",
        serde_json::json!({ "item": item, "overlay_gen": gen }),
    );
    Ok(())
}

#[tauri::command]
async fn open_notification_url(
    state: State<'_, Arc<AppState>>,
    url: String,
) -> Result<String, String> {
    let open_in_app = state.settings.read().await.behavior.open_in_app;
    platform::open_discord_url(&url, open_in_app)
}

#[tauri::command]
async fn copy_text(text: String) -> Result<(), String> {
    let mut cb = arboard::Clipboard::new().map_err(|e| e.to_string())?;
    cb.set_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
async fn mark_all_read(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    require_main_window(&window)?;
    {
        let mut hist = state.history.write().await;
        for item in hist.iter_mut() {
            item.read = true;
        }
    }
    state.save_history().await;
    let hist = state.history.read().await.clone();
    let _ = app.emit("beacon:history-replaced", hist);
    Ok(())
}

#[tauri::command]
async fn clear_history(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    require_main_window(&window)?;
    state.history.write().await.clear();
    state.save_history().await;
    let _ = app.emit("beacon:history-replaced", Vec::<NightyToastItem>::new());
    Ok(())
}

#[tauri::command]
async fn delete_notification(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    notification_id: String,
) -> Result<(), String> {
    require_main_window(&window)?;
    {
        let mut hist = state.history.write().await;
        hist.retain(|n| n.id != notification_id);
    }
    state.save_history().await;
    let hist = state.history.read().await.clone();
    let _ = app.emit("beacon:history-replaced", hist);
    Ok(())
}

#[tauri::command]
async fn hide_overlay_if_idle(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    seen_gen: u64,
) -> Result<(), String> {
    if state.overlay_gen.load(Ordering::SeqCst) == seen_gen {
        if let Some(overlay) = app.get_webview_window("toast-overlay") {
            let _ = overlay.hide();
        }
    }
    Ok(())
}

#[tauri::command]
async fn resize_overlay_height(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    height: f64,
) -> Result<(), String> {
    let settings = state.settings.read().await.clone();
    let vps_side = state
        .active_vps_settings()
        .await
        .filter(|v| v.follow_nighty_settings)
        .and_then(|v| v.side);
    platform::position_overlay_window(&app, &settings, vps_side.as_deref(), Some(height));
    Ok(())
}

#[tauri::command]
async fn get_bridge_script(window: WebviewWindow) -> Result<String, String> {
    require_main_window(&window)?;
    Ok(EMBEDDED_BRIDGE_SCRIPT.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_state = AppState::load();
    let boot_hidden = std::env::args().any(|a| a == "--boot");

    tauri::Builder::default()
        .manage(app_state.clone())
        .setup(move |app| {
            let handle = app.handle().clone();
            let state = app_state.clone();

            let open_item = MenuItem::with_id(app, "open", "Open Beacon", true, None::<&str>)?;
            let test_item = MenuItem::with_id(app, "test", "Send Test Toast", true, None::<&str>)?;
            let dnd_item =
                MenuItem::with_id(app, "dnd", "Toggle Do Not Disturb", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Beacon", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &test_item, &dnd_item, &quit_item])?;

            let tray_handle = handle.clone();
            let tray_state = state.clone();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Beacon for Nighty")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                    "test" => {
                        let a = app.clone();
                        let s = tray_state.clone();
                        tauri::async_runtime::spawn(async move {
                            let item = NightyToastItem {
                                id: Uuid::new_v4().to_string(),
                                seq: None,
                                bridge_id: "local".to_string(),
                                bridge_name: "Local Preview".to_string(),
                                title: "You got pinged".to_string(),
                                text: "Nighty Toast Bridge is active and forwarding notifications."
                                    .to_string(),
                                url: Some("https://discord.com/channels/@me".to_string()),
                                kind: "INFO".to_string(),
                                source: "local".to_string(),
                                author: None,
                                context: Some(ToastContext {
                                    guild: Some("Nighty".to_string()),
                                    guild_id: None,
                                    channel: Some("general".to_string()),
                                    channel_id: None,
                                    message_id: None,
                                }),
                                attachments: Vec::new(),
                                image_url: None,
                                timestamp: Utc::now().to_rfc3339(),
                                read: false,
                            };
                            dispatch_nighty_toast(&a, &s, item, None).await;
                        });
                    }
                    "dnd" => {
                        let a = app.clone();
                        let s = tray_state.clone();
                        tauri::async_runtime::spawn(async move {
                            let updated = {
                                let mut cfg = s.settings.write().await;
                                cfg.behavior.dnd = !cfg.behavior.dnd;
                                cfg.clone()
                            };
                            s.save_config().await;
                            let _ = a.emit("beacon:settings-updated", updated);
                        });
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(move |tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(win) = tray.app_handle().get_webview_window("main") {
                            if win.is_visible().unwrap_or(false) {
                                let _ = win.hide();
                            } else {
                                let _ = win.show();
                                let _ = win.unminimize();
                                let _ = win.set_focus();
                            }
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _ = tray_builder.build(&tray_handle)?;

            if let Some(main_win) = app.get_webview_window("main") {
                if boot_hidden {
                    let _ = main_win.hide();
                }
                let win_clone = main_win.clone();
                main_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = win_clone.hide();
                    }
                });
            }

            // Prevent Alt+F4 from permanently destroying the overlay webview
            if let Some(overlay_win) = app.get_webview_window("toast-overlay") {
                let ov_clone = overlay_win.clone();
                overlay_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = ov_clone.hide();
                    }
                });
            }

            let init_handle = handle.clone();
            let init_state = state.clone();
            tauri::async_runtime::spawn(async move {
                let settings = init_state.settings.read().await.clone();
                platform::position_overlay_window(&init_handle, &settings, None, None);
                sse_client::sync_all_bridges(init_handle, init_state).await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_bootstrap,
            get_overlay_bootstrap,
            list_monitors,
            update_settings,
            save_bridges,
            test_bridge_connection,
            send_bridge_notify,
            send_local_test_toast,
            replay_notification,
            open_notification_url,
            copy_text,
            mark_all_read,
            clear_history,
            delete_notification,
            hide_overlay_if_idle,
            resize_overlay_height,
            get_bridge_script
        ])
        .run(tauri::generate_context!())
        .expect("error while running Beacon");
}
