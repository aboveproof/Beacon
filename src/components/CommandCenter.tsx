import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Bell,
  BellOff,
  Filter,
  LayoutDashboard,
  Minus,
  Power,
  Radio,
  Send,
  Settings,
  Square,
  X,
} from "lucide-react";
import type {
  AppSettings,
  BootstrapPayload,
  BridgeStatus,
  MonitorInfo,
  NightyBridgeProfile,
  NightyToastItem,
} from "../types";
import { FeedView } from "./FeedView";
import { BridgesView } from "./BridgesView";
import { FiltersView } from "./FiltersView";
import { SettingsView } from "./SettingsView";

type TabId = "home" | "bridges" | "filters" | "settings";

export function CommandCenter() {
  const [tab, setTab] = useState<TabId>("home");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [bridges, setBridges] = useState<NightyBridgeProfile[]>([]);
  const [statuses, setStatuses] = useState<BridgeStatus[]>([]);
  const [history, setHistory] = useState<NightyToastItem[]>([]);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);

  useEffect(() => {
    invoke<BootstrapPayload>("get_bootstrap")
      .then((data) => {
        setSettings(data.settings);
        setBridges(data.bridges);
        setStatuses(data.bridge_statuses);
        setHistory(data.history);
        setMonitors(data.monitors);
      })
      .catch(console.error);

    const unsubs = [
      listen<NightyToastItem>("beacon:history-added", (ev) => {
        setHistory((prev) => [ev.payload, ...prev].slice(0, 500));
      }),
      listen<NightyToastItem[]>("beacon:history-replaced", (ev) => {
        setHistory(ev.payload);
      }),
      listen<AppSettings>("beacon:settings-updated", (ev) => {
        setSettings(ev.payload);
      }),
      listen<BridgeStatus[]>("beacon:bridges-updated", (ev) => {
        setStatuses(ev.payload);
      }),
    ];

    return () => {
      for (const u of unsubs) {
        void u.then((f) => f());
      }
    };
  }, []);

  if (!settings) {
    return (
      <div className="h-screen w-screen nighty-canvas flex items-center justify-center text-xs text-slate-400 font-mono">
        Loading Beacon...
      </div>
    );
  }

  const unreadCount = history.filter((h) => !h.read).length;
  const onlineBridges = statuses.filter((s) => s.state === "online");
  const onlineCount = onlineBridges.length;
  const primaryOnline = bridges.find((b) =>
    onlineBridges.some((s) => s.id === b.id)
  );

  const toggleDnd = async () => {
    const updated = await invoke<AppSettings>("update_settings", {
      newSettings: {
        ...settings,
        behavior: { ...settings.behavior, dnd: !settings.behavior.dnd },
      },
    });
    setSettings(updated);
  };

  const sendLocalTest = async () => {
    await invoke("send_local_test_toast", {
      title: "You got pinged",
      text: "Nighty Remote Toast connected and forwarding to Beacon.",
      kind: "INFO",
      url: "https://discord.com/channels/@me",
    });
  };

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
  }> = [
    {
      id: "home",
      label: "Dashboard",
      icon: LayoutDashboard,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    { id: "bridges", label: "Bridges", icon: Radio },
    { id: "filters", label: "Filters", icon: Filter },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const appWin = getCurrentWindow();

  return (
    <div className="h-screen w-screen nighty-canvas text-slate-100 flex flex-col overflow-hidden select-none">
      {/* 1:1 Nighty Top Bar */}
      <header
        data-tauri-drag-region
        className="h-11 shrink-0 px-3.5 border-b border-blue-300/[0.08] bg-[#070b14]/80 backdrop-blur-md flex items-center justify-between"
      >
        {/* Left brand */}
        <div
          data-tauri-drag-region
          className="flex items-center gap-2.5 pointer-events-none"
        >
          <img
            src="/nighty_logo.png"
            alt="Beacon"
            className="w-5 h-5 object-contain"
          />
          <span className="text-[13.5px] font-semibold tracking-tight text-slate-100">
            Beacon
          </span>
        </div>

        {/* Center Nighty status pill */}
        <button
          onClick={() => setTab("bridges")}
          className="h-7 px-3.5 rounded-full bg-[#060911]/90 border border-blue-300/[0.1] hover:border-blue-400/30 flex items-center gap-2 text-[11.5px] text-slate-300 transition-colors"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              settings.behavior.dnd
                ? "bg-rose-400 shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                : onlineCount > 0
                ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]"
                : "bg-slate-500"
            }`}
          />
          <span className="font-mono text-[11px] text-slate-300">
            {settings.behavior.dnd
              ? "Do Not Disturb"
              : primaryOnline
              ? `${primaryOnline.host} · online`
              : bridges.length > 0
              ? `${onlineCount}/${bridges.length} bridges`
              : "No bridge connected"}
          </span>
        </button>

        {/* Right Nighty power / window controls */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => void sendLocalTest()}
            title="Send test toast"
            className="p-1.5 rounded-md text-slate-400 hover:text-[#40A0C6] hover:bg-white/[0.06] transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void toggleDnd()}
            title={
              settings.behavior.dnd
                ? "Disable Do Not Disturb"
                : "Enable Do Not Disturb"
            }
            className={`p-1.5 rounded-md transition-colors ${
              settings.behavior.dnd
                ? "text-rose-400 bg-rose-500/15"
                : "text-slate-400 hover:text-slate-100 hover:bg-white/[0.06]"
            }`}
          >
            {settings.behavior.dnd ? (
              <BellOff className="w-3.5 h-3.5" />
            ) : (
              <Bell className="w-3.5 h-3.5" />
            )}
          </button>
          <div className="w-px h-4 bg-white/[0.08] mx-1" />
          <button
            onClick={() => void appWin.minimize()}
            title="Minimize"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/[0.06]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void appWin.toggleMaximize()}
            title="Maximize"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-100 hover:bg-white/[0.06]"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            onClick={() => void appWin.hide()}
            title="Hide to tray"
            className="p-1.5 rounded-md text-slate-400 hover:text-[#40A0C6] hover:bg-white/[0.06]"
          >
            <Power className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => void appWin.hide()}
            title="Close to tray"
            className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/15"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Body: Nighty 56px Left Icon Rail + Main Content */}
      <div className="flex-1 min-h-0 flex">
        <aside className="w-14 shrink-0 border-r border-blue-300/[0.08] bg-[#070b14]/55 flex flex-col items-center py-4 gap-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                title={item.label}
                className={`relative w-10 h-10 rounded-xl flex items-center justify-center transition-all ${
                  active
                    ? "bg-[#2358ba]/25 text-[#67c4e8] border border-[#40A0C6]/40 shadow-[0_0_16px_rgba(64,160,198,0.2)]"
                    : "text-slate-400 border border-transparent hover:text-slate-100 hover:bg-white/[0.05]"
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                {item.badge !== undefined && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#2196f3] text-[9.5px] font-bold text-white flex items-center justify-center shadow-[0_0_10px_rgba(33,150,243,0.75)]">
                    {item.badge > 99 ? "99+" : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </aside>

        <main className="flex-1 min-w-0 overflow-hidden">
          {tab === "home" && (
            <FeedView
              history={history}
              bridges={bridges}
              statuses={statuses}
              settings={settings}
              onSettingsUpdated={setSettings}
              onNavigateBridges={() => setTab("bridges")}
              onSendTest={() => void sendLocalTest()}
            />
          )}
          {tab === "bridges" && (
            <BridgesView
              bridges={bridges}
              statuses={statuses}
              onBridgesUpdated={setBridges}
            />
          )}
          {tab === "filters" && (
            <FiltersView settings={settings} onSettingsUpdated={setSettings} />
          )}
          {tab === "settings" && (
            <SettingsView
              settings={settings}
              monitors={monitors}
              onSettingsUpdated={setSettings}
              onMonitorsUpdated={setMonitors}
            />
          )}
        </main>
      </div>
    </div>
  );
}
