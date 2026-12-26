import type { ToastKind } from "../types";

let audioCtx: AudioContext | null = null;

export function playNightyChime(kind: ToastKind, volume = 0.5) {
  try {
    if (!audioCtx) {
      audioCtx = new AudioContext();
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    const clampedVol = Math.max(0.05, Math.min(1, volume)) * 0.12;

    const freqs: Record<ToastKind, [number, number]> = {
      INFO: [587.33, 783.99],
      SUCCESS: [523.25, 783.99],
      WARNING: [440.0, 392.0],
      ERROR: [349.23, 261.63],
    };

    const [f1, f2] = freqs[kind] ?? freqs.INFO;

    osc.type = "sine";
    osc.frequency.setValueAtTime(f1, now);
    osc.frequency.exponentialRampToValueAtTime(f2, now + 0.09);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(clampedVol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.19);
  } catch {
    // Ignore audio context errors when muted or unavailable
  }
}
