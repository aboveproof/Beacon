export type ToastKind = "INFO" | "SUCCESS" | "WARNING" | "ERROR";

export type ToastPosition = "top-right" | "top-left" | "bottom-right" | "bottom-left";

export interface NightyBridgeProfile {
  id: string;
  name: string;
  scheme: "http" | "https";
  host: string;
  port?: number | null;
  token: string;
  enabled: boolean;
}

export interface VpsNightySettings {
  enabled: boolean;
  title?: string | null;
  side?: string | null;
  duration_ms?: number | null;
  image_url?: string | null;
  events: Record<string, boolean>;
  follow_nighty_settings: boolean;
}

export interface BridgeStatus {
  id: string;
  state: "online" | "connecting" | "auth_error" | "offline";
  last_seq: number;
  last_error?: string | null;
  vps_settings?: VpsNightySettings | null;
}

export interface ToastAuthor {
  name?: string | null;
  id?: string | null;
  avatar?: string | null;
}

export interface ToastContext {
  guild?: string | null;
  guild_id?: string | null;
  channel?: string | null;
  channel_id?: string | null;
  message_id?: string | null;
}

export interface NightyToastItem {
  id: string;
  seq?: number | null;
  bridge_id: string;
  bridge_name: string;
  title: string;
  text: string;
  url?: string | null;
  kind: ToastKind;
  source: string;
  author?: ToastAuthor | null;
  context?: ToastContext | null;
  attachments: string[];
  image_url?: string | null;
  timestamp: string;
  read: boolean;
}

export interface AppearanceSettings {
  position: ToastPosition;
  monitor: string;
  margin_x: number;
  margin_y: number;
  width: number;
  opacity: number;
  border_radius: number;
  duration_secs: number;
  max_visible: number;
  progress_bar: boolean;
  animate: boolean;
  show_avatar: boolean;
  avatar_circular: boolean;
  show_logo: boolean;
  show_footer: boolean;
}

export interface BehaviorSettings {
  open_in_app: boolean;
  dnd: boolean;
  suppress_in_fullscreen: boolean;
  follow_vps: boolean;
  sound_enabled: boolean;
  sound_volume: number;
  pause_on_hover: boolean;
  autostart: boolean;
  max_history: number;
}

export interface FilterSettings {
  block: string[];
  only_allow: string[];
  regex: boolean;
  enabled_types: Record<string, boolean>;
  enabled_sources: Record<string, boolean>;
}

export interface AppSettings {
  appearance: AppearanceSettings;
  behavior: BehaviorSettings;
  filters: FilterSettings;
}

export interface MonitorInfo {
  id: string;
  name: string;
  primary: boolean;
  width: number;
  height: number;
  x: number;
  y: number;
  scale_factor: number;
}

export interface BootstrapPayload {
  settings: AppSettings;
  bridges: NightyBridgeProfile[];
  bridge_statuses: BridgeStatus[];
  history: NightyToastItem[];
  monitors: MonitorInfo[];
}

export interface BridgeHealthResult {
  ok: boolean;
  status_code?: number | null;
  service?: string | null;
  clients?: number | null;
  seq?: number | null;
  error?: string | null;
}
