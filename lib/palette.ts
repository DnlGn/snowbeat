import { DEFAULT_PALETTE, type Palette, type RGB } from "./store";

function rgbToHsl([r, g, b]: RGB): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): RGB {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

// Asegura que el color se vea como luz sobre fondo oscuro
function vivid(c: RGB): RGB {
  const [h, s, l] = rgbToHsl(c);
  return hslToRgb(h, Math.max(s, 0.55), Math.min(Math.max(l, 0.5), 0.68));
}

function hueDist(a: number, b: number) {
  const d = Math.abs(a - b);
  return Math.min(d, 1 - d);
}

export async function paletteFromImage(url: string): Promise<Palette> {
  const img = new Image();
  img.crossOrigin = "anonymous";
  img.src = url;
  try {
    await img.decode();
  } catch {
    return DEFAULT_PALETTE;
  }
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return DEFAULT_PALETTE;
  ctx.drawImage(img, 0, 0, size, size);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, size, size).data;
  } catch {
    return DEFAULT_PALETTE; // CORS
  }

  // Histograma por tono (24 cubetas), ponderado por saturación
  const bins = Array.from({ length: 24 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let satSum = 0;
  let lumSum = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const c: RGB = [data[i] / 255, data[i + 1] / 255, data[i + 2] / 255];
    const [h, s, l] = rgbToHsl(c);
    satSum += s;
    lumSum += l;
    if (l < 0.08 || l > 0.95) continue;
    const w = s * s + 0.02;
    const bin = bins[Math.floor(h * 24) % 24];
    bin.w += w;
    bin.r += c[0] * w;
    bin.g += c[1] * w;
    bin.b += c[2] * w;
  }

  const ranked = bins
    .map((b, i) => ({ ...b, hue: i / 24 }))
    .filter((b) => b.w > 0)
    .sort((a, b) => b.w - a.w);

  const avg = (b: (typeof ranked)[number]): RGB => [b.r / b.w, b.g / b.w, b.b / b.w];
  const saturation = satSum / n;
  const brightness = lumSum / n;

  if (ranked.length === 0 || saturation < 0.06) {
    // Portada en blanco y negro: paleta navideña clásica con la luz de la portada
    return { ...DEFAULT_PALETTE, saturation, brightness };
  }

  const first = ranked[0];
  const second = ranked.find((b) => hueDist(b.hue, first.hue) > 0.12) ?? first;
  const third = ranked.find((b) => hueDist(b.hue, first.hue) > 0.12 && hueDist(b.hue, second.hue) > 0.12) ?? second;

  return {
    primary: vivid(avg(first)),
    secondary: vivid(avg(second)),
    accent: vivid(avg(third)),
    saturation,
    brightness,
  };
}
