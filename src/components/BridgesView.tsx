import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  Check,
  Copy,
  Download,
  Plus,
  Send,
  Server,
  Trash2,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  BridgeHealthResult,
  BridgeStatus,
  NightyBridgeProfile,
} from "../types";

interface BridgesViewProps {
  bridges: NightyBridgeProfile[];
  statuses: BridgeStatus[];
  onBridgesUpdated: (b: NightyBridgeProfile[]) => void;
}

function formatBridgeEndpoint(bridge: NightyBridgeProfile): string {
  const defaultPort = bridge.scheme === "https" ? 443 : 80;
  const portPart =
    bridge.port && bridge.port !== defaultPort ? `:${bridge.port}` : "";
  return `${bridge.scheme}://${bridge.host}${portPart}/events`;
}

export function BridgesView({
  bridges,
  statuses,
  onBridgesUpdated,
}: BridgesViewProps) {
  const [name, setName] = useState("Nighty VPS");
  const [scheme, setScheme] = useState<"http" | "https">("https");
  const [host, setHost] = useState("");
  const [port, setPort] = useState("");
  const [token, setToken] = useState("");
  const [healthMap, setHealthMap] = useState<Record<string, BridgeHealthResult>>({});
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleHostInput = (val: string) => {
    setHost(val);
    const trimmed = val.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const u = new URL(trimmed);
        if (u.protocol === "https:") {
          setScheme("https");
          setPort(u.port || "");
        } else if (u.protocol === "http:") {
          setScheme("http");
          setPort(u.port || "");
        }
      } catch {
        // User still typing URL
      }
    }
  };

  const handleSchemeChange = (next: "http" | "https") => {
    setScheme(next);
    if (next === "https" && port === "8787") {
      setPort("");
    }
  };

  const addBridge = async () => {
    const rawHost = host.trim();
    if (!rawHost) return;
    let cleanHost = rawHost;
    let parsedScheme = scheme;
    let parsedPort: number | null = port.trim()
      ? Math.max(1, Math.min(65535, Number(port) || 8787))
      : null;

    try {
      const hasProto = /^https?:\/\//i.test(rawHost);
      const candidate = hasProto ? rawHost : `${scheme}://${rawHost}`;
      const u = new URL(candidate);
      cleanHost = u.hostname;
      if (hasProto) {
        parsedScheme = u.protocol === "https:" ? "https" : "http";
      }
      if (u.port) {
        const p = Number(u.port);
        if (p >= 1 && p <= 65535) parsedPort = p;
      } else if (hasProto) {
        parsedPort = null;
      }
    } catch {
      cleanHost = rawHost.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    }

    const defaultPort = parsedScheme === "https" ? 443 : 80;
    if (parsedPort === defaultPort) {
      parsedPort = null;
    }

    const next: NightyBridgeProfile[] = [
      ...bridges,
      {
        id: crypto.randomUUID().slice(0, 8),
        name: name.trim() || cleanHost,
        scheme: parsedScheme,
        host: cleanHost,
        port: parsedPort,
        token: token.trim(),
        enabled: true,
      },
    ];
    const saved = await invoke<NightyBridgeProfile[]>("save_bridges", { bridges: next });
    onBridgesUpdated(saved);
    setHost("");
    setPort("");
    setToken("");
  };

  const toggleBridge = async (id: string) => {
    const next = bridges.map((b) => (b.id === id ? { ...b, enabled: !b.enabled } : b));
    const saved = await invoke<NightyBridgeProfile[]>("save_bridges", { bridges: next });
    onBridgesUpdated(saved);
  };

  const removeBridge = async (id: string) => {
    const next = bridges.filter((b) => b.id !== id);
    const saved = await invoke<NightyBridgeProfile[]>("save_bridges", { bridges: next });
    onBridgesUpdated(saved);
  };

  const testHealth = async (profile: NightyBridgeProfile) => {
    setTestingId(profile.id);
    try {
      const res = await invoke<BridgeHealthResult>("test_bridge_connection", {
        profile,
      });
      setHealthMap((prev) => ({ ...prev, [profile.id]: res }));
    } finally {
      setTestingId(null);
    }
  };

  const sendRemoteTest = async (profile: NightyBridgeProfile) => {
    try {
      await invoke("send_bridge_notify", {
        profile,
        title: "Beacon Remote Test",
        text: `Round-trip check from ${profile.name} (${profile.host}).`,
        kind: "SUCCESS",
      });
      setFeedback(`Sent test notification to ${profile.name}.`);
      window.setTimeout(() => setFeedback(null), 3000);
    } catch (err) {
      setFeedback(`Failed: ${String(err)}`);
      window.setTimeout(() => setFeedback(null), 4000);
    }
  };

  const copyBridgeScript = async () => {
    const script = await invoke<string>("get_bridge_script");
    await invoke("copy_text", { text: script });
    setCopiedScript(true);
    window.setTimeout(() => setCopiedScript(false), 1800);
  };

  const downloadBridgeScript = async () => {
    const script = await invoke<string>("get_bridge_script");
    const blob = new Blob([script], { type: "text/x-python" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "nighty_toast_bridge.py";
    a.click();
    URL.revokeObjectURL(url);
  };

  const statusFor = (id: string) => statuses.find((s) => s.id === id);

  return (
    <div className="flex flex-col h-full overflow-y-auto">
      <div className="px-6 py-4 border-b border-white/[0.07]">
        <h1 className="text-lg font-semibold tracking-tight text-white">
          Nighty Bridges
        </h1>
        <p className="text-xs text-zinc-500 mt-0.5">
          Connect Beacon to nighty_toast_bridge.py running on your Nighty VPS or headless Linux host.
        </p>
      </div>

      <div className="p-6 space-y-6 max-w-3xl">
        {feedback && (
          <div className="rounded-lg bg-[#40A0C6]/10 border border-[#40A0C6]/30 px-3.5 py-2 text-xs text-[#8fd4ee]">
            {feedback}
          </div>
        )}

        {/* Active bridges */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5">
          <div className="flex items-center gap-2.5 mb-4">
            <div className="w-8 h-8 rounded-lg bg-[#40A0C6]/15 border border-[#40A0C6]/30 flex items-center justify-center">
              <Server className="w-4 h-4 text-[#40A0C6]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Configured Bridges</h2>
              <p className="text-xs text-zinc-500">
                SSE stream on /events with Last-Event-ID resume and mirrored Nighty settings.
              </p>
            </div>
          </div>

          <div className="space-y-3 mb-5">
            {bridges.length === 0 ? (
              <div className="rounded-lg border border-dashed border-white/[0.12] px-4 py-6 text-center text-xs text-zinc-500">
                No Nighty bridges configured. Add your VPS host, port (default 8787), and token below.
              </div>
            ) : (
              bridges.map((bridge) => {
                const st = statusFor(bridge.id);
                const state = st?.state ?? "offline";
                const health = healthMap[bridge.id];
                const badgeCls =
                  state === "online"
                    ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/25"
                    : state === "connecting"
                    ? "bg-amber-500/10 text-amber-300 border-amber-500/25"
                    : state === "auth_error"
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/30"
                    : "bg-zinc-800 text-zinc-400 border-white/10";

                return (
                  <div
                    key={bridge.id}
                    className="rounded-lg bg-[#070a12] border border-white/[0.08] p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white">
                            {bridge.name}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border ${badgeCls}`}
                          >
                            {state === "online" ? (
                              <Wifi className="w-3 h-3" />
                            ) : (
                              <WifiOff className="w-3 h-3" />
                            )}
                            {state === "auth_error" ? "401 token error" : state}
                          </span>
                          {st && st.last_seq > 0 && (
                            <span className="text-[11px] font-mono text-zinc-500">
                              seq #{st.last_seq}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-mono text-zinc-500 mt-0.5">
                          {formatBridgeEndpoint(bridge)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => void testHealth(bridge)}
                          disabled={testingId === bridge.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs bg-white/[0.05] text-zinc-200 border border-white/[0.08] hover:bg-white/[0.1]"
                        >
                          <Activity className="w-3 h-3" />
                          Health
                        </button>
                        <button
                          onClick={() => void sendRemoteTest(bridge)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs bg-[#40A0C6]/15 text-[#8fd4ee] border border-[#40A0C6]/30 hover:bg-[#40A0C6]/25"
                        >
                          <Send className="w-3 h-3" />
                          Ping
                        </button>
                        <button
                          onClick={() => void toggleBridge(bridge.id)}
                          className="px-2.5 py-1 rounded-md text-xs bg-white/[0.05] text-zinc-300 border border-white/[0.08] hover:bg-white/[0.1]"
                        >
                          {bridge.enabled ? "Pause" : "Connect"}
                        </button>
                        <button
                          onClick={() => void removeBridge(bridge.id)}
                          className="p-1.5 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                          title="Remove"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {st?.last_error && (
                      <div className="text-[11.5px] font-mono text-rose-400">
                        {st.last_error}
                      </div>
                    )}

                    {health && (
                      <div
                        className={`text-[11.5px] font-mono px-2.5 py-1.5 rounded-md border ${
                          health.ok
                            ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-300"
                            : "bg-rose-500/10 border-rose-500/20 text-rose-300"
                        }`}
                      >
                        {health.ok
                          ? `HTTP ${health.status_code} · service=${health.service ?? "ok"} · clients=${health.clients ?? 0} · seq=${health.seq ?? 0}`
                          : `Health check failed: ${health.error ?? "unreachable"}`}
                      </div>
                    )}

                    {st?.vps_settings && (
                      <div className="pt-2 border-t border-white/[0.06] text-[11.5px] text-zinc-400 flex flex-wrap items-center gap-x-4 gap-y-1">
                        <span>
                          VPS toast:{" "}
                          <strong className="text-zinc-200">
                            {st.vps_settings.enabled ? "on" : "off"}
                          </strong>
                        </span>
                        {st.vps_settings.side && (
                          <span>
                            Side:{" "}
                            <strong className="text-zinc-200 font-mono">
                              {st.vps_settings.side}
                            </strong>
                          </span>
                        )}
                        {st.vps_settings.duration_ms && (
                          <span>
                            Duration:{" "}
                            <strong className="text-zinc-200 font-mono">
                              {(st.vps_settings.duration_ms / 1000).toFixed(1)}s
                            </strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Add bridge form */}
          <div className="border-t border-white/[0.07] pt-4 space-y-3">
            <div className="text-xs font-medium text-zinc-300">Add Nighty VPS</div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Label"
                className="sm:col-span-3 px-2.5 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
              <select
                value={scheme}
                onChange={(e) => handleSchemeChange(e.target.value as "http" | "https")}
                className="sm:col-span-2 px-2 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-200 font-mono focus:outline-none focus:border-[#40A0C6]/60"
              >
                <option value="https">https</option>
                <option value="http">http</option>
              </select>
              <input
                type="text"
                value={host}
                onChange={(e) => handleHostInput(e.target.value)}
                placeholder="https://toast.example.com or VPS IP"
                className="sm:col-span-5 px-2.5 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-100 font-mono placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
              <input
                type="number"
                value={port}
                onChange={(e) => setPort(e.target.value)}
                placeholder={scheme === "https" ? "443 (auto)" : "8787"}
                className="sm:col-span-2 px-2.5 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-100 font-mono placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
            </div>

            <div className="flex items-center gap-2.5">
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Token from /toastbridge token"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#111726] border border-white/[0.08] text-xs text-zinc-100 font-mono placeholder:text-zinc-500 focus:outline-none focus:border-[#40A0C6]/60"
              />
              <button
                onClick={() => void addBridge()}
                disabled={!host.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-[#40A0C6] text-[#05070c] hover:bg-[#58b4d8] transition-colors disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Bridge
              </button>
            </div>
          </div>
        </section>

        {/* Bridge Script Setup */}
        <section className="rounded-xl bg-[#0b101b] border border-white/[0.08] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Nighty Script (nighty_toast_bridge.py)
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Install inside Nighty 2.6+ or nighty-linux-headless under data/scripts.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void copyBridgeScript()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] text-zinc-200 border border-white/[0.08] hover:bg-white/[0.12]"
              >
                {copiedScript ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Script
                  </>
                )}
              </button>
              <button
                onClick={() => void downloadBridgeScript()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/[0.06] text-zinc-200 border border-white/[0.08] hover:bg-white/[0.12]"
              >
                <Download className="w-3.5 h-3.5" />
                Save .py
              </button>
            </div>
          </div>

          <ol className="text-xs text-zinc-400 space-y-1.5 list-decimal list-inside leading-relaxed">
            <li>
              Place <code className="font-mono text-zinc-200">nighty_toast_bridge.py</code> in{" "}
              <code className="font-mono text-zinc-200">data/scripts</code> and enable it in the Nighty Scripts tab.
            </li>
            <li>
              Run <code className="font-mono text-zinc-200">/toastbridge token</code> in Discord or open the Toast Bridge tab in Nighty to copy your token.
            </li>
            <li>
              Allow TCP port <code className="font-mono text-zinc-200">8787</code> on your VPS firewall (or forward it in{" "}
              <code className="font-mono text-zinc-200">docker-compose.yml</code> when using nighty-linux-headless).
            </li>
          </ol>
        </section>
      </div>
    </div>
  );
}
