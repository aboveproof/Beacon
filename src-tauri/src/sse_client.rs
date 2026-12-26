use crate::{
    dispatch_nighty_toast,
    models::{
        BridgeHealthResult, BridgeStatus, NightyBridgeProfile, NightyToastItem, ToastAuthor,
        ToastContext, VpsNightySettings,
    },
    platform::position_overlay_window,
    state::AppState,
};
use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use serde::Deserialize;
use std::{
    net::IpAddr,
    sync::{atomic::Ordering, Arc},
    time::Duration,
};
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use url::Url;
use uuid::Uuid;

const MAX_SSE_BUFFER_BYTES: usize = 128 * 1024;
const MAX_SSE_EVENT_BYTES: usize = 128 * 1024;

#[derive(Debug, Deserialize)]
struct RawBridgeEvent {
    #[serde(default)]
    kind: Option<String>,
    #[serde(default)]
    seq: Option<u64>,
    #[serde(default)]
    ts: Option<f64>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(rename = "type", default)]
    event_type: Option<String>,
    #[serde(default)]
    source: Option<String>,
    #[serde(default)]
    author: Option<ToastAuthor>,
    #[serde(default)]
    context: Option<ToastContext>,
    #[serde(default)]
    attachments: Vec<String>,
    #[serde(default)]
    settings: Option<VpsNightySettings>,
    #[serde(default)]
    follow: Option<bool>,
}

fn format_reqwest_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        return "Request timed out".to_string();
    }
    if e.is_connect() {
        if let Some(src) = std::error::Error::source(&e) {
            return format!("Connection failed: {}", src);
        }
        return "Connection failed".to_string();
    }
    e.without_url().to_string()
}

fn build_bridge_url(profile: &NightyBridgeProfile, path: &str) -> Result<Url, String> {
    let scheme = if profile.scheme.eq_ignore_ascii_case("https") {
        "https"
    } else {
        "http"
    };

    let raw_host = profile.host.trim().trim_start_matches('[').trim_end_matches(']');
    if raw_host.is_empty()
        || raw_host.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, '@' | '/' | '?' | '#')
        })
    {
        return Err("Invalid bridge host".to_string());
    }

    let formatted_host = if raw_host.parse::<IpAddr>().is_ok() && raw_host.contains(':') {
        format!("[{}]", raw_host)
    } else {
        raw_host.to_string()
    };

    let default_port = if scheme == "https" { 443 } else { 80 };
    let authority = match profile.port {
        Some(p) if p > 0 && p != default_port => format!("{}:{}", formatted_host, p),
        _ => formatted_host,
    };

    let mut url = Url::parse(&format!("{}://{}", scheme, authority))
        .map_err(|_| "Invalid bridge host or port".to_string())?;
    url.set_path(path);
    Ok(url)
}

fn build_http_client(timeout: Option<Duration>) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none());
    if let Some(t) = timeout {
        builder = builder.timeout(t);
    }
    builder.build().map_err(|e| e.without_url().to_string())
}

async fn emit_bridge_statuses(app: &AppHandle, state: &Arc<AppState>) {
    let list: Vec<BridgeStatus> = state
        .bridge_statuses
        .read()
        .await
        .values()
        .cloned()
        .collect();
    let _ = app.emit("beacon:bridges-updated", list);
}

pub async fn sync_all_bridges(app: AppHandle, state: Arc<AppState>) {
    let _guard = state.sync_lock.lock().await;
    let gen = state.sync_gen.fetch_add(1, Ordering::SeqCst) + 1;

    let old: Vec<oneshot::Sender<()>> = state
        .bridge_cancels
        .write()
        .await
        .drain()
        .map(|(_, tx)| tx)
        .collect();
    for tx in old {
        let _ = tx.send(());
    }
    state.bridge_statuses.write().await.clear();

    let profiles = state.bridges.read().await.clone();
    for profile in profiles {
        if profile.enabled {
            spawn_bridge_worker(app.clone(), state.clone(), profile, gen).await;
        } else {
            state.bridge_statuses.write().await.insert(
                profile.id.clone(),
                BridgeStatus {
                    id: profile.id.clone(),
                    state: "offline".to_string(),
                    last_seq: 0,
                    last_error: None,
                    vps_settings: None,
                },
            );
        }
    }
    emit_bridge_statuses(&app, &state).await;
}

