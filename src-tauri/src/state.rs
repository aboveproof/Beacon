use crate::models::{
    AppSettings, BridgeStatus, FilterSettings, NightyBridgeProfile, NightyToastItem,
    PersistedConfig, VpsNightySettings,
};
use regex::RegexBuilder;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::AtomicU64,
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::sync::{oneshot, Mutex, RwLock};

pub struct AppState {
    pub config_dir: PathBuf,
    pub settings: RwLock<AppSettings>,
    pub bridges: RwLock<Vec<NightyBridgeProfile>>,
    pub bridge_statuses: RwLock<HashMap<String, BridgeStatus>>,
    pub history: RwLock<Vec<NightyToastItem>>,
    pub seen: RwLock<HashMap<String, Instant>>,
    pub bridge_cancels: RwLock<HashMap<String, oneshot::Sender<()>>>,
    pub sync_lock: Mutex<()>,
    pub sync_gen: AtomicU64,
    pub overlay_gen: AtomicU64,
    pub io_lock: Mutex<()>,
}

fn atomic_write_file(path: &Path, contents: &str, restrict_perms: bool) {
    let tmp = path.with_extension("tmp");
    if fs::write(&tmp, contents).is_ok() {
        #[cfg(unix)]
        if restrict_perms {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
        }
        #[cfg(not(unix))]
        let _ = restrict_perms;
        let _ = fs::rename(&tmp, path);
    }
}

impl AppState {
    pub fn load() -> Arc<Self> {
        let config_dir = dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("beacon-nighty");
        let _ = fs::create_dir_all(&config_dir);

        let config_path = config_dir.join("config.json");
        let persisted = if config_path.exists() {
            fs::read_to_string(&config_path)
                .ok()
                .and_then(|s| serde_json::from_str::<PersistedConfig>(&s).ok())
                .unwrap_or_default()
        } else {
            let def = PersistedConfig::default();
            if let Ok(json) = serde_json::to_string_pretty(&def) {
                atomic_write_file(&config_path, &json, true);
            }
            def
        };

        let history_path = config_dir.join("history.json");
        let history = if history_path.exists() {
            fs::read_to_string(&history_path)
                .ok()
                .and_then(|s| serde_json::from_str::<Vec<NightyToastItem>>(&s).ok())
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        Arc::new(Self {
            config_dir,
            settings: RwLock::new(persisted.settings),
            bridges: RwLock::new(persisted.bridges),
            bridge_statuses: RwLock::new(HashMap::new()),
            history: RwLock::new(history),
            seen: RwLock::new(HashMap::new()),
            bridge_cancels: RwLock::new(HashMap::new()),
            sync_lock: Mutex::new(()),
            sync_gen: AtomicU64::new(0),
            overlay_gen: AtomicU64::new(0),
            io_lock: Mutex::new(()),
        })
    }

    pub async fn save_config(&self) {
        let _guard = self.io_lock.lock().await;
        let cfg = PersistedConfig {
            settings: self.settings.read().await.clone(),
            bridges: self.bridges.read().await.clone(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&cfg) {
            let path = self.config_dir.join("config.json");
            let _ = tokio::task::spawn_blocking(move || atomic_write_file(&path, &json, true)).await;
        }
    }

    pub async fn save_history(&self) {
        let _guard = self.io_lock.lock().await;
        let hist = self.history.read().await.clone();
        if let Ok(json) = serde_json::to_string_pretty(&hist) {
            let path = self.config_dir.join("history.json");
            let _ = tokio::task::spawn_blocking(move || atomic_write_file(&path, &json, false)).await;
        }
    }

    pub async fn push_history(&self, item: NightyToastItem) {
        let max_history = self.settings.read().await.behavior.max_history.clamp(50, 2000);
        {
            let mut hist = self.history.write().await;
            hist.insert(0, item);
            if hist.len() > max_history {
                hist.truncate(max_history);
            }
        }
        self.save_history().await;
    }

    pub async fn is_duplicate(&self, title: &str, text: &str) -> bool {
        let key = format!("{}|{}", title, text);
        let now = Instant::now();
        let mut seen = self.seen.write().await;
        if let Some(prev) = seen.get(&key) {
            if now.duration_since(*prev) < Duration::from_secs(15) {
                return true;
            }
        }
        seen.insert(key, now);
        if seen.len() > 400 {
            seen.retain(|_, ts| now.duration_since(*ts) < Duration::from_secs(120));
        }
        false
    }

    pub async fn active_vps_settings(&self) -> Option<VpsNightySettings> {
        let statuses = self.bridge_statuses.read().await;
        statuses
            .values()
            .find(|s| s.state == "online" && s.vps_settings.is_some())
            .and_then(|s| s.vps_settings.clone())
    }
}

fn pattern_matches(pattern: &str, target: &str, use_regex: bool) -> bool {
    let trimmed = pattern.trim();
    if trimmed.is_empty() {
        return false;
    }
    if use_regex {
        RegexBuilder::new(trimmed)
            .case_insensitive(true)
            .size_limit(1 << 16)
            .build()
            .map(|re| re.is_match(target))
            .unwrap_or(false)
    } else {
        target.to_lowercase().contains(&trimmed.to_lowercase())
    }
}

pub fn passes_filters(filters: &FilterSettings, item: &NightyToastItem) -> bool {
    if let Some(&allowed) = filters.enabled_types.get(&item.kind.to_uppercase()) {
        if !allowed {
            return false;
        }
    }
    if let Some(&allowed) = filters.enabled_sources.get(&item.source) {
        if !allowed {
            return false;
        }
    }

    let target = format!("{} | {}", item.title, item.text);
    let active_allow: Vec<&String> = filters
        .only_allow
        .iter()
        .filter(|p| !p.trim().is_empty())
        .collect();
    if !active_allow.is_empty()
        && !active_allow
            .iter()
            .any(|p| pattern_matches(p, &target, filters.regex))
    {
        return false;
    }

    if filters
        .block
        .iter()
        .any(|p| pattern_matches(p, &target, filters.regex))
    {
        return false;
    }

    true
}
