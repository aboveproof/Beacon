import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Activity,
  Bell,
  BellOff,
  Filter,
  Radio,
  Send,
  Settings,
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

type TabId = "feed" | "bridges" | "filters" | "settings";

export function CommandCenter() {
  const [tab, setTab] = useState<TabId>("feed");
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
      <div className="h-screen w-screen bg-[#05070c] flex items-center justify-center text-xs text-zinc-500 font-mono">
        Loading Beacon...
      </div>
    );
  }

  const unreadCount = history.filter((h) => !h.read).length;
  const onlineCount = statuses.filter((s) => s.state === "online").length;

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
    icon: typeof Activity;
    badge?: string | number;
  }> = [
    {
      id: "feed",
      label: "Notifications",
      icon: Activity,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    {
      id: "bridges",
      label: "Bridges",
      icon: Radio,
      badge: onlineCount > 0 ? `${onlineCount} on` : undefined,
    },
    {
      id: "filters",
      label: "Filters",
      icon: Filter,
    },
    {
      id: "settings",
      label: "Settings",
      icon: Settings,
    },
  ];

  return (
    <div className="h-screen w-screen bg-[#05070c] text-zinc-100 flex overflow-hidden">
      {/* Sidebar */}
      <aside className="w-60 shrink-0 bg-[#080c15] border-r border-white/[0.07] flex flex-col">
        <div className="px-4 py-4 border-b border-white/[0.07] flex items-center gap-3">
          <img
            src="/nighty_logo.png"
            alt="Nighty"
            className="w-8 h-8 object-contain"
          />
          <div>
            <div className="text-sm font-semibold tracking-tight text-white">
              Beacon
            </div>
            <div className="text-[10.5px] font-mono text-zinc-500">
              Nighty Remote Toast
            </div>
          </div>
        </div>

        <nav className="flex-1 p-2.5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active
                    ? "bg-[#40A0C6]/15 text-white border border-[#40A0C6]/35"
                    : "text-zinc-400 border border-transparent hover:text-zinc-200 hover:bg-white/[0.04]"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`w-4 h-4 ${active ? "text-[#40A0C6]" : "text-zinc-500"}`}
                  />
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-[#40A0C6]/15 text-[#8fd4ee] border border-[#40A0C6]/25">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.07] space-y-2">
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => void sendLocalTest()}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-[#40A0C6]/15 text-[#8fd4ee] border border-[#40A0C6]/30 hover:bg-[#40A0C6]/25 transition-colors"
            >
              <Send className="w-3 h-3" />
              Test Toast
            </button>
            <button
              onClick={() => void toggleDnd()}
              title={
                settings.behavior.dnd
                  ? "Disable Do Not Disturb"
                  : "Enable Do Not Disturb"
              }
              className={`p-1.5 rounded-lg border transition-colors ${
                settings.behavior.dnd
                  ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                  : "bg-white/[0.04] text-zinc-400 border-white/[0.08] hover:text-zinc-200"
              }`}
            >
              {settings.behavior.dnd ? (
                <BellOff className="w-3.5 h-3.5" />
              ) : (
                <Bell className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <div className="rounded-lg bg-[#05070c] border border-white/[0.06] px-2.5 py-2 space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Nighty Bridges</span>
              <span
                className={`inline-flex items-center gap-1 font-mono ${
                  onlineCount > 0 ? "text-emerald-400" : "text-zinc-500"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    onlineCount > 0 ? "bg-emerald-400" : "bg-zinc-600"
                  }`}
                />
                {onlineCount}/{bridges.length}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-zinc-500">Status</span>
              <span className="font-mono text-zinc-300">
                {settings.behavior.dnd ? "DND" : "Active"}
              </span>
            </div>
          </div>
        </div>
      </aside>

      {/* Main View */}
      <main className="flex-1 min-w-0 bg-[#05070c]">
        {tab === "feed" && <FeedView history={history} />}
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
  );
}