async fn update_status_if_current(
    app: &AppHandle,
    state: &Arc<AppState>,
    gen: u64,
    profile_id: &str,
    new_state: &str,
    last_seq: u64,
    last_error: Option<String>,
    keep_vps: bool,
) -> bool {
    if state.sync_gen.load(Ordering::SeqCst) != gen {
        return false;
    }
    {
        let mut statuses = state.bridge_statuses.write().await;
        let prev_vps = if keep_vps {
            statuses.get(profile_id).and_then(|s| s.vps_settings.clone())
        } else {
            None
        };
        statuses.insert(
            profile_id.to_string(),
            BridgeStatus {
                id: profile_id.to_string(),
                state: new_state.to_string(),
                last_seq,
                last_error,
                vps_settings: prev_vps,
            },
        );
    }
    emit_bridge_statuses(app, state).await;
    true
}

async fn spawn_bridge_worker(
    app: AppHandle,
    state: Arc<AppState>,
    profile: NightyBridgeProfile,
    gen: u64,
) {
    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    state
        .bridge_cancels
        .write()
        .await
        .insert(profile.id.clone(), cancel_tx);

    tauri::async_runtime::spawn(async move {
        let Ok(client) = build_http_client(None) else {
            return;
        };

        let mut last_seq: u64 = 0;
        let mut backoff = Duration::from_secs(1);

        loop {
            if !update_status_if_current(
                &app,
                &state,
                gen,
                &profile.id,
                "connecting",
                last_seq,
                None,
                true,
            )
            .await
            {
                return;
            }

            let mut sse_url = match build_bridge_url(&profile, "/events") {
                Ok(u) => u,
                Err(e) => {
                    let _ = update_status_if_current(
                        &app,
                        &state,
                        gen,
                        &profile.id,
                        "offline",
                        last_seq,
                        Some(e),
                        false,
                    )
                    .await;
                    return;
                }
            };

            if last_seq > 0 {
                sse_url
                    .query_pairs_mut()
                    .append_pair("since", &last_seq.to_string());
            }

            let mut req = client
                .get(sse_url)
                .header("Accept", "text/event-stream")
                .header("Cache-Control", "no-cache");
            if !profile.token.is_empty() {
                req = req.header("Authorization", format!("Bearer {}", profile.token));
            }
            if last_seq > 0 {
                req = req.header("Last-Event-ID", last_seq.to_string());
            }

            let resp_res = tokio::select! {
                _ = &mut cancel_rx => return,
                res = req.send() => res,
            };

            match resp_res {
                Ok(resp) => {
                    if resp.status().as_u16() == 401 {
                        let _ = update_status_if_current(
                            &app,
                            &state,
                            gen,
                            &profile.id,
                            "auth_error",
                            last_seq,
                            Some("Token rejected (HTTP 401)".to_string()),
                            false,
                        )
                        .await;
                        backoff = Duration::from_secs(30);
                    } else if !resp.status().is_success() {
                        let code = resp.status().as_u16();
                        let _ = update_status_if_current(
                            &app,
                            &state,
                            gen,
                            &profile.id,
                            "offline",
                            last_seq,
                            Some(format!("HTTP {}", code)),
                            false,
                        )
                        .await;
                    } else {
                        backoff = Duration::from_secs(1);
                        if !update_status_if_current(
                            &app,
                            &state,
                            gen,
                            &profile.id,
                            "online",
                            last_seq,
                            None,
                            true,
                        )
                        .await
                        {
                            return;
                        }

                        let mut stream = resp.bytes_stream();
                        let mut raw_buf: Vec<u8> = Vec::with_capacity(4096);
                        let mut data_lines: Vec<String> = Vec::new();
                        let mut data_bytes: usize = 0;

                        let stream_err: Option<String> = loop {
                            let next_chunk = tokio::select! {
                                _ = &mut cancel_rx => return,
                                chunk = tokio::time::timeout(Duration::from_secs(65), stream.next()) => chunk,
                            };

                            match next_chunk {
                                Ok(Some(Ok(bytes))) => {
                                    if raw_buf.len() + bytes.len() > MAX_SSE_BUFFER_BYTES {
                                        break Some("SSE line buffer limit exceeded".to_string());
                                    }
                                    raw_buf.extend_from_slice(&bytes);

                                    while let Some(pos) = raw_buf.iter().position(|&b| b == b'\n') {
                                        let mut line_bytes = raw_buf.drain(..=pos).collect::<Vec<u8>>();
                                        if line_bytes.last() == Some(&b'\n') {
                                            line_bytes.pop();
                                        }
                                        if line_bytes.last() == Some(&b'\r') {
                                            line_bytes.pop();
                                        }
                                        let line = String::from_utf8_lossy(&line_bytes);

                                        if line.is_empty() {
                                            if !data_lines.is_empty() {
                                                let joined = data_lines.join("\n");
                                                data_lines.clear();
                                                data_bytes = 0;
                                                handle_sse_payload(
                                                    &app,
                                                    &state,
                                                    gen,
                                                    &profile,
                                                    &joined,
                                                    &mut last_seq,
                                                )
                                                .await;
                                            }
                                            continue;
                                        }

                                        if let Some(comment) = line.strip_prefix(':') {
                                            // Detect Nighty bridge restart via ": connected seq=N"
                                            if let Some(rest) =
                                                comment.trim().strip_prefix("connected seq=")
                                            {
                                                if let Ok(server_seq) = rest.trim().parse::<u64>() {
                                                    if server_seq < last_seq {
                                                        last_seq = server_seq;
                                                    }
                                                }
                                            }
                                            continue;
                                        }

                                        if let Some(rest) = line.strip_prefix("data:") {
                                            let payload_line = rest.trim_start();
                                            data_bytes += payload_line.len();
                                            if data_bytes > MAX_SSE_EVENT_BYTES {
                                                data_lines.clear();
                                                data_bytes = 0;
                                                continue;
                                            }
                                            data_lines.push(payload_line.to_string());
                                        } else if let Some(rest) = line.strip_prefix("id:") {
                                            if let Ok(n) = rest.trim().parse::<u64>() {
                                                last_seq = n;
                                            }
                                        }
                                    }
                                }
                                Ok(Some(Err(e))) => {
                                    break Some(format_reqwest_error(e));
                                }
                                Ok(None) => {
                                    break Some("Stream closed by bridge".to_string());
                                }
                                Err(_) => {
                                    break Some("Keepalive timeout".to_string());
                                }
                            }
                        };

                        let _ = update_status_if_current(
                            &app,
                            &state,
                            gen,
                            &profile.id,
                            "offline",
                            last_seq,
                            stream_err,
                            true,
                        )
                        .await;
                    }
                }
                Err(e) => {
                    let _ = update_status_if_current(
                        &app,
                        &state,
                        gen,
                        &profile.id,
                        "offline",
                        last_seq,
                        Some(format_reqwest_error(e)),
                        false,
                    )
                    .await;
                }
            }

            tokio::select! {
                _ = &mut cancel_rx => return,
                _ = tokio::time::sleep(backoff) => {}
            }
            backoff = (backoff * 2).min(Duration::from_secs(30));
        }
    });
}

