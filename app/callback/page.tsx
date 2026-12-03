"use client";

import { useEffect, useRef, useState } from "react";
import { exchangeCode } from "@/lib/spotify";

export default function Callback() {
  const [msg, setMsg] = useState("Conectando con Spotify…");
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return; // evita doble intercambio en StrictMode
    done.current = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const err = params.get("error");
    if (err || !code) {
      setMsg(`Spotify no autorizó el acceso (${err ?? "sin código"}).`);
      return;
    }
    exchangeCode(code)
      .then(() => window.location.replace("/"))
      .catch((e) => setMsg(`No se pudo conectar: ${e.message}`));
  }, []);

  return (
    <main className="sky center">
      <p className="callback">{msg}</p>
      {msg.startsWith("No") || msg.startsWith("Spotify") ? (
        <a className="btn" href="/">Volver</a>
      ) : null}
    </main>
  );
}
