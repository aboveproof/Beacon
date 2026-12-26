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
    <div className="h-full overflow-y-auto p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        <div>
          <h1 className="text-[22px] font-bold tracking-tight text-white">
            Notification <span className="text-[#40A0C6]">Filters</span>
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Rules match against "title | text" using case-insensitive text or regular expressions.
          </p>
        </div>

        <section className="nighty-card rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white mb-2.5">Toast Types</h2>
            <div className="flex flex-wrap gap-2">
              {TOAST_TYPES.map((t) => {
                const on = filters.enabled_types[t] ?? true;
                return (
                  <button
                    key={t}
                    onClick={() => toggleType(t)}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                      on
                        ? "bg-[#2196f3]/20 text-sky-200 border-[#40A0C6]/45"
                        : "bg-slate-900/60 text-slate-500 border-white/[0.07]"
                    }`}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-4 border-t border-blue-300/[0.08]">
            <h2 className="text-sm font-semibold text-white mb-2.5">Capture Sources</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {TOAST_SOURCES.map((src) => {
                const on = filters.enabled_sources[src.id] ?? true;
                return (
                  <button
                    key={src.id}
                    onClick={() => toggleSource(src.id)}
                    className="flex items-center justify-between px-3.5 py-2.5 rounded-xl nighty-subcard hover:border-blue-400/25 text-xs text-slate-200 transition-colors"
                  >
                    <span>{src.label}</span>
                    <span
                      className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                        on ? "bg-[#2196f3]" : "bg-slate-600/70"
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-full bg-white transition-transform ${
                          on ? "translate-x-4" : "translate-x-0"
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="nighty-card rounded-2xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Pattern Rules</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Copy any line from Notification Center to block or allow matching events.
              </p>
            </div>
            <button
              onClick={() => void updateFilters({ regex: !filters.regex })}
              className="inline-flex items-center gap-2.5 text-xs text-slate-300"
            >
              <span>Regex</span>
              <span
                className={`w-9 h-5 rounded-full p-0.5 transition-colors flex items-center ${
                  filters.regex ? "bg-[#2196f3]" : "bg-slate-600/70"
                }`}
              >
                <span
                  className={`w-4 h-4 rounded-full bg-white transition-transform ${
                    filters.regex ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </span>
            </button>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-medium text-slate-300">
              Block list (drops matching notifications)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={blockInput}
                onChange={(e) => setBlockInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addBlock()}
                placeholder="Daily backup"
                className="flex-1 px-3 py-2 rounded-lg nighty-input text-xs font-mono placeholder:text-slate-500"
              />
              <button
                onClick={addBlock}
                className="nighty-btn-primary inline-flex items-center gap-1 px-3.5 py-2 rounded-lg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filters.block.map((rule) => (
                <span
                  key={rule}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono bg-rose-500/15 text-rose-200 border border-rose-500/30"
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

          <div className="space-y-2 pt-4 border-t border-blue-300/[0.08]">
            <label className="text-xs font-medium text-slate-300">
              Allow-only list (when non-empty, notifications must match one rule)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={allowInput}
                onChange={(e) => setAllowInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addAllow()}
                placeholder="You got pinged"
                className="flex-1 px-3 py-2 rounded-lg nighty-input text-xs font-mono placeholder:text-slate-500"
              />
              <button
                onClick={addAllow}
                className="nighty-btn-primary inline-flex items-center gap-1 px-3.5 py-2 rounded-lg text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filters.only_allow.map((rule) => (
                <span
                  key={rule}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono bg-emerald-500/15 text-emerald-200 border border-emerald-500/30"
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