async fn handle_sse_payload(
    app: &AppHandle,
    state: &Arc<AppState>,
    gen: u64,
    profile: &NightyBridgeProfile,
    raw: &str,
    last_seq: &mut u64,
) {
    if state.sync_gen.load(Ordering::SeqCst) != gen {
        return;
    }

    let Ok(ev) = serde_json::from_str::<RawBridgeEvent>(raw) else {
        return;
    };

    if let Some(seq) = ev.seq {
        *last_seq = seq;
        if let Some(st) = state.bridge_statuses.write().await.get_mut(&profile.id) {
            st.last_seq = seq;
        }
        emit_bridge_statuses(app, state).await;
    }

    match ev.kind.as_deref().unwrap_or("toast") {
        "config" => {
            if let Some(mut vps) = ev.settings {
                if let Some(follow) = ev.follow {
                    vps.follow_nighty_settings = follow;
                }
                let apply_side = if vps.follow_nighty_settings {
                    vps.side.clone()
                } else {
                    None
                };
                if let Some(st) = state.bridge_statuses.write().await.get_mut(&profile.id) {
                    st.vps_settings = Some(vps);
                }
                let settings = state.settings.read().await.clone();
                position_overlay_window(app, &settings, apply_side.as_deref(), None);
                emit_bridge_statuses(app, state).await;
            }
        }
        _ => {
            let settings = state.settings.read().await.clone();
            let vps_image = if settings.behavior.follow_vps {
                state
                    .bridge_statuses
                    .read()
                    .await
                    .get(&profile.id)
                    .and_then(|s| s.vps_settings.as_ref())
                    .filter(|v| v.follow_nighty_settings)
                    .and_then(|v| v.image_url.clone())
            } else {
                None
            };

            let ts = ev
                .ts
                .and_then(|secs| DateTime::from_timestamp(secs as i64, 0))
                .unwrap_or_else(Utc::now)
                .to_rfc3339();

            let item = NightyToastItem {
                id: Uuid::new_v4().to_string(),
                seq: ev.seq,
                bridge_id: profile.id.clone(),
                bridge_name: profile.name.clone(),
                title: ev.title.unwrap_or_else(|| "Nighty".to_string()),
                text: ev.text.unwrap_or_default(),
                url: ev.url,
                kind: ev
                    .event_type
                    .unwrap_or_else(|| "INFO".to_string())
                    .to_uppercase(),
                source: ev.source.unwrap_or_else(|| "showToast".to_string()),
                author: ev.author,
                context: ev.context,
                attachments: ev.attachments,
                image_url: vps_image,
                timestamp: ts,
                read: false,
            };

            dispatch_nighty_toast(app, state, item, Some(&profile.id)).await;
        }
    }
}

