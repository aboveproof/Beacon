import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  Copy,
  ExternalLink,
  Info,
  Radio,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";
import type {
  AppSettings,
  BridgeStatus,
  NightyBridgeProfile,
  NightyToastItem,
  ToastKind,
} from "../types";
import { formatNightyFooter } from "./ToastOverlay";

interface FeedViewProps {
  history: NightyToastItem[];
  bridges: NightyBridgeProfile[];
  statuses: BridgeStatus[];
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
  onNavigateBridges: () => void;
  onSendTest: () => void;
}

function relativeTime(iso: string): string {
  try {
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 10) return "just now";
    if (diffSec < 60) return `${diffSec} seconds ago`;
    const mins = Math.floor(diffSec / 60);
    if (mins === 1) return "1 minute ago";
    if (mins < 60) return `${mins} minutes ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs === 1) return "1 hour ago";
    if (hrs < 24) return `${hrs} hours ago`;
    const days = Math.floor(hrs / 24);
    return days === 1 ? "1 day ago" : `${days} days ago`;
  } catch {
    return "";
  }
}

function RingGauge({
  value,
  max,
  label,
}: {
  value: number;
  max: number;
  label: string;
}) {
  const pct = max > 0 ? Math.min(1, value / max) : 0;
  const r = 30;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct);

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-[78px] h-[78px] flex items-center justify-center">
        <svg width="78" height="78" className="-rotate-90">
          <circle
            cx="39"
            cy="39"
            r={r}
            fill="none"
            stroke="rgba(148, 184, 240, 0.14)"
            strokeWidth="5"
          />
          <circle
            cx="39"
            cy="39"
            r={r}
            fill="none"
            stroke="#40A0C6"
            strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={circ}
            strokeDashoffset={offset}
            className="transition-all duration-300"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[16px] font-bold text-white leading-none">
            {value}
          </span>
          <span className="text-[10px] font-mono text-slate-400 mt-0.5">
            /{max}
          </span>
        </div>
      </div>
      <span className="mt-1.5 px-2 py-0.5 rounded bg-slate-800/80 text-[9.5px] font-semibold tracking-wider text-slate-300 uppercase">
        {label}
      </span>
    </div>
  );
}

function NotificationBadge({ kind }: { kind: ToastKind }) {
  if (kind === "SUCCESS") {
    return (
      <div className="w-8 h-8 rounded-lg bg-[#22c55e] shadow-[0_0_16px_rgba(34,197,94,0.5)] flex items-center justify-center shrink-0">
        <Check className="w-4 h-4 text-white stroke-[2.8]" />
      </div>
    );
  }
  if (kind === "ERROR") {
    return (
      <div className="w-8 h-8 rounded-lg bg-[#ef4444] shadow-[0_0_16px_rgba(239,68,68,0.5)] flex items-center justify-center shrink-0">
        <XCircle className="w-4 h-4 text-white stroke-[2.5]" />
      </div>
    );
  }
  if (kind === "WARNING") {
    return (
      <div className="w-8 h-8 rounded-lg bg-[#f59e0b] shadow-[0_0_16px_rgba(245,158,11,0.5)] flex items-center justify-center shrink-0">
        <AlertTriangle className="w-4 h-4 text-white stroke-[2.5]" />
      </div>
    );
  }
  return (
    <div className="w-8 h-8 rounded-lg bg-[#2196f3] shadow-[0_0_16px_rgba(33,150,243,0.55)] flex items-center justify-center shrink-0">
      <Info className="w-4 h-4 text-white stroke-[2.5]" />
    </div>
  );
}

function QuickToggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!checked)}
      className="w-full px-3.5 py-2 rounded-lg nighty-subcard hover:border-blue-400/25 flex items-center justify-between gap-3 transition-colors"
    >
      <span className="text-xs text-slate-300 font-medium">{label}</span>
      <span
        className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
          checked ? "bg-[#2196f3]" : "bg-slate-600/70"
        }`}
      >
        <span
          className={`w-4 h-4 rounded-full bg-white transition-transform ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </span>
    </button>
  );
}

export function FeedView({
  history,
  bridges,
  statuses,
  settings,
  onSettingsUpdated,
  onNavigateBridges,
  onSendTest,
}: FeedViewProps) {
  const [kindFilter, setKindFilter] = useState<"ALL" | ToastKind>("ALL");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const onlineCount = statuses.filter((s) => s.state === "online").length;
  const totalEvents = statuses.reduce((acc, s) => acc + s.last_seq, 0);
  const unreadCount = history.filter((h) => !h.read).length;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((item) => {
      if (kindFilter !== "ALL" && item.kind !== kindFilter) return false;
      if (!q) return true;
      const footer = formatNightyFooter(item).toLowerCase();
      return (
        item.title.toLowerCase().includes(q) ||
        item.text.toLowerCase().includes(q) ||
        item.bridge_name.toLowerCase().includes(q) ||
        footer.includes(q)
      );
    });
  }, [history, kindFilter, query]);

  const patchBehavior = async (patch: Partial<AppSettings["behavior"]>) => {
    const updated = await invoke<AppSettings>("update_settings", {
      newSettings: {
        ...settings,
        behavior: { ...settings.behavior, ...patch },
      },
    });
    onSettingsUpdated(updated);
  };

  const copyValue = async (id: string, value: string) => {
    await invoke("copy_text", { text: value });
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  return (
    <div className="h-full w-full p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 overflow-hidden">
      {/* Left Column: Nighty Dashboard Cards */}
      <div className="lg:col-span-5 flex flex-col gap-5 overflow-y-auto pr-1">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-white">
            Beacon <span className="text-[#40A0C6]">Dashboard</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Nighty Remote Toast desktop companion
          </p>
        </div>

        {/* Hero Status Card (matches Nighty profile + ring gauges card) */}
        <section className="nighty-card rounded-2xl p-5 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-14 h-14 rounded-2xl bg-[#0b1322] border border-[#40A0C6]/35 flex items-center justify-center shrink-0 shadow-[0_0_24px_rgba(64,160,198,0.18)]">
                <img
                  src="/nighty_logo.png"
                  alt="Beacon"
                  className="w-10 h-10 object-contain"
                />
              </div>
              <div className="min-w-0">
                <div className="text-base font-bold text-white truncate">
                  {onlineCount > 0 ? "Bridge Connected" : "Waiting for Bridge"}
                </div>
                <div className="text-xs font-mono text-slate-400 truncate mt-0.5">
                  {bridges[0]
                    ? `${bridges[0].scheme}://${bridges[0].host}`
                    : "No Nighty bridge added"}
                </div>
                <div className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      onlineCount > 0 ? "bg-emerald-400" : "bg-amber-400"
                    }`}
                  />
                  <span
                    className={
                      onlineCount > 0 ? "text-emerald-400" : "text-amber-300"
                    }
                  >
                    {onlineCount > 0
                      ? `${onlineCount} bridge active`
                      : bridges.length > 0
                      ? "Reconnecting..."
                      : "Add your VPS or tunnel"}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2 shrink-0">
              <button
                onClick={onNavigateBridges}
                className="nighty-btn-primary px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Radio className="w-3.5 h-3.5" />
                Bridges
              </button>
              <button
                onClick={onSendTest}
                className="nighty-btn px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                Test Toast
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-blue-300/[0.08] flex items-center justify-between gap-4">
            <div className="space-y-2 text-xs">
              <div>
                <div className="text-[11px] text-slate-400">Events received</div>
                <div className="text-sm font-bold font-mono text-white">
                  {Math.max(totalEvents, history.length)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Toast style</div>
                <div className="text-xs font-medium text-emerald-400">
                  Nighty 1:1 ({settings.appearance.width}px)
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <RingGauge
                value={onlineCount}
                max={Math.max(1, bridges.length)}
                label="Bridges"
              />
              <RingGauge
                value={unreadCount}
                max={Math.max(10, history.length)}
                label="Unread"
              />
            </div>
          </div>
        </section>

        {/* Quick Controls Card (matches Nighty bottom-left Version / toggles card) */}
        <section className="nighty-card rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-5">
              <div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-[#40A0C6]" /> Version
                </div>
                <div className="text-lg font-bold font-mono text-white mt-0.5">
                  0.1.0
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Stored</div>
                <div className="text-lg font-bold font-mono text-white mt-0.5">
                  {history.length}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-blue-300/[0.08] space-y-1 text-[11px] text-slate-400">
              <div>
                Corner:{" "}
                <span className="text-slate-200 font-mono">
                  {settings.appearance.position}
                </span>
              </div>
              <div>
                Duration:{" "}
                <span className="text-slate-200 font-mono">
                  {settings.appearance.duration_secs}s
                </span>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <QuickToggle
              label="Do Not Disturb"
              checked={settings.behavior.dnd}
              onChange={(v) => void patchBehavior({ dnd: v })}
            />
            <QuickToggle
              label="Open in Discord"
              checked={settings.behavior.open_in_app}
              onChange={(v) => void patchBehavior({ open_in_app: v })}
            />
            <QuickToggle
              label="Follow VPS Settings"
              checked={settings.behavior.follow_vps}
              onChange={(v) => void patchBehavior({ follow_vps: v })}
            />
          </div>
        </section>
      </div>

      {/* Right Column: 1:1 Nighty Notification Center */}
      <section className="lg:col-span-7 nighty-card rounded-2xl flex flex-col min-h-0 overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-blue-300/[0.08] flex items-center justify-between gap-3">
          <div className="w-16" />
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Bell className="w-4 h-4 text-slate-200" />
            Notification Center
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void invoke("mark_all_read")}
              disabled={history.length === 0}
              title="Mark all read"
              className="nighty-btn p-1.5 rounded-lg disabled:opacity-40"
            >
              <CheckCheck className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => void invoke("clear_history")}
              disabled={history.length === 0}
              title="Clear all notifications"
              className="nighty-btn p-1.5 rounded-lg hover:text-rose-300 disabled:opacity-40"
            >
              <XCircle className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Search & Kind Filter */}
        <div className="px-4 py-2.5 border-b border-blue-300/[0.07] flex flex-wrap items-center justify-between gap-2 bg-[#0a101d]/50">
          <div className="flex items-center gap-1">
            {(["ALL", "INFO", "SUCCESS", "WARNING", "ERROR"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setKindFilter(k)}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  kindFilter === k
                    ? "bg-[#2196f3]/20 text-[#7fd0ee] border border-[#40A0C6]/40"
                    : "text-slate-400 border border-transparent hover:text-slate-200 hover:bg-white/[0.04]"
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <div className="relative w-52">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notifications..."
              className="w-full pl-8 pr-2.5 py-1 rounded-lg nighty-input text-xs placeholder:text-slate-500"
            />
          </div>
        </div>

        {/* Cards */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filtered.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-16">
              <img
                src="/nighty_logo.png"
                alt="Beacon"
                className="w-10 h-10 opacity-40 mb-3"
              />
              <div className="text-sm font-medium text-slate-300">
                {history.length === 0
                  ? "No notifications yet"
                  : "No matching notifications"}
              </div>
              <p className="text-xs text-slate-500 mt-1 max-w-xs">
                {history.length === 0
                  ? "Connect a Nighty bridge or click Test Toast to preview."
                  : "Clear your search or filter selection."}
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const kind = (item.kind || "INFO").toUpperCase() as ToastKind;
              const footer = formatNightyFooter(item);
              const line = item.text
                ? `${item.title} | ${item.text}`
                : item.title;

              return (
                <div
                  key={item.id}
                  className="nighty-subcard rounded-xl px-4 py-3 hover:border-blue-400/25 transition-colors"
                >
                  <div className="flex items-center gap-3.5">
                    <NotificationBadge kind={kind} />
                    <div className="min-w-0 flex-1 text-[13px] italic text-slate-100 leading-snug break-words">
                      {line}
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-blue-300/[0.08] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-semibold text-slate-300">
                        {relativeTime(item.timestamp)}
                      </div>
                      {footer && (
                        <div className="text-[11px] text-slate-500 truncate">
                          {footer}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() =>
                          void invoke("replay_notification", {
                            notificationId: item.id,
                          })
                        }
                        title="Replay toast"
                        className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() =>
                          void copyValue(item.id, item.url || line)
                        }
                        title="Copy"
                        className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06]"
                      >
                        <Copy
                          className={`w-3.5 h-3.5 ${
                            copiedId === item.id ? "text-emerald-400" : ""
                          }`}
                        />
                      </button>
                      {item.url && (
                        <button
                          onClick={() =>
                            void invoke("open_notification_url", {
                              url: item.url,
                            })
                          }
                          className="nighty-btn px-3 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5"
                        >
                          Jump
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
