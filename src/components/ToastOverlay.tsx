import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppSettings,
  BridgeStatus,
  NightyToastItem,
  ToastKind,
} from "../types";
import { playNightyChime } from "../lib/sound";

interface ActiveToast {
  item: NightyToastItem;
  durationMs: number;
  remainingMs: number;
  paused: boolean;
}

interface OverlayBootstrapPayload {
  settings: AppSettings;
  bridge_statuses: BridgeStatus[];
  overlay_gen: number;
}

interface ToastEventPayload {
  item: NightyToastItem;
  overlay_gen: number;
}

interface ContextMenuState {
  toastId: string;
  x: number;
  y: number;
}

const TRUSTED_IMAGE_HOSTS = new Set([
  "cdn.discordapp.com",
  "media.discordapp.net",
  "nighty.one",
]);

export const NIGHTY_ACCENTS: Record<ToastKind, string> = {
  INFO: "#40A0C6",
  SUCCESS: "#43B581",
  ERROR: "#ED4245",
  WARNING: "#FAA61A",
};

const NIGHTY_GRADIENT_RGB: Record<ToastKind, [[number, number, number], [number, number, number]]> = {
  INFO: [[1, 2, 5], [1, 4, 24]],
  SUCCESS: [[1, 3, 1], [8, 22, 10]],
  ERROR: [[4, 1, 1], [24, 5, 5]],
  WARNING: [[4, 3, 1], [24, 16, 4]],
};

export function nightyGradientCss(kind: ToastKind, alpha = 0.92): string {
  const [c1, c2] = NIGHTY_GRADIENT_RGB[kind] ?? NIGHTY_GRADIENT_RGB.INFO;
  return `linear-gradient(90deg, rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${alpha}) 0%, rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${alpha}) 100%)`;
}

export const NIGHTY_GRADIENTS: Record<ToastKind, string> = {
  INFO: nightyGradientCss("INFO", 0.96),
  SUCCESS: nightyGradientCss("SUCCESS", 0.96),
  ERROR: nightyGradientCss("ERROR", 0.96),
  WARNING: nightyGradientCss("WARNING", 0.96),
};

