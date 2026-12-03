"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type WakeState = "active" | "inactive" | "unsupported";

type FsDoc = Document & { webkitFullscreenElement?: Element; webkitExitFullscreen?: () => Promise<void> };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };

// Mantiene la pantalla encendida (Screen Wake Lock API) y se re-adquiere
// cada vez que la pestaña vuelve a ser visible: el navegador lo suelta solo.
export function useWakeLock() {
  const [state, setState] = useState<WakeState>("inactive");
  const lock = useRef<WakeLockSentinel | null>(null);

  const request = useCallback(async () => {
    if (!("wakeLock" in navigator)) {
      setState("unsupported");
      return;
    }
    if (lock.current && !lock.current.released) return;
    try {
      lock.current = await navigator.wakeLock.request("screen");
      setState("active");
      lock.current.addEventListener("release", () => setState("inactive"));
    } catch {
      setState("inactive"); // suele requerir un toque del usuario primero
    }
  }, []);

  useEffect(() => {
    request();
    const onVis = () => document.visibilityState === "visible" && request();
    const onTouch = () => request();
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pointerdown", onTouch);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pointerdown", onTouch);
      lock.current?.release().catch(() => {});
    };
  }, [request]);

  return state;
}

export function useFullscreen() {
  const [isFs, setIsFs] = useState(false);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    const el = document.documentElement as FsEl;
    setSupported(!!(el.requestFullscreen || el.webkitRequestFullscreen));
    const onChange = () => {
      const d = document as FsDoc;
      setIsFs(!!(d.fullscreenElement || d.webkitFullscreenElement));
    };
    document.addEventListener("fullscreenchange", onChange);
    document.addEventListener("webkitfullscreenchange", onChange);
    // Instalada como app (pantalla de inicio) ya está a pantalla completa
    if (window.matchMedia("(display-mode: fullscreen)").matches) setIsFs(true);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      document.removeEventListener("webkitfullscreenchange", onChange);
    };
  }, []);

  const toggle = useCallback(async () => {
    const d = document as FsDoc;
    const el = document.documentElement as FsEl;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) {
        await (d.exitFullscreen?.() ?? d.webkitExitFullscreen?.());
      } else {
        await (el.requestFullscreen?.({ navigationUI: "hide" }) ?? el.webkitRequestFullscreen?.());
      }
    } catch {
      /* el navegador lo rechazó */
    }
  }, []);

  return { isFs, supported, toggle };
}