pub async fn check_bridge_health(profile: &NightyBridgeProfile) -> BridgeHealthResult {
    let client = match build_http_client(Some(Duration::from_secs(6))) {
        Ok(c) => c,
        Err(e) => {
            return BridgeHealthResult {
                ok: false,
                status_code: None,
                service: None,
                clients: None,
                seq: None,
                error: Some(e),
            }
        }
    };

    let url = match build_bridge_url(profile, "/health") {
        Ok(u) => u,
        Err(e) => {
            return BridgeHealthResult {
                ok: false,
                status_code: None,
                service: None,
                clients: None,
                seq: None,
                error: Some(e),
            }
        }
    };

    match client.get(url).send().await {
        Ok(resp) => {
            let code = resp.status().as_u16();
            if resp.status().is_success() {
                if let Ok(json) = resp.json::<serde_json::Value>().await {
                    return BridgeHealthResult {
                        ok: true,
                        status_code: Some(code),
                        service: json.get("service").and_then(|v| v.as_str()).map(String::from),
                        clients: json.get("clients").and_then(|v| v.as_u64()),
                        seq: json.get("seq").and_then(|v| v.as_u64()),
                        error: None,
                    };
                }
            }
            BridgeHealthResult {
                ok: false,
                status_code: Some(code),
                service: None,
                clients: None,
                seq: None,
                error: Some(format!("HTTP {}", code)),
            }
        }
        Err(e) => BridgeHealthResult {
            ok: false,
            status_code: None,
            service: None,
            clients: None,
            seq: None,
            error: Some(format_reqwest_error(e)),
        },
    }
}

pub async fn post_bridge_test(
    profile: &NightyBridgeProfile,
    title: &str,
    text: &str,
    kind: &str,
) -> Result<(), String> {
    let client = build_http_client(Some(Duration::from_secs(6)))?;
    let url = build_bridge_url(profile, "/notify")?;
    let resp = client
        .post(url)
        .header("Authorization", format!("Bearer {}", profile.token))
        .json(&serde_json::json!({
            "title": title,
            "text": text,
            "type": kind,
            "source": "http",
        }))
        .send()
        .await
        .map_err(|e| format_reqwest_error(e))?;

    if resp.status().is_success() {
        Ok(())
    } else {
        Err(format!("Bridge returned HTTP {}", resp.status().as_u16()))
    }
}