export function NightyStatusIcon({ kind }: { kind: ToastKind }) {
  const accent = NIGHTY_ACCENTS[kind] ?? NIGHTY_ACCENTS.INFO;
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" className="shrink-0">
      <circle cx="11" cy="11" r="9.5" fill="none" stroke={accent} strokeWidth="2" />
      {kind === "SUCCESS" ? (
        <path
          d="M6 11L10 15.5L16.5 6.5"
          fill="none"
          stroke={accent}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : kind === "ERROR" || kind === "WARNING" ? (
        <>
          <line
            x1="11"
            y1="5.5"
            x2="11"
            y2="13"
            stroke={accent}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="11" cy="16" r="1.25" fill={accent} />
        </>
      ) : (
        <>
          <circle cx="11" cy="5.8" r="1.2" fill={accent} />
          <line
            x1="11"
            y1="8.8"
            x2="11"
            y2="16.8"
            stroke={accent}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

export function formatNightyFooter(item: NightyToastItem): string {
  const parts: string[] = [];
  const ctx = item.context;
  if (ctx?.guild) {
    parts.push(ctx.guild);
  }
  if (ctx?.channel) {
    const ch = ctx.channel;
    parts.push(ch.startsWith("#") || ch.includes(" ") ? ch : `#${ch}`);
  } else if (!ctx?.guild && item.author?.name) {
    parts.push("Direct message");
  }
  if (item.attachments.length > 0) {
    parts.push(`${item.attachments.length} attachment(s)`);
  }
  return parts.join("  ·  ");
}

function normalizeTrustedImageUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:") return null;
    if (!TRUSTED_IMAGE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function ToastOverlay() {
  const [toasts, setToasts] = useState<ActiveToast[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [statuses, setStatuses] = useState<BridgeStatus[]>([]);
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const settingsRef = useRef<AppSettings | null>(null);
  const statusesRef = useRef<BridgeStatus[]>([]);
  const overlayGenRef = useRef<number>(0);
  const hadToastsRef = useRef(false);
  const stackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    document.documentElement.style.background = "transparent";
    document.body.style.background = "transparent";
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    statusesRef.current = statuses;
  }, [statuses]);

  useEffect(() => {
    invoke<OverlayBootstrapPayload>("get_overlay_bootstrap")
      .then((b) => {
        setSettings(b.settings);
        setStatuses(b.bridge_statuses);
        overlayGenRef.current = b.overlay_gen;
      })
      .catch(() => {});

    const unlistenSettings = listen<AppSettings>("beacon:settings-updated", (ev) => {
      setSettings(ev.payload);
    });

    const unlistenBridges = listen<BridgeStatus[]>("beacon:bridges-updated", (ev) => {
      setStatuses(ev.payload);
    });

    const unlistenToast = listen<ToastEventPayload>("beacon:toast", (ev) => {
      const { item, overlay_gen } = ev.payload;
      overlayGenRef.current = Math.max(overlayGenRef.current, overlay_gen);

      const cfg = settingsRef.current;
      let durationMs = (cfg?.appearance.duration_secs ?? 8) * 1000;
      if (cfg?.behavior.follow_vps) {
        const bridgeStatus = statusesRef.current.find((s) => s.id === item.bridge_id);
        const vps = bridgeStatus?.vps_settings;
        if (vps?.follow_nighty_settings && vps.duration_ms && vps.duration_ms >= 1000) {
          durationMs = vps.duration_ms;
        }
      }

      const maxVisible = cfg?.appearance.max_visible ?? 4;

      if (cfg?.behavior.sound_enabled) {
        playNightyChime(item.kind, cfg.behavior.sound_volume);
      }

      setToasts((prev) =>
        [
          {
            item,
            durationMs,
            remainingMs: durationMs,
            paused: false,
          },
          ...prev,
        ].slice(0, maxVisible)
      );
    });

    return () => {
      void unlistenSettings.then((f) => f());
      void unlistenBridges.then((f) => f());
      void unlistenToast.then((f) => f());
    };
  }, []);

  useLayoutEffect(() => {
    if (toasts.length === 0) return;
    const el = stackRef.current;
    if (!el) return;
    const measured = Math.ceil(el.getBoundingClientRect().height);
    if (measured > 0) {
      void invoke("resize_overlay_height", { height: measured });
    }
  }, [toasts.length, settings?.appearance.width]);

  useEffect(() => {
    if (toasts.length > 0) {
      hadToastsRef.current = true;
    } else if (hadToastsRef.current) {
      hadToastsRef.current = false;
      setMenu(null);
      void invoke("hide_overlay_if_idle", { seenGen: overlayGenRef.current });
    }
  }, [toasts.length]);

  useEffect(() => {
    if (toasts.length === 0) return;
    const interval = window.setInterval(() => {
      setToasts((prev) =>
        prev
          .map((t) => {
            if (t.paused) return t;
            return { ...t, remainingMs: Math.max(0, t.remainingMs - 50) };
          })
          .filter((t) => t.remainingMs > 0)
      );
    }, 50);
    return () => window.clearInterval(interval);
  }, [toasts.length]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.item.id !== id));
    setMenu(null);
  };

  const closeAll = () => {
    setToasts([]);
    setMenu(null);
  };

  const openToastUrl = async (item: NightyToastItem) => {
    if (!item.url) return;
    try {
      await invoke("open_notification_url", { url: item.url });
      dismissToast(item.id);
    } catch {
      // Ignore URL errors on click
    }
  };

  const appearance = settings?.appearance;
  const behavior = settings?.behavior;
  const isBottom = (appearance?.position ?? "top-right").startsWith("bottom");
  const radius = appearance?.border_radius ?? 18;
  const opacity = appearance?.opacity ?? 0.92;
  const width = appearance?.width ?? 510;

  const activeMenuToast = menu ? toasts.find((t) => t.item.id === menu.toastId) : null;

  return (
    <div
      className={`h-screen w-screen bg-transparent p-0 m-0 flex flex-col select-none overflow-hidden ${
        isBottom ? "justify-end" : "justify-start"
      }`}
    >
      <div ref={stackRef} className="flex flex-col gap-2.5 w-full">
        {toasts.map((toast) => {
          const kind = (toast.item.kind || "INFO").toUpperCase() as ToastKind;
          const accent = NIGHTY_ACCENTS[kind] ?? NIGHTY_ACCENTS.INFO;
          const gradient = nightyGradientCss(kind, opacity);
          const footer =
            appearance?.show_footer ?? true ? formatNightyFooter(toast.item) : "";
          const avatarUrl =
            appearance?.show_avatar && toast.item.author?.avatar
              ? normalizeTrustedImageUrl(toast.item.author.avatar)
              : null;
          const customIconUrl = normalizeTrustedImageUrl(toast.item.image_url);
          const showLeftSlot = Boolean(avatarUrl) || (appearance?.show_logo ?? true);
          const pct =
            toast.durationMs > 0
              ? Math.max(0, Math.min(100, (toast.remainingMs / toast.durationMs) * 100))
              : 0;

          return (
            <div
              key={toast.item.id}
              style={{
                width: `${width}px`,
                maxWidth: "100%",
                background: gradient,
                borderRadius: `${radius}px`,
              }}
              onClick={() => void openToastUrl(toast.item)}
              onContextMenu={(e) => {
                e.preventDefault();
                setMenu({ toastId: toast.item.id, x: e.clientX, y: e.clientY });
              }}
              onMouseEnter={() => {
                if (behavior?.pause_on_hover ?? true) {
                  setToasts((prev) =>
                    prev.map((t) =>
                      t.item.id === toast.item.id ? { ...t, paused: true } : t
                    )
                  );
                }
              }}
              onMouseLeave={() => {
                setToasts((prev) =>
                  prev.map((t) =>
                    t.item.id === toast.item.id ? { ...t, paused: false } : t
                  )
                );
              }}
              className={`${
                appearance?.animate ?? true ? "animate-nighty-in" : ""
              } relative overflow-hidden ${
                toast.item.url ? "cursor-pointer" : "cursor-default"
              }`}
            >
              <div className="flex items-center gap-4 px-[22px] py-[18px]">
                {showLeftSlot && (
                  <div className="shrink-0 flex items-center justify-center w-9 h-9">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt=""
                        className={`w-9 h-9 object-cover ${
                          appearance?.avatar_circular ?? true
                            ? "rounded-full"
                            : "rounded-lg"
                        }`}
                      />
                    ) : (
                      <img
                        src={customIconUrl || "/nighty_logo.png"}
                        alt="Nighty"
                        className="w-9 h-9 object-contain"
                      />
                    )}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <NightyStatusIcon kind={kind} />
                      <span className="text-[15px] font-semibold text-white truncate leading-tight">
                        {toast.item.title || "Nighty"}
                      </span>
                    </div>

                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissToast(toast.item.id);
                      }}
                      className="p-1 -mr-1 text-[#1664B8] hover:text-[#40A0C6] transition-colors shrink-0"
                      title="Dismiss"
                    >
                      <svg width="14" height="14" viewBox="0 0 14 14">
                        <line
                          x1="2"
                          y1="2"
                          x2="12"
                          y2="12"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />
                        <line
                          x1="12"
                          y1="2"
                          x2="2"
                          y2="12"
                          stroke="currentColor"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                        />
                      </svg>
                    </button>
                  </div>

                  {toast.item.text && (
                    <p className="mt-1.5 text-[13.5px] text-[#E5E5E5] leading-snug whitespace-pre-wrap break-words line-clamp-4">
                      {toast.item.text}
                    </p>
                  )}

                  {footer && (
                    <div className="mt-1.5 text-[11.5px] text-[#72767D] truncate">
                      {footer}
                    </div>
                  )}
                </div>
              </div>

              {appearance?.progress_bar && (
                <div className="h-[2px] w-full bg-white/[0.06]">
                  <div
                    className="h-full transition-[width] duration-75 ease-linear"
                    style={{ width: `${pct}%`, backgroundColor: accent }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {menu && activeMenuToast && (
        <div
          style={{
            left: `${Math.max(8, Math.min(menu.x, width - 176))}px`,
            top: `${Math.max(8, Math.min(menu.y, Math.max(8, window.innerHeight - 130)))}px`,
          }}
          className="fixed z-50 w-44 rounded-lg bg-[#0c1424] border border-blue-400/20 py-1 text-xs text-zinc-200"
          onClick={(e) => e.stopPropagation()}
        >
          {activeMenuToast.item.url && (
            <button
              onClick={() => {
                void invoke("copy_text", { text: activeMenuToast.item.url });
                setMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-white/10"
            >
              Copy message link
            </button>
          )}
          {activeMenuToast.item.text && (
            <button
              onClick={() => {
                void invoke("copy_text", { text: activeMenuToast.item.text });
                setMenu(null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-white/10"
            >
              Copy text
            </button>
          )}
          <div className="my-1 border-t border-white/10" />
          <button
            onClick={closeAll}
            className="w-full text-left px-3 py-1.5 text-rose-300 hover:bg-rose-500/15"
          >
            Close all toasts
          </button>
        </div>
      )}
    </div>
  );
}
