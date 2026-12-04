"use client";

import { useEffect, useRef, useState } from "react";
import { getNowPlaying, isLoggedIn, RateLimitError, type NowPlaying } from "./spotify";
import { paletteFromImage } from "./palette";
import { currentProgress, DEFAULT_PALETTE, loadTempo, music, type Status } from "./store";

export type HudTrack = NonNullable<NowPlaying["track"]>;

// Canciones falsas para probar sin Spotify (?demo)
function demoCover(hueA: number, hueB: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 200;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 200, 200);
  grad.addColorStop(0, `hsl(${hueA} 80% 50%)`);
  grad.addColorStop(1, `hsl(${hueB} 75% 35%)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 200, 200);
  g.fillStyle = "rgba(255,255,255,.85)";
  for (let i = 0; i < 60; i++) {
    g.beginPath();
    g.arc((i * 37) % 200, (i * 71) % 200, 2 + (i % 4), 0, Math.PI * 2);
    g.fill();
  }
  return c.toDataURL();
}

const DEMO = [
  { id: "demo-1", name: "Noche de Puntos", artists: "Snowbeat", hues: [350, 140], dur: 45000 },
  { id: "demo-2", name: "Frío Azul", artists: "Copos Unidos", hues: [205, 260], dur: 45000 },
  { id: "demo-3", name: "Ponche Caliente", artists: "La Chimenea", hues: [28, 50], dur: 45000 },
];

export function useNowPlaying(demo: boolean) {
  const [status, setStatus] = useState<Status>("connecting");
  const [track, setTrack] = useState<HudTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const lastId = useRef("");

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;

    const applyStatus = (s: Status) => {
      music.status = s;
      setStatus(s);
    };

    const onTrack = async (t: HudTrack | null) => {
      if (!t) {
        if (lastId.current) {
          lastId.current = "";
          music.trackId = "";
          music.cover = null;
          setTrack(null);
        }
        return;
      }
      if (t.id === lastId.current) return;
      lastId.current = t.id;
      music.trackId = t.id;
      music.durationMs = t.durationMs;
      music.trackChangedAt = performance.now();
      music.cover = t.cover;
      loadTempo(t.id);
      setTrack(t);
      const pal = t.cover ? await paletteFromImage(t.cover) : DEFAULT_PALETTE;
      if (!alive || lastId.current !== t.id) return;
      music.palette = pal;
      // Portadas saturadas y brillantes = baile con más energía
      music.energy = Math.min(1, Math.max(0.4, 0.45 + pal.saturation * 0.5 + pal.brightness * 0.25));
    };

    const apply = async (np: NowPlaying) => {
      const sameTrack = !!np.track && np.track.id === lastId.current;
      const wasPlaying = music.isPlaying;
      await onTrack(np.track);
      const now = performance.now();
      const playingNow = np.isPlaying && !!np.track;
      // Reloj suave: si la diferencia es pequeña (latencia de red), se corrige de a poco
      // en vez de saltar; así el ritmo del muñeco no da tirones en cada consulta.
      const local = currentProgress(now);
      const drift = np.progressMs - local;
      if (sameTrack && wasPlaying && playingNow && Math.abs(drift) < 1500) {
        music.progressMs = local + drift * 0.2;
      } else {
        music.progressMs = np.progressMs;
      }
      music.progressAt = now;
      music.isPlaying = playingNow;
      applyStatus(!np.track ? "idle" : np.isPlaying ? "playing" : "paused");
    };

    if (demo) {
      const covers = DEMO.map((d) => demoCover(d.hues[0], d.hues[1]));
      const start = performance.now();
      const tick = () => {
        const total = DEMO.reduce((a, d) => a + d.dur, 0);
        let t = (performance.now() - start) % total;
        let i = 0;
        while (t > DEMO[i].dur) t -= DEMO[i++].dur;
        const d = DEMO[i];
        apply({
          isPlaying: true,
          progressMs: t,
          track: { id: d.id, name: d.name, artists: d.artists, album: "Demo", cover: covers[i], durationMs: d.dur },
        });
        timer = setTimeout(tick, 1000);
      };
      tick();
      return () => {
        alive = false;
        clearTimeout(timer);
      };
    }

    if (!isLoggedIn()) {
      applyStatus("loggedOut");
      return;
    }

    const poll = async () => {
      if (!alive) return;
      let wait = music.isPlaying ? 3000 : 5000;
      if (document.visibilityState === "visible") {
        try {
          await apply(await getNowPlaying());
          setError(null);
        } catch (e) {
          if (e instanceof RateLimitError) wait = e.retryAfter * 1000;
          else if (e instanceof Error && e.message === "retry") wait = 500;
          else if (e instanceof Error && (e.message === "session-expired" || e.message === "not-logged-in")) {
            applyStatus("loggedOut");
            return;
          } else {
            setError(e instanceof Error ? e.message : "error");
            applyStatus("error");
            wait = 8000;
          }
        }
      }
      if (alive) timer = setTimeout(poll, wait);
    };
    poll();

    // Al volver a la pestaña, refrescar de inmediato
    const onVis = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(timer);
        poll();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [demo]);

  return { status, track, error };
}
