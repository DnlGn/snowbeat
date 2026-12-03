// Autenticación PKCE sin backend + lectura de lo que está sonando.
// Docs: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow

const CLIENT_ID = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? "";
const SCOPES = "user-read-currently-playing user-read-playback-state";
const TOKEN_KEY = "snowbeat.tokens";
const VERIFIER_KEY = "snowbeat.verifier";

type Tokens = { access: string; refresh: string; expiresAt: number };

export const hasClientId = () => CLIENT_ID.length > 0;
export const redirectUri = () => `${window.location.origin}/callback`;

function b64url(bytes: Uint8Array) {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomVerifier(len = 64) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const rnd = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(rnd, (v) => chars[v % chars.length]).join("");
}

export async function login() {
  const verifier = randomVerifier();
  localStorage.setItem(VERIFIER_KEY, verifier);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: b64url(new Uint8Array(digest)),
    redirect_uri: redirectUri(),
  });
  window.location.href = `https://accounts.spotify.com/authorize?${params}`;
}

function saveTokens(json: { access_token: string; refresh_token?: string; expires_in: number }) {
  const prev = readTokens();
  const t: Tokens = {
    access: json.access_token,
    refresh: json.refresh_token ?? prev?.refresh ?? "",
    expiresAt: Date.now() + (json.expires_in - 60) * 1000,
  };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(t));
  return t;
}

function readTokens(): Tokens | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as Tokens) : null;
  } catch {
    return null;
  }
}

export const isLoggedIn = () => !!readTokens()?.refresh;

export function logout() {
  localStorage.removeItem(TOKEN_KEY);
}

export async function exchangeCode(code: string) {
  const verifier = localStorage.getItem(VERIFIER_KEY) ?? "";
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri(),
      client_id: CLIENT_ID,
      code_verifier: verifier,
    }),
  });
  if (!res.ok) throw new Error(`Token ${res.status}: ${await res.text()}`);
  localStorage.removeItem(VERIFIER_KEY);
  return saveTokens(await res.json());
}

async function refresh(t: Tokens) {
  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: t.refresh,
      client_id: CLIENT_ID,
    }),
  });
  if (!res.ok) {
    logout();
    throw new Error("session-expired");
  }
  return saveTokens(await res.json());
}

async function accessToken() {
  let t = readTokens();
  if (!t) throw new Error("not-logged-in");
  if (Date.now() > t.expiresAt) t = await refresh(t);
  return t.access;
}

export type NowPlaying = {
  isPlaying: boolean;
  progressMs: number;
  track: {
    id: string;
    name: string;
    artists: string;
    album: string;
    cover: string | null;
    durationMs: number;
  } | null;
};

export class RateLimitError extends Error {
  constructor(public retryAfter: number) {
    super("rate-limited");
  }
}

export async function getNowPlaying(): Promise<NowPlaying> {
  const token = await accessToken();
  const res = await fetch("https://api.spotify.com/v1/me/player/currently-playing", {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 204) return { isPlaying: false, progressMs: 0, track: null };
  if (res.status === 401) {
    const t = readTokens();
    if (t) await refresh(t);
    throw new Error("retry");
  }
  if (res.status === 429) throw new RateLimitError(Number(res.headers.get("Retry-After") ?? 5));
  if (!res.ok) throw new Error(`api-${res.status}`);

  const j = await res.json();
  const item = j.item;
  // Podcasts/anuncios llegan sin "item" de tipo track
  if (!item || j.currently_playing_type !== "track") {
    return { isPlaying: !!j.is_playing, progressMs: j.progress_ms ?? 0, track: null };
  }
  const images: { url: string; width: number }[] = item.album?.images ?? [];
  const cover = images.sort((a, b) => a.width - b.width).find((i) => i.width >= 200)?.url ?? images[0]?.url ?? null;
  return {
    isPlaying: !!j.is_playing,
    progressMs: j.progress_ms ?? 0,
    track: {
      id: item.id,
      name: item.name,
      artists: (item.artists ?? []).map((a: { name: string }) => a.name).join(", "),
      album: item.album?.name ?? "",
      cover,
      durationMs: item.duration_ms,
    },
  };
}
