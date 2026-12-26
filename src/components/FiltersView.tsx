import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, X } from "lucide-react";
import type { AppSettings, FilterSettings } from "../types";

interface FiltersViewProps {
  settings: AppSettings;
  onSettingsUpdated: (s: AppSettings) => void;
}

const TOAST_TYPES = ["INFO", "SUCCESS", "WARNING", "ERROR"] as const;
const TOAST_SOURCES = [
  { id: "showToast", label: "showToast (scripts)" },
  { id: "notificationCenter", label: "Notification Center" },
  { id: "watchedChannel", label: "Watched Channels" },
  { id: "remoteToast", label: "remoteToast()" },
  { id: "http", label: "HTTP /notify" },
  { id: "local", label: "Local preview" },
] as const;

export function FiltersView({ settings, onSettingsUpdated }: FiltersViewProps) {
  const [blockInput, setBlockInput] = useState("");
  const [allowInput, setAllowInput] = useState("");

  const filters = settings.filters;

  const updateFilters = async (patch: Partial<FilterSettings>) => {
    const updated = await invoke<AppSettings>("update_settings", {
      newSettings: {
        ...settings,
        filters: { ...filters, ...patch },
      },
    });
    onSettingsUpdated(updated);
  };

  const toggleType = (key: string) => {
    const current = filters.enabled_types[key] ?? true;
    void updateFilters({
      enabled_types: { ...filters.enabled_types, [key]: !current },
    });
  };

  const toggleSource = (key: string) => {
    const current = filters.enabled_sources[key] ?? true;
    void updateFilters({
      enabled_sources: { ...filters.enabled_sources, [key]: !current },
    });
  };

  const addBlock = () => {
    const val = blockInput.trim();
    if (!val || filters.block.includes(val)) return;
    void updateFilters({ block: [...filters.block, val] });
    setBlockInput("");
  };

  const addAllow = () => {
    const val = allowInput.trim();
    if (!val || filters.only_allow.includes(val)) return;
    void updateFilters({ only_allow: [...filters.only_allow, val] });
    setAllowInput("");
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="px-6 py-4 border-b border-white/[0.07]">
        <h1 className="text-lg font-semibold tracking-tight text-white">
          Filters
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Rules match against "title | text" using case-insensitive text or regular expressions.
        </p>
      </div>

      <div className="p-6 space-y-6 max-w-3xl">
        {/* Type & Source toggles */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white mb-2.5">Toast Types</h2>
            <div className="flex flex-wrap gap-2">
              {TOAST_TYPES.map((t) => {
                const on = filters.enabled_types[t] ?? true;
                return (
                  <button
                    key={t}
                    onClick={() => toggleType(t)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                      on
                        ? "bg-[#40A0C6]/15 text-[#8fd4ee] border-[#40A0C6]/40"
                        : "bg-white/[0.03] text-zinc-500 border-white/[0.07]"
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-white/[0.06]">
            <h2 className="text-sm font-semibold text-white mb-2.5">Capture Sources</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {TOAST_SOURCES.map((src) => {
                const on = filters.enabled_sources[src.id] ?? true;
                return (
                  <label
                    key={src.id}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#070a12] border border-white/[0.07] text-xs text-zinc-300 cursor-pointer"
                  >
                    <span>{src.label}</span>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggleSource(src.id)}
                      className="accent-[#40A0C6]"
                    />
                  </label>
                );
              })}
            </div>
          </div>
        </section>

        {/* Pattern matching mode */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Pattern Rules</h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Copy any line from Nighty Notification Center to block or allow matching events.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={filters.regex}
                onChange={(e) => void updateFilters({ regex: e.target.checked })}
                className="accent-[#40A0C6]"
              />
              Use regex
            </label>
          </div>

          {/* Block list */}
          <div className="space-y-2">
            <label className="text-xs font-medium text-zinc-300">
              Block list (drops matching notifications)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={blockInput}
                onChange={(e) => setBlockInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addBlock()}
                placeholder="Daily backup"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs font-mono text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
              <button
                onClick={addBlock}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs bg-white/[0.07] text-zinc-100 hover:bg-white/[0.12]"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filters.block.map((rule) => (
                <span
                  key={rule}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono bg-rose-500/10 text-rose-200 border border-rose-500/25"
                >
                  {rule}
                  <button
                    onClick={() =>
                      void updateFilters({
                        block: filters.block.filter((r) => r !== rule),
                      })
                    }
                    className="hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Allow-only list */}
          <div className="space-y-2 pt-3 border-t border-white/[0.06]">
            <label className="text-xs font-medium text-zinc-300">
              Allow-only list (when non-empty, notifications must match one rule)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={allowInput}
                onChange={(e) => setAllowInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addAllow()}
                placeholder="You got pinged"
                className="flex-1 px-3 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs font-mono text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
              <button
                onClick={addAllow}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs bg-white/[0.07] text-zinc-100 hover:bg-white/[0.12]"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filters.only_allow.map((rule) => (
                <span
                  key={rule}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono bg-emerald-500/10 text-emerald-200 border border-emerald-500/25"
                >
                  {rule}
                  <button
                    onClick={() =>
                      void updateFilters({
                        only_allow: filters.only_allow.filter((r) => r !== rule),
                      })
                    }
                    className="hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
