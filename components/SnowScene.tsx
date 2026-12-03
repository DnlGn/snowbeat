"use client";

import { useEffect, useRef } from "react";
import { createScene } from "@/lib/scene";

export default function SnowScene() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sky = el.parentElement!;
    const handle = createScene(el, (top, bottom) => {
      sky.style.setProperty("--sky-top", top);
      sky.style.setProperty("--sky-bottom", bottom);
    });
    return () => handle.dispose();
  }, []);

  return <div ref={ref} className="scene" />;
}
