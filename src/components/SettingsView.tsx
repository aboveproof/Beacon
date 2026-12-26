import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, Send } from "lucide-react";
import type {
  AppearanceSettings,
  AppSettings,
  BehaviorSettings,
  MonitorInfo,
  ToastKind,
  ToastPosition,
} from "../types";
import {
  NIGHTY_ACCENTS,
  NIGHTY_GRADIENTS,
  NightyStatusIcon,
} from "./ToastOverlay";

interface SettingsViewProps {
  settings: AppSettings;
  monitors: MonitorInfo[];
  onSettingsUpdated: (s: AppSettings) => void;
  onMonitorsUpdated: (m: MonitorInfo[]) => void;
}

const POSITIONS: Array<{ id: ToastPosition; label: string }> = [
  { id: "top-left", label: "Top Left" },
  { id: "top-right", label: "Top Right" },
  { id: "bottom-left", label: "Bottom Left" },
  { id: "bottom-right", label: "Bottom Right" },
];

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="py-3 flex items-center justify-between gap-4">
      <div>
        <div className="text-xs font-medium text-zinc-100">{label}</div>
        <div className="text-[11.5px] text-zinc-500 mt-0.5">{description}</div>
      </div>
      <button
        onClick={() => onChange(!checked)}
        className={`w-9 h-5 rounded-full transition-colors p-0.5 shrink-0 ${
          checked ? "bg-[#40A0C6]" : "bg-zinc-700"
        }`}
      >
        <div
          className={`w-4 h-4 rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

export function SettingsView({
  settings,
  monitors,
  onSettingsUpdated,
  onMonitorsUpdated,
}: SettingsViewProps) {
  const [previewKind, setPreviewKind] = useState<ToastKind>("INFO");
  const { appearance, behavior } = settings;

  const patchAppearance = async (patch: Partial<AppearanceSettings>) => {
    const updated = await invoke<AppSettings>("update_settings", {
      newSettings: { ...settings, appearance: { ...appearance, ...patch } },
    });
    onSettingsUpdated(updated);
  };

  const patchBehavior = async (patch: Partial<BehaviorSettings>) => {
    const updated = await invoke<AppSettings>("update_settings", {
      newSettings: { ...settings, behavior: { ...behavior, ...patch } },
    });
    onSettingsUpdated(updated);
  };

  const refreshMonitors = async () => {
    const list = await invoke<MonitorInfo[]>("list_monitors");
    onMonitorsUpdated(list);
  };

  const firePreview = async () => {
    await invoke("send_local_test_toast", {
      title: "You got pinged",
      text: "Previewing current Nighty toast layout, margins, and timing.",
      kind: previewKind,
      url: "https://discord.com/channels/@me",
    });
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="px-6 py-4 border-b border-white/[0.07] flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Settings
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Layout, monitor placement, Discord launch behavior, sound, and startup.
          </p>
        </div>

        <button
          onClick={() => void firePreview()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#40A0C6] text-[#05070c] hover:bg-[#58b4d8]"
        >
          <Send className="w-3.5 h-3.5" />
          Preview Live Toast
        </button>
      </div>

      <div className="p-6 space-y-6 max-w-3xl">
        {/* Live inline Nighty Toast preview */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-300">
              Live Toast Preview
            </span>
            <div className="flex items-center gap-1">
              {(["INFO", "SUCCESS", "WARNING", "ERROR"] as const).map((k) => (
                <button
                  key={k}
                  onClick={() => setPreviewKind(k)}
                  className={`px-2 py-0.5 rounded text-[10.5px] font-mono border ${
                    previewKind === k
                      ? "bg-white/10 text-white border-white/20"
                      : "text-zinc-500 border-transparent hover:text-zinc-300"
                  }`}
                >
                  {k}
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-center py-2 overflow-x-auto">
            <div
              style={{
                width: `${Math.min(appearance.width, 540)}px`,
                background: NIGHTY_GRADIENTS[previewKind],
                borderRadius: `${appearance.border_radius}px`,
                opacity: appearance.opacity,
              }}
              className="overflow-hidden border border-white/[0.08] shadow-xl"
            >
              <div className="flex items-center gap-4 px-5 py-4">
                {appearance.show_logo && (
                  <img
                    src="/nighty_logo.png"
                    alt="Nighty"
                    className="w-9 h-9 object-contain shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <NightyStatusIcon kind={previewKind} />
                      <span className="text-[15px] font-semibold text-white">
                        You got pinged
                      </span>
                    </div>
                    <span className="text-[#1664B8] text-sm font-bold">×</span>
                  </div>
                  <p className="mt-1.5 text-[13.5px] text-[#E5E5E5]">
                    @aboveproof check #deployments on prod-vps
                  </p>
                  {appearance.show_footer && (
                    <div className="mt-1.5 text-[11.5px] text-[#72767D]">
                      Nighty  ·  #deployments
                    </div>
                  )}
                </div>
              </div>
              {appearance.progress_bar && (
                <div className="h-[2px] w-full bg-white/[0.06]">
                  <div
                    className="h-full w-2/3"
                    style={{ backgroundColor: NIGHTY_ACCENTS[previewKind] }}
                  />
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Placement & Monitor */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Placement & Display</h2>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {POSITIONS.map((p) => (
              <button
                key={p.id}
                onClick={() => void patchAppearance({ position: p.id })}
                className={`py-2.5 px-3 rounded-lg text-xs font-medium border transition-colors ${
                  appearance.position === p.id
                    ? "bg-[#40A0C6]/15 text-[#8fd4ee] border-[#40A0C6]/45"
                    : "bg-[#070a12] text-zinc-400 border-white/[0.08] hover:text-zinc-200"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-medium text-zinc-400">
                  Target Monitor
                </label>
                <button
                  onClick={() => void refreshMonitors()}
                  className="text-zinc-500 hover:text-zinc-200"
                  title="Refresh displays"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
              <select
                value={appearance.monitor}
                onChange={(e) => void patchAppearance({ monitor: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-200"
              >
                <option value="primary">Primary display</option>
                {monitors.map((m) => (
                  <option key={m.id} value={m.id}>
                    Display {m.id} ({m.width}x{m.height}){m.primary ? " · Primary" : ""}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Horizontal Margin ({appearance.margin_x}px)
              </label>
              <input
                type="range"
                min={0}
                max={120}
                step={2}
                value={appearance.margin_x}
                onChange={(e) =>
                  void patchAppearance({ margin_x: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Vertical Margin ({appearance.margin_y}px)
              </label>
              <input
                type="range"
                min={0}
                max={120}
                step={2}
                value={appearance.margin_y}
                onChange={(e) =>
                  void patchAppearance({ margin_y: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>
          </div>
        </section>

        {/* Dimensions & Styling */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-4">
          <h2 className="text-sm font-semibold text-white">Appearance & Timing</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Toast Width</span>
                <span className="font-mono text-zinc-200">{appearance.width}px</span>
              </div>
              <input
                type="range"
                min={360}
                max={620}
                step={10}
                value={appearance.width}
                onChange={(e) =>
                  void patchAppearance({ width: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Opacity</span>
                <span className="font-mono text-zinc-200">
                  {Math.round(appearance.opacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.6}
                max={1}
                step={0.02}
                value={appearance.opacity}
                onChange={(e) =>
                  void patchAppearance({ opacity: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Corner Radius</span>
                <span className="font-mono text-zinc-200">
                  {appearance.border_radius}px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={24}
                step={1}
                value={appearance.border_radius}
                onChange={(e) =>
                  void patchAppearance({ border_radius: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Duration</span>
                <span className="font-mono text-zinc-200">
                  {appearance.duration_secs}s
                </span>
              </div>
              <input
                type="range"
                min={2}
                max={30}
                step={1}
                value={appearance.duration_secs}
                onChange={(e) =>
                  void patchAppearance({ duration_secs: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs mb-1">
                <span className="text-zinc-400">Max Visible Stack</span>
                <span className="font-mono text-zinc-200">{appearance.max_visible}</span>
              </div>
              <input
                type="range"
                min={1}
                max={8}
                step={1}
                value={appearance.max_visible}
                onChange={(e) =>
                  void patchAppearance({ max_visible: Number(e.target.value) })
                }
                className="w-full accent-[#40A0C6]"
              />
            </div>
          </div>

          <div className="divide-y divide-white/[0.06] pt-2 border-t border-white/[0.06]">
            <ToggleRow
              label="Show Nighty Logo"
              description="Render the Nighty logo or VPS image_url on the left side of each toast."
              checked={appearance.show_logo}
              onChange={(v) => void patchAppearance({ show_logo: v })}
            />
            <ToggleRow
              label="Show Discord Avatars"
              description="Display the sender's Discord avatar when the bridge includes author metadata."
              checked={appearance.show_avatar}
              onChange={(v) => void patchAppearance({ show_avatar: v })}
            />
            <ToggleRow
              label="Circular Avatars"
              description="Crop Discord avatars into circles."
              checked={appearance.avatar_circular}
              onChange={(v) => void patchAppearance({ avatar_circular: v })}
            />
            <ToggleRow
              label="Show Guild & Channel Footer"
              description="Display server name, channel name, and attachment count below the message."
              checked={appearance.show_footer}
              onChange={(v) => void patchAppearance({ show_footer: v })}
            />
            <ToggleRow
              label="Countdown Progress Bar"
              description="Show a thin progress line along the bottom edge of each toast."
              checked={appearance.progress_bar}
              onChange={(v) => void patchAppearance({ progress_bar: v })}
            />
            <ToggleRow
              label="Entrance Animation"
              description="Animate toasts as they appear on screen."
              checked={appearance.animate}
              onChange={(v) => void patchAppearance({ animate: v })}
            />
          </div>
        </section>

        {/* Behavior */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5">
          <h2 className="text-sm font-semibold text-white mb-2">Behavior</h2>
          <div className="divide-y divide-white/[0.06]">
            <ToggleRow
              label="Open Links in Discord Desktop"
              description="Rewrite discord.com URLs to discord:// so clicking a toast jumps straight into the app."
              checked={behavior.open_in_app}
              onChange={(v) => void patchBehavior({ open_in_app: v })}
            />
            <ToggleRow
              label="Follow Nighty VPS Settings"
              description="Mirror /settings toastsettings (side, duration, image_url) and toastnotifications from your VPS."
              checked={behavior.follow_vps}
              onChange={(v) => void patchBehavior({ follow_vps: v })}
            />
            <ToggleRow
              label="Suppress in Fullscreen"
              description="Skip overlay popups while a fullscreen game or video holds focus on Windows."
              checked={behavior.suppress_in_fullscreen}
              onChange={(v) => void patchBehavior({ suppress_in_fullscreen: v })}
            />
            <ToggleRow
              label="Pause Timer on Hover"
              description="Hold a toast open while your cursor rests over it."
              checked={behavior.pause_on_hover}
              onChange={(v) => void patchBehavior({ pause_on_hover: v })}
            />
            <ToggleRow
              label="Do Not Disturb"
              description="Mute overlay popups while recording incoming notifications in history."
              checked={behavior.dnd}
              onChange={(v) => void patchBehavior({ dnd: v })}
            />
            <ToggleRow
              label="Notification Sound"
              description="Play a synthesized tone pitched by toast type."
              checked={behavior.sound_enabled}
              onChange={(v) => void patchBehavior({ sound_enabled: v })}
            />
            {behavior.sound_enabled && (
              <div className="py-3">
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-zinc-400">Sound Volume</span>
                  <span className="font-mono text-zinc-200">
                    {Math.round(behavior.sound_volume * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={behavior.sound_volume}
                  onChange={(e) =>
                    void patchBehavior({ sound_volume: Number(e.target.value) })
                  }
                  className="w-full accent-[#40A0C6]"
                />
              </div>
            )}
            <ToggleRow
              label="Start on Login"
              description="Launch Beacon minimized to the system tray on Windows or Linux desktop login."
              checked={behavior.autostart}
              onChange={(v) => void patchBehavior({ autostart: v })}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
