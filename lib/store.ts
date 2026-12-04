// Estado compartido entre React (HUD) y el loop de Three.js, sin re-renders.

export type RGB = [number, number, number];

export type Palette = {
  primary: RGB;
  secondary: RGB;
  accent: RGB;
  saturation: number; // 0..1
  brightness: number; // 0..1
};

export const DEFAULT_PALETTE: Palette = {
  primary: [0.85, 0.18, 0.22],
  secondary: [0.12, 0.45, 0.32],
  accent: [1.0, 0.78, 0.35],
  saturation: 0.5,
  brightness: 0.5,
};

export type Status = "loggedOut" | "connecting" | "idle" | "playing" | "paused" | "error";

export const music = {
  status: "connecting" as Status,
  trackId: "",
  isPlaying: false,
  progressMs: 0,
  progressAt: 0, // performance.now() del último dato
  durationMs: 1,
  bpm: 100,
  phase: 0, // desfase de beat (en beats) fijado con tap tempo
  tapped: false,
  energy: 0.7, // 0.4..1, estimado desde la portada
  palette: DEFAULT_PALETTE,
  trackChangedAt: -1e9,
  cover: null as string | null, // URL de la portada actual
};

export type VisualStyle = "puntos" | "pixel" | "neon" | "semitono";
export const STYLES: { id: VisualStyle; label: string }[] = [
  { id: "puntos", label: "Puntos" },
  { id: "pixel", label: "Pixel art" },
  { id: "neon", label: "Neón" },
  { id: "semitono", label: "Semitono" },
];
export const view = { style: "puntos" as VisualStyle };

export function currentProgress(now = performance.now()) {
  const p = music.progressMs + (music.isPlaying ? now - music.progressAt : 0);
  return Math.min(p, music.durationMs);
}

export function currentBeat(now = performance.now()) {
  return (currentProgress(now) / 60000) * music.bpm + music.phase;
}

// Hash estable para que cada canción tenga siempre el mismo "carácter"
export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const TEMPO_KEY = "snowbeat.tempo";

type TempoMap = Record<string, { bpm: number; phase: number }>;

function readTempos(): TempoMap {
  try {
    return JSON.parse(localStorage.getItem(TEMPO_KEY) ?? "{}");
  } catch {
    return {};
  }
}

// Spotify ya no expone el BPM: se usa uno estimado por canción o el que marques con taps
export function loadTempo(trackId: string) {
  const saved = readTempos()[trackId];
  if (saved) {
    music.bpm = saved.bpm;
    music.phase = saved.phase;
    music.tapped = true;
  } else {
    music.bpm = 92 + (hashString(trackId) % 32); // 92..123
    music.phase = 0;
    music.tapped = false;
  }
}

// Tap tempo: 4+ toques seguidos marcan el BPM y alinean el beat con el último toque
let taps: number[] = [];
export function registerTap(now = performance.now()): number | null {
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  taps = taps.slice(-8);
  if (taps.length < 4 || !music.isPlaying || !music.trackId) return null;
  const iv = taps.slice(1).map((t, i) => t - taps[i]);
  const avg = iv.reduce((a, b) => a + b, 0) / iv.length;
  if (iv.some((v) => Math.abs(v - avg) > avg * 0.3)) return null;
  const bpm = Math.min(200, Math.max(60, 60000 / avg));
  const beatsAtTap = (currentProgress(now) / 60000) * bpm;
  music.bpm = bpm;
  music.phase = Math.round(beatsAtTap) - beatsAtTap;
  music.tapped = true;
  saveTempo(music.trackId, bpm, music.phase);
  return Math.round(bpm);
}

export function saveTempo(trackId: string, bpm: number, phase: number) {
  const all = readTempos();
  all[trackId] = { bpm, phase };
  const keys = Object.keys(all);
  if (keys.length > 300) delete all[keys[0]];
  localStorage.setItem(TEMPO_KEY, JSON.stringify(all));
}
