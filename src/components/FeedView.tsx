import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCheck,
  Copy,
  ExternalLink,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import type { NightyToastItem, ToastKind } from "../types";
import {
  formatNightyFooter,
  NIGHTY_GRADIENTS,
  NightyStatusIcon,
} from "./ToastOverlay";

interface FeedViewProps {
  history: NightyToastItem[];
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function FeedView({ history }: FeedViewProps) {
  const [kindFilter, setKindFilter] = useState<"ALL" | ToastKind>("ALL");
  const [sourceFilter, setSourceFilter] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return history.filter((item) => {
      if (kindFilter !== "ALL" && item.kind !== kindFilter) return false;
      if (sourceFilter !== "ALL" && item.source !== sourceFilter) return false;
      if (!q) return true;
      const footer = formatNightyFooter(item).toLowerCase();
      return (
        item.title.toLowerCase().includes(q) ||
        item.text.toLowerCase().includes(q) ||
        item.bridge_name.toLowerCase().includes(q) ||
        footer.includes(q)
      );
    });
  }, [history, kindFilter, sourceFilter, query]);

  const copyValue = async (id: string, value: string) => {
    await invoke("copy_text", { text: value });
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1200);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Notifications
          </h1>
          <p className="text-xs text-zinc-500 mt-0.5">
            Forwarded Nighty toasts, Notification Center events, and watched channels.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void invoke("mark_all_read")}
            disabled={history.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-300 bg-white/[0.04] border border-white/[0.08] hover:bg-white/[0.08] transition-colors disabled:opacity-40"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Mark read
          </button>
          <button
            onClick={() => void invoke("clear_history")}
            disabled={history.length === 0}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-400 bg-white/[0.04] border border-white/[0.08] hover:text-rose-300 hover:border-rose-500/30 hover:bg-rose-500/10 transition-colors disabled:opacity-40"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="px-6 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3 bg-[#070a12]">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            {(["ALL", "INFO", "SUCCESS", "WARNING", "ERROR"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setKindFilter(k)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors border ${
                  kindFilter === k
                    ? "bg-[#40A0C6]/15 text-[#7fd0ee] border-[#40A0C6]/40"
                    : "bg-transparent text-zinc-400 border-transparent hover:text-zinc-200 hover:bg-white/[0.05]"
                }`}
              >
                {k}
              </button>
            ))}
          </div>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="px-2.5 py-1 rounded-md bg-[#0e1320] border border-white/[0.08] text-xs text-zinc-300 font-mono focus:outline-none focus:border-[#40A0C6]/60"
          >
            <option value="ALL">All sources</option>
            <option value="showToast">showToast</option>
            <option value="notificationCenter">notificationCenter</option>
            <option value="watchedChannel">watchedChannel</option>
            <option value="remoteToast">remoteToast</option>
            <option value="http">http</option>
            <option value="local">local</option>
          </select>
        </div>

        <div className="relative w-64">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, text, server..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0e1320] border border-white/[0.08] text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
          />
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2.5">
        {filtered.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-16">
            <img
              src="/nighty_logo.png"
              alt="Nighty"
              className="w-10 h-10 opacity-45 mb-3"
            />
            <div className="text-sm font-medium text-zinc-300">
              {history.length === 0 ? "No notifications received yet" : "No matching entries"}
            </div>
            <p className="text-xs text-zinc-500 mt-1 max-w-sm">
              {history.length === 0
                ? "Add a Nighty Toast Bridge in the Bridges tab or send a local test toast."
                : "Adjust your search or filter selection."}
            </p>
          </div>
        ) : (
          filtered.map((item) => {
            const kind = (item.kind || "INFO").toUpperCase() as ToastKind;
            const gradient = NIGHTY_GRADIENTS[kind] ?? NIGHTY_GRADIENTS.INFO;
            const footer = formatNightyFooter(item);

            return (
              <div
                key={item.id}
                style={{ background: gradient }}
                className="rounded-xl border border-white/[0.08] hover:border-white/[0.16] transition-colors px-4 py-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                    <NightyStatusIcon kind={kind} />
                    <span className="text-sm font-semibold text-white truncate">
                      {item.title}
                    </span>
                    {!item.read && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[#40A0C6]" />
                    )}
                    <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300 border border-white/[0.07]">
                      {item.source}
                    </span>
                    <span className="text-[11px] font-mono text-zinc-500">
                      {item.bridge_name}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] font-mono text-zinc-500 mr-1.5">
                      {formatTime(item.timestamp)}
                    </span>
                    {item.url && (
                      <button
                        onClick={() =>
                          void invoke("open_notification_url", { url: item.url })
                        }
                        className="p-1.5 rounded-md text-zinc-400 hover:text-[#40A0C6] hover:bg-white/[0.06]"
                        title="Open in Discord"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() =>
                        void copyValue(item.id, item.url || item.text || item.title)
                      }
                      className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                      title={item.url ? "Copy link" : "Copy text"}
                    >
                      <Copy
                        className={`w-3.5 h-3.5 ${
                          copiedId === item.id ? "text-emerald-400" : ""
                        }`}
                      />
                    </button>
                    <button
                      onClick={() =>
                        void invoke("replay_notification", { notificationId: item.id })
                      }
                      className="p-1.5 rounded-md text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06]"
                      title="Replay toast on screen"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() =>
                        void invoke("delete_notification", { notificationId: item.id })
                      }
                      className="p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {item.text && (
                  <p className="mt-2 text-[13px] text-[#E5E5E5] leading-relaxed whitespace-pre-wrap break-words">
                    {item.text}
                  </p>
                )}

                {footer && (
                  <div className="mt-2 text-[11.5px] text-[#72767D]">{footer}</div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
