"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { hasClientId, login, logout } from "@/lib/spotify";
import { currentProgress, music, registerTap, STYLES, view, type VisualStyle } from "@/lib/store";
import { useNowPlaying } from "@/lib/useNowPlaying";
import { useFullscreen, useWakeLock } from "@/lib/useScreen";

const SnowScene = dynamic(() => import("@/components/SnowScene"), { ssr: false });

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export default function Home() {
  const [demo, setDemo] = useState<boolean | null>(null);
  useEffect(() => setDemo(new URLSearchParams(window.location.search).has("demo")), []);
  if (demo === null) return <main className="sky" />;
  return <Stage demo={demo} />;
}

function Stage({ demo }: { demo: boolean }) {
  const { status, track, error } = useNowPlaying(demo);
  const wake = useWakeLock();
  const fs = useFullscreen();
  const [hudVisible, setHudVisible] = useState(true);
  const [progress, setProgress] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [style, setStyle] = useState<VisualStyle>("puntos");
  const [menuOpen, setMenuOpen] = useState(false);

  // Estilo visual guardado en el dispositivo
  useEffect(() => {
    const saved = localStorage.getItem("snowbeat.style") as VisualStyle | null;
    if (saved && STYLES.some((s) => s.id === saved)) {
      view.style = saved;
      setStyle(saved);
    }
  }, []);
  const pickStyle = (id: VisualStyle) => {
    view.style = id;
    setStyle(id);
    setMenuOpen(false);
    localStorage.setItem("snowbeat.style", id);
  };
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // HUD se oculta solo tras 4 s sin tocar
  const poke = useCallback(() => {
    setHudVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setHudVisible(false), 4000);
  }, []);
  useEffect(() => {
    poke();
    window.addEventListener("pointermove", poke);
    return () => window.removeEventListener("pointermove", poke);
  }, [poke]);

  useEffect(() => {
    const id = setInterval(() => setProgress(currentProgress()), 500);
    return () => clearInterval(id);
  }, []);

  const showToast = (m: string) => {
    setToast(m);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2200);
  };

  const onStageTap = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button, a, .menu")) return;
    setMenuOpen(false);
    poke();
    const bpm = registerTap();
    if (bpm) showToast(`Ritmo fijado: ${bpm} BPM`);
  };

  const loggedOut = status === "loggedOut" && !demo;

  return (
    <main className={`sky ${hudVisible ? "" : "hide-cursor"}`} onPointerDown={onStageTap}>
      <SnowScene />

      {loggedOut ? (
        <section className="login">
          <h1>Snowbeat</h1>
          <p>Un muñeco de nieve que baila con lo que suena en tu Spotify.</p>
          {hasClientId() ? (
            <button className="btn primary" onClick={() => login()}>
              Conectar Spotify
            </button>
          ) : (
            <p className="warn">
              Falta <code>NEXT_PUBLIC_SPOTIFY_CLIENT_ID</code> en <code>.env.local</code>.
            </p>
          )}
          <a className="link" href="/?demo">
            Ver demo sin Spotify
          </a>
        </section>
      ) : (
        <>
          <header className={`hud top ${hudVisible || menuOpen ? "" : "faded"}`}>
            <span className={`chip ${wake === "active" ? "ok" : ""}`}>
              {wake === "active"
                ? "Pantalla siempre encendida"
                : wake === "unsupported"
                  ? "Desactivá el bloqueo automático"
                  : "Tocá para mantener encendida"}
            </span>
            <div className="actions">
              <div className="menu-wrap">
                <button className="btn" onClick={() => setMenuOpen((o) => !o)} aria-expanded={menuOpen}>
                  Estilo: {STYLES.find((s) => s.id === style)?.label}
                </button>
                {menuOpen && (
                  <div className="menu" role="menu">
                    {STYLES.map((s) => (
                      <button key={s.id} role="menuitemradio" aria-checked={s.id === style} className={s.id === style ? "on" : ""} onClick={() => pickStyle(s.id)}>
                        {s.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {demo ? (
                <a className="btn" href="/">
                  Salir de la demo
                </a>
              ) : (
                <button
                  className="btn"
                  onClick={() => {
                    logout();
                    location.reload();
                  }}
                >
                  Desconectar
                </button>
              )}
              {fs.supported && (
                <button className="btn primary" onClick={fs.toggle}>
                  {fs.isFs ? "Salir de pantalla completa" : "Pantalla completa"}
                </button>
              )}
            </div>
          </header>

          {track ? (
            <footer className={`hud bottom ${hudVisible ? "" : "faded"}`}>
              {track.cover && <img className="cover" src={track.cover} alt="" />}
              <div className="meta">
                <strong>{track.name}</strong>
                <span>{track.artists}</span>
                <div className="bar">
                  <i style={{ width: `${(progress / Math.max(1, track.durationMs)) * 100}%` }} />
                </div>
                <small>
                  {fmt(progress)} / {fmt(track.durationMs)}
                  {status === "paused" ? "  ·  en pausa" : ""}
                  {"  ·  "}
                  {music.tapped ? `${Math.round(music.bpm)} BPM` : "tocá 4 veces al ritmo para sincronizar"}
                </small>
              </div>
            </footer>
          ) : (
            <footer className="hud bottom idle">
              {status === "connecting" && "Conectando…"}
              {status === "idle" && "Poné una canción en Spotify y el muñeco empieza a bailar"}
              {status === "error" && `No se pudo leer Spotify (${error}). Reintentando…`}
            </footer>
          )}
        </>
      )}

      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}
