import * as THREE from "three";
import { music } from "./store";

/** Textura única con la portada actual; se actualiza sola al cambiar de canción */
function drawDefault(c: HTMLCanvasElement) {
  c.width = c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 256, 256);
  grad.addColorStop(0, "#1b2a5c");
  grad.addColorStop(1, "#7a1f3d");
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = "rgba(255,255,255,.9)";
  g.lineWidth = 8;
  g.lineCap = "round";
  g.translate(128, 128);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -80);
    g.moveTo(0, -48);
    g.lineTo(-20, -68);
    g.moveTo(0, -48);
    g.lineTo(20, -68);
    g.stroke();
  }
}

class CoverTexture {
  texture: THREE.Texture;
  private url: string | null | undefined = undefined;
  private fallback = document.createElement("canvas");

  constructor() {
    drawDefault(this.fallback);
    this.texture = new THREE.Texture(this.fallback);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  update() {
    const url = music.cover;
    if (url === this.url) return;
    this.url = url;
    if (!url) {
      this.texture.image = this.fallback;
      this.texture.needsUpdate = true;
      return;
    }
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (this.url !== url) return;
      this.texture.image = img;
      this.texture.needsUpdate = true;
    };
    img.src = url;
  }
}

let shared: CoverTexture | null = null;
export const coverTexture = () => (shared ??= new CoverTexture());
