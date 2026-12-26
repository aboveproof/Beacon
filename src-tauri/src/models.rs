use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NightyBridgeProfile {
    pub id: String,
    pub name: String,
    /// "http" | "https"
    pub scheme: String,
    pub host: String,
    #[serde(default)]
    pub port: Option<u16>,
    pub token: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VpsNightySettings {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub title: Option<String>,
    /// "left" | "right"
    #[serde(default)]
    pub side: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub image_url: Option<String>,
    #[serde(default)]
    pub events: HashMap<String, bool>,
    #[serde(default = "default_true")]
    pub follow_nighty_settings: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeStatus {
    pub id: String,
    /// "online" | "connecting" | "auth_error" | "offline"
    pub state: String,
    pub last_seq: u64,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub vps_settings: Option<VpsNightySettings>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ToastAuthor {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub avatar: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ToastContext {
    #[serde(default)]
    pub guild: Option<String>,
    #[serde(default)]
    pub guild_id: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub channel_id: Option<String>,
    #[serde(default)]
    pub message_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NightyToastItem {
    pub id: String,
    #[serde(default)]
    pub seq: Option<u64>,
    pub bridge_id: String,
    pub bridge_name: String,
    pub title: String,
    pub text: String,
    #[serde(default)]
    pub url: Option<String>,
    /// "INFO" | "SUCCESS" | "WARNING" | "ERROR"
    pub kind: String,
    /// "showToast" | "notificationCenter" | "watchedChannel" | "remoteToast" | "http" | "local"
    pub source: String,
    #[serde(default)]
    pub author: Option<ToastAuthor>,
    #[serde(default)]
    pub context: Option<ToastContext>,
    #[serde(default)]
    pub attachments: Vec<String>,
    #[serde(default)]
    pub image_url: Option<String>,
    pub timestamp: String,
    #[serde(default)]
    pub read: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppearanceSettings {
    /// "top-right" | "top-left" | "bottom-right" | "bottom-left"
    pub position: String,
    /// "primary" or monitor index as string ("1", "2", ...)
    pub monitor: String,
    pub margin_x: i32,
    pub margin_y: i32,
    pub width: u32,
    pub opacity: f32,
    pub border_radius: u32,
    pub duration_secs: u32,
    pub max_visible: usize,
    pub progress_bar: bool,
    pub animate: bool,
    pub show_avatar: bool,
    pub avatar_circular: bool,
    pub show_logo: bool,
    pub show_footer: bool,
}

impl Default for AppearanceSettings {
    fn default() -> Self {
        Self {
            position: "top-right".to_string(),
            monitor: "primary".to_string(),
            margin_x: 24,
            margin_y: 24,
            width: 510,
            opacity: 0.92,
            border_radius: 18,
            duration_secs: 8,
            max_visible: 4,
            progress_bar: false,
            animate: true,
            show_avatar: false,
            avatar_circular: true,
            show_logo: true,
            show_footer: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BehaviorSettings {
    pub open_in_app: bool,
    pub dnd: bool,
    pub suppress_in_fullscreen: bool,
    pub follow_vps: bool,
    pub sound_enabled: bool,
    pub sound_volume: f32,
    pub pause_on_hover: bool,
    pub autostart: bool,
    pub max_history: usize,
}

impl Default for BehaviorSettings {
    fn default() -> Self {
        Self {
            open_in_app: true,
            dnd: false,
            suppress_in_fullscreen: true,
            follow_vps: true,
            sound_enabled: false,
            sound_volume: 0.5,
            pause_on_hover: true,
            autostart: false,
            max_history: 300,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FilterSettings {
    pub block: Vec<String>,
    pub only_allow: Vec<String>,
    pub regex: bool,
    pub enabled_types: HashMap<String, bool>,
    pub enabled_sources: HashMap<String, bool>,
}

impl Default for FilterSettings {
    fn default() -> Self {
        let mut enabled_types = HashMap::new();
        for k in ["INFO", "SUCCESS", "WARNING", "ERROR"] {
            enabled_types.insert(k.to_string(), true);
        }
        let mut enabled_sources = HashMap::new();
        for s in [
            "showToast",
            "notificationCenter",
            "watchedChannel",
            "remoteToast",
            "http",
            "local",
        ] {
            enabled_sources.insert(s.to_string(), true);
        }
        Self {
            block: Vec::new(),
            only_allow: Vec::new(),
            regex: false,
            enabled_types,
            enabled_sources,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppSettings {
    #[serde(default)]
    pub appearance: AppearanceSettings,
    #[serde(default)]
    pub behavior: BehaviorSettings,
    #[serde(default)]
    pub filters: FilterSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PersistedConfig {
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub bridges: Vec<NightyBridgeProfile>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub id: String,
    pub name: String,
    pub primary: bool,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct BootstrapPayload {
    pub settings: AppSettings,
    pub bridges: Vec<NightyBridgeProfile>,
    pub bridge_statuses: Vec<BridgeStatus>,
    pub history: Vec<NightyToastItem>,
    pub monitors: Vec<MonitorInfo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BridgeHealthResult {
    pub ok: bool,
    pub status_code: Option<u16>,
    pub service: Option<String>,
    pub clients: Option<u64>,
    pub seq: Option<u64>,
    pub error: Option<String>,
}

fn default_true() -> bool {
    true
}
