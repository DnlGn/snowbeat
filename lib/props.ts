import * as THREE from "three";
import { Dots, LightSet, makeSolid, TAU } from "./dots";
import { music } from "./store";

/* ------------------------------------------------------------------ */
/*  Constructor de objetos en coordenadas locales                     */
/* ------------------------------------------------------------------ */

const C = (hex: string) => new THREE.Color(hex);
const UP = new THREE.Vector3(0, 1, 0);

/** Agrega puntos en espacio local y los transforma/sombrea al mundo */
class Builder {
  d = new Dots();
  m = new THREE.Matrix4();
  nm = new THREE.Matrix3();
  constructor(public light: THREE.Vector3, public amb = 0.45) {}

  sizeMul = 1;
  frame(pos: THREE.Vector3, rotY: number, scale = 1) {
    this.m.compose(pos, new THREE.Quaternion().setFromAxisAngle(UP, rotY), new THREE.Vector3(scale, scale, scale));
    this.sizeMul = 1;
    this.nm.getNormalMatrix(this.m);
    return this;
  }

  add(p: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, size = 0.06, amb = this.amb) {
    const wn = n.clone().applyMatrix3(this.nm).normalize();
    const k = amb + (1 - amb) * Math.max(0, wn.dot(this.light));
    this.d.add(p.clone().applyMatrix4(this.m), c.clone().multiplyScalar(k), size * this.sizeMul);
  }

  /** paralelogramo o + u*s + v*t, con densidad por unidad² */
  rect(o: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3, density: number, color: (s: number, t: number) => THREE.Color, size = 0.06) {
    const n = new THREE.Vector3().crossVectors(u, v).normalize();
    const count = Math.max(4, Math.floor(u.length() * v.length() * density));
    for (let i = 0; i < count; i++) {
      const s = Math.random();
      const t = Math.random();
      this.add(o.clone().addScaledVector(u, s).addScaledVector(v, t), n, color(s, t), size);
    }
  }

  /** caja centrada en la base (y = 0 abajo) */
  box(c: THREE.Vector3, w: number, h: number, d: number, density: number, color: (face: string, s: number, t: number) => THREE.Color, size = 0.06, faces = "tfbkl r") {
    const x0 = c.x - w / 2, x1 = c.x + w / 2, y0 = c.y, y1 = c.y + h, z0 = c.z - d / 2, z1 = c.z + d / 2;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    if (faces.includes("t")) this.rect(V(x0, y1, z1), V(w, 0, 0), V(0, 0, -d), density, (s, t) => color("t", s, t), size);
    if (faces.includes("f")) this.rect(V(x0, y0, z1), V(w, 0, 0), V(0, h, 0), density, (s, t) => color("f", s, t), size);
    if (faces.includes("k")) this.rect(V(x1, y0, z0), V(-w, 0, 0), V(0, h, 0), density, (s, t) => color("k", s, t), size);
    if (faces.includes("l")) this.rect(V(x0, y0, z0), V(0, 0, d), V(0, h, 0), density, (s, t) => color("l", s, t), size);
    if (faces.includes("r")) this.rect(V(x1, y0, z1), V(0, 0, -d), V(0, h, 0), density, (s, t) => color("r", s, t), size);
  }

  cyl(a: THREE.Vector3, b: THREE.Vector3, r: number, count: number, color: THREE.Color | ((s: number) => THREE.Color), size = 0.05) {
    const axis = b.clone().sub(a).normalize();
    const n1 = new THREE.Vector3().crossVectors(axis, Math.abs(axis.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP).normalize();
    const n2 = new THREE.Vector3().crossVectors(axis, n1);
    for (let i = 0; i < count; i++) {
      const s = Math.random();
      const th = Math.random() * TAU;
      const n = n1.clone().multiplyScalar(Math.cos(th)).addScaledVector(n2, Math.sin(th));
      const c = typeof color === "function" ? color(s) : color;
      this.add(a.clone().lerp(b, s).addScaledVector(n, r), n, c, size);
    }
  }

  ellipsoid(c: THREE.Vector3, rx: number, ry: number, rz: number, count: number, color: (n: THREE.Vector3) => THREE.Color, size = 0.06) {
    for (let i = 0; i < count; i++) {
      const n = new THREE.Vector3().randomDirection();
      const p = new THREE.Vector3(n.x * rx, n.y * ry, n.z * rz).add(c);
      const nn = new THREE.Vector3(n.x / rx, n.y / ry, n.z / rz).normalize();
      this.add(p, nn, color(n), size);
    }
  }

  disc(c: THREE.Vector3, r: number, count: number, color: (rr: number, a: number) => THREE.Color, size = 0.05, n = UP) {
    for (let i = 0; i < count; i++) {
      const rr = Math.sqrt(Math.random()) * r;
      const a = Math.random() * TAU;
      this.add(new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr).add(c), n, color(rr / r, a), size);
    }
  }

  /** punto en mundo a partir de coordenadas locales */
  world(p: THREE.Vector3) {
    return p.clone().applyMatrix4(this.m);
  }
}

/* ------------------------------------------------------------------ */
/*  Shader de puntos con textura (portada del álbum)                   */
/* ------------------------------------------------------------------ */

const COVER_VERT = /* glsl */ `
attribute vec2 aUv;
attribute float aSize;
uniform float uPixelRatio;
uniform float uProj;
varying vec2 vUv;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (uProj / -mv.z);
  vUv = aUv;
}`;

const COVER_FRAG = /* glsl */ `
uniform sampler2D uCover;
uniform float uBright;
varying vec2 vUv;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  vec3 c = texture2D(uCover, vUv).rgb;
  gl_FragColor = vec4(c * uBright, smoothstep(0.5, 0.42, d));
}`;

function defaultCover() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, "#1b2a5c");
  grad.addColorStop(1, "#7a1f3d");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "rgba(255,255,255,.85)";
  g.lineWidth = 4;
  g.translate(64, 64);
  for (let i = 0; i < 6; i++) {
    g.rotate(Math.PI / 3);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0, -40);
    g.moveTo(0, -24);
    g.lineTo(-10, -34);
    g.moveTo(0, -24);
    g.lineTo(10, -34);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.minFilter = THREE.LinearFilter;
  return t;
}

/* ------------------------------------------------------------------ */
/*  Escenografía lateral                                               */
/* ------------------------------------------------------------------ */

export type PropsCtx = {
  scene: THREE.Scene;
  shared: { uTime: THREE.IUniform; uPixelRatio: THREE.IUniform; uProj: THREE.IUniform; uGlow: THREE.IUniform };
  lights: LightSet;
  /** posición en el suelo desde coordenadas de pantalla: sx a la derecha, sz hacia el fondo */
  scr: (sx: number, sz: number) => THREE.Vector3;
  /** giro para que el frente (+z local) mire a la cámara */
  faceCam: number;
};

export type PropsHandle = {
  glows: { pos: THREE.Vector3; strength: number }[];
  update: (dt: number, t: number, env: number, playing: number) => void;
};

export function buildProps(ctx: PropsCtx): PropsHandle {
  const { scene, shared, lights, scr, faceCam } = ctx;
  const light = new THREE.Vector3(Math.sin(faceCam) * 0.55 - 0.3, 0.75, Math.cos(faceCam) * 0.55).normalize();
  const glows: PropsHandle["glows"] = [];
  const solid = new Builder(light);
  Dots.k = 1;

  /* ---------- Casita de jengibre ---------- */
  {
    const pos = scr(-10.0, 4.6);
    const b = solid.frame(pos, faceCam + 0.35);
    const ginger = C("#b86e34");
    const gingerD = C("#9a5726");
    const icing = C("#fff8f0");
    const w = 2.6, d = 2.2, h = 1.6;
    // paredes con ventanas y puerta
    const front = (s: number, t: number) => {
      const x = (s - 0.5) * w;
      const y = t * h;
      const inWin = (Math.abs(Math.abs(x) - 0.78) < 0.26 && y > 0.7 && y < 1.2);
      const winFrame = (Math.abs(Math.abs(x) - 0.78) < 0.32 && y > 0.64 && y < 1.26);
      const door = Math.abs(x) < 0.28 && y < 1.0;
      const doorFrame = Math.abs(x) < 0.34 && y < 1.06;
      if (inWin) return C("#ffd27a");
      if (door) return C("#6b3a1e");
      if (winFrame || doorFrame) return icing;
      return Math.random() < 0.15 ? gingerD : ginger;
    };
    b.box(new THREE.Vector3(0, 0, 0), w, h, d, 420, (f, s, t) => (f === "f" ? front(s, t) : f === "l" || f === "r" ? (Math.abs(s - 0.5) < 0.16 && t > 0.45 && t < 0.75 ? C("#ffd27a") : ginger) : ginger), 0.06, "fklr");
    // hastiales triangulares
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 500; i++) {
        const z = (Math.random() - 0.5) * d;
        const top = h + 1.1 * (1 - Math.abs(z) / (d / 2));
        const y = h + Math.random() * (top - h);
        b.add(new THREE.Vector3((sx * w) / 2, y, z), new THREE.Vector3(sx, 0, 0), Math.random() < 0.15 ? gingerD : ginger);
      }
    }
    // techo nevado con caramelos
    for (const sz of [-1, 1]) {
      const n = new THREE.Vector3(0, d / 2 + 0.25, sz * 1.1).normalize();
      for (let i = 0; i < 1800; i++) {
        const s = Math.random();
        const x = (Math.random() - 0.5) * (w + 0.4);
        const z = sz * (s * (d / 2 + 0.25));
        const y = h + 1.1 - s * 1.18;
        const drip = s > 0.94 && Math.sin(x * 14) > 0.2;
        b.add(new THREE.Vector3(x, drip ? y - 0.08 : y + 0.04, z), n, s > 0.9 ? icing : C("#f4f6ff"), 0.065);
      }
      for (let k = 0; k < 9; k++) {
        const x = (k / 8 - 0.5) * w;
        const s = 0.35 + (k % 3) * 0.2;
        const cc = [C("#e2333f"), C("#2fa35f"), C("#f2b632"), C("#c94fa0")][k % 4];
        b.ellipsoid(new THREE.Vector3(x, h + 1.1 - s * 1.18 + 0.12, sz * s * (d / 2 + 0.25)), 0.11, 0.09, 0.11, 70, () => cc, 0.045);
      }
    }
    // glaseado en las esquinas
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      b.cyl(new THREE.Vector3((x * w) / 2, 0, (z * d) / 2), new THREE.Vector3((x * w) / 2, h, (z * d) / 2), 0.06, 120, icing, 0.05);
    }
    // chimenea
    b.box(new THREE.Vector3(0.7, h + 0.4, -0.45), 0.42, 0.95, 0.42, 420, (f) => (f === "t" ? icing : ginger), 0.06);
    // ventanas encendidas y luces en el alero del frente
    for (const sx of [-1, 1]) {
      const wp = b.world(new THREE.Vector3(sx * 0.78, 0.95, d / 2 + 0.06));
      lights.add(wp, 2.2, 3, -1, 0.45);
      glows.push({ pos: wp.clone().setY(0), strength: 0.5 });
    }
    for (let i = 0; i <= 22; i++) {
      const x = (i / 22 - 0.5) * (w + 0.3);
      const p = b.world(new THREE.Vector3(x, h - 0.02 - 0.05 * Math.abs(Math.sin(i * 1.3)), d / 2 + 0.28));
      lights.chase(p, 0.55, 6 + (i % 4));
    }
  }

  /* ---------- Pinos pequeños con luces ---------- */
  const pine = (pos: THREE.Vector3, s: number) => {
    const b = solid.frame(pos, Math.random() * TAU);
    const greens = [C("#2e9e60"), C("#22834f"), C("#3fb672")];
    b.cyl(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.5 * s, 0), 0.14 * s, 60, C("#7a5030"), 0.06);
    for (let tier = 0; tier < 3; tier++) {
      const y0 = (0.4 + tier * 0.8) * s;
      const h = 1.4 * s;
      const R = (1.25 - tier * 0.32) * s;
      const n = Math.floor(1700 * s * s * (1 - tier * 0.22));
      for (let i = 0; i < n; i++) {
        const t = Math.sqrt(Math.random());
        const a = Math.random() * TAU;
        const r = R * t * (0.9 + Math.random() * 0.1);
        const nrm = new THREE.Vector3(Math.cos(a), R / h, Math.sin(a)).normalize();
        const snowy = t > 0.85 && Math.random() < 0.35;
        b.add(new THREE.Vector3(Math.cos(a) * r, y0 + h * (1 - t), Math.sin(a) * r), nrm, snowy ? C("#e8f0ff") : greens[i % 3], 0.07, 0.35);
      }
    }
    const top = (0.4 + 1.6 + 1.4) * s;
    const nL = Math.floor(30 * s);
    for (let i = 0; i < nL; i++) {
      const u = i / nL;
      const y = 0.5 * s + u * (top - 0.75 * s);
      const rr = 1.22 * s * (1 - u) + 0.1;
      const a = u * TAU * 3 + pos.x;
      lights.chase(b.world(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr)), 0.75, [6, 7, 8, 9, 3][i % 5]);
    }
    lights.add(b.world(new THREE.Vector3(0, top + 0.08, 0)), 1.6, 4, -2, 0.8);
  };
  ([
    [-13.2, 0.8, 1.0], [-12.6, 8.2, 1.3], [-6.8, 8.8, 1.1],
    [13.4, 7.8, 1.3], [6.4, 9.4, 1.1], [14.2, -3.0, 0.85],
    [-2.6, 11.0, 1.2], [2.6, 12.0, 1.45], [-15.5, 4.5, 1.1], [16, 2.5, 1.0],
    [-10.2, -6.0, 0.8], [10.4, -6.4, 0.85], [-1.2, -8.0, 0.55], [4.6, -8.4, 0.6],
  ] as const).forEach(([x, z, s]) => pine(scr(x, z), s));

  /* ---------- Farolas ---------- */
  const lamp = (pos: THREE.Vector3) => {
    const b = solid.frame(pos, faceCam);
    const iron = C("#66708a");
    b.cyl(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.35, 0), 0.18, 160, iron, 0.06);
    b.cyl(new THREE.Vector3(0, 0.35, 0), new THREE.Vector3(0, 3.0, 0), 0.085, 700, iron, 0.055);
    // farol (cristal encendido, sin sombreado)
    for (let i = 0; i < 700; i++) {
      const a = Math.random() * TAU;
      const y = 3.0 + Math.random() * 0.55;
      const r = 0.21;
      const q = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
      b.add(new THREE.Vector3((Math.cos(a) / q) * r, y, (Math.sin(a) / q) * r), UP, C("#ffe8b0"), 0.05, 1);
    }
    b.box(new THREE.Vector3(0, 3.55, 0), 0.56, 0.08, 0.56, 900, () => iron, 0.05);
    b.ellipsoid(new THREE.Vector3(0, 3.66, 0), 0.3, 0.08, 0.3, 120, () => C("#f4f8ff"), 0.05);
    const lp = b.world(new THREE.Vector3(0, 3.28, 0));
    lights.add(lp, 2.2, 3, -1, 1);
    lights.add(lp, 10, 3, -1, 0.32);
    glows.push({ pos: lp.clone().setY(0), strength: 1 });
  };
  lamp(scr(6.9, -3.0));
  lamp(scr(12.6, 0.4));
  lamp(scr(-12.4, -2.4));

  /* ---------- Banca ---------- */
  {
    const b = solid.frame(scr(9.6, -1.1), faceCam - 0.15);
    const wood = C("#9a6a3e");
    const iron = C("#2f3442");
    for (let k = 0; k < 3; k++) {
      b.box(new THREE.Vector3(0, 0.55, -0.18 + k * 0.17), 2.0, 0.05, 0.13, 900, (f, s) => (f === "t" && s > 0.02 ? C("#f2f6ff") : wood), 0.05, "tf");
    }
    for (let k = 0; k < 2; k++) {
      b.box(new THREE.Vector3(0, 0.78 + k * 0.2, -0.3), 2.0, 0.13, 0.05, 900, () => wood, 0.05, "tf");
    }
    for (const sx of [-0.85, 0.85]) {
      b.cyl(new THREE.Vector3(sx, 0, 0.18), new THREE.Vector3(sx, 0.55, 0.15), 0.04, 70, iron, 0.045);
      b.cyl(new THREE.Vector3(sx, 0, -0.25), new THREE.Vector3(sx, 1.1, -0.33), 0.04, 110, iron, 0.045);
    }
  }

  /* ---------- Trineo con renos ---------- */
  const deerHeads: THREE.Group[] = [];
  {
    const base = scr(11.0, 5.4);
    const rot = faceCam; // de lado a la cámara: el largo va en x local
    const b = solid.frame(base, rot);
    const red = C("#c8202b");
    const gold = C("#e7b546");
    const L = 2.4;
    const top = (x: number) => (x > -0.4 ? 1.15 : 1.15 - (-0.4 - x) * 0.55);
    // paneles laterales con borde dorado
    for (const sz of [-0.55, 0.55]) {
      for (let i = 0; i < 1600; i++) {
        const x = (Math.random() - 0.5) * L + 0.2;
        const yTop = top(x);
        const y = 0.38 + Math.random() * (yTop - 0.38);
        const edge = yTop - y < 0.07;
        b.add(new THREE.Vector3(x, y, sz), new THREE.Vector3(0, 0, Math.sign(sz)), edge ? gold : red, 0.06);
      }
      // patines con rizo al frente
      for (let i = 0; i < 260; i++) {
        const u = Math.random();
        let p: THREE.Vector3;
        if (u < 0.75) p = new THREE.Vector3(-1.0 + u / 0.75 * 2.4, 0.06, sz);
        else {
          const a = ((u - 0.75) / 0.25) * Math.PI * 1.3;
          p = new THREE.Vector3(-1.0 - Math.sin(a) * 0.3, 0.36 - Math.cos(a) * 0.3, sz);
        }
        b.add(p, UP, gold, 0.055);
      }
      for (const x of [-0.5, 0.9]) b.cyl(new THREE.Vector3(x, 0.06, sz), new THREE.Vector3(x, 0.4, sz), 0.03, 30, gold, 0.045);
    }
    // frente, respaldo y piso
    b.rect(new THREE.Vector3(1.4, 0.38, 0.55), new THREE.Vector3(0, 0, -1.1), new THREE.Vector3(0, 0.95, 0), 500, () => red, 0.06);
    b.rect(new THREE.Vector3(-1.0, 0.38, 0.55), new THREE.Vector3(0, 0, -1.1), new THREE.Vector3(0, 0.45, 0), 500, () => red, 0.06);
    // regalos dentro
    const giftC = [["#2f8fe0", "#ffffff"], ["#2fa35f", "#ffe3a3"], ["#e6b23a", "#d63a3a"]];
    giftC.forEach(([bx, rb], i) => {
      const gw = 0.55 - i * 0.06;
      const c = new THREE.Vector3(0.6 - i * 0.55, 0.42, (i % 2 ? -0.15 : 0.12));
      b.box(c, gw, 0.75 + (i % 2) * 0.2, gw, 500, (_f, s) => (Math.abs(s - 0.5) < 0.1 ? C(rb) : C(bx)), 0.055, "tfklr");
    });
    // renos
    const brown = C("#8a5a36");
    const belly = C("#c9a27a");
    const antler = C("#d8c3a0");
    for (const [i, dz] of [[0, -0.45], [1, 0.45]] as const) {
      const dx = -2.7 - i * 0.15;
      const db = new Builder(light);
      db.frame(b.world(new THREE.Vector3(dx, 0, dz)), rot);
      db.ellipsoid(new THREE.Vector3(0, 1.05, 0), 0.75, 0.38, 0.32, 1400, (n) => (n.y < -0.4 ? belly : brown), 0.06);
      for (const [lx, lz] of [[-0.5, -0.15], [-0.5, 0.15], [0.5, -0.15], [0.5, 0.15]]) {
        db.cyl(new THREE.Vector3(lx, 0, lz), new THREE.Vector3(lx * 0.9, 0.9, lz), 0.065, 140, (s) => (s < 0.1 ? C("#3a2618") : brown), 0.05);
      }
      db.ellipsoid(new THREE.Vector3(0.78, 1.25, 0), 0.12, 0.12, 0.1, 60, () => C("#f4f0ea"), 0.05); // cola
      db.cyl(new THREE.Vector3(-0.55, 1.15, 0), new THREE.Vector3(-0.85, 1.65, 0), 0.17, 300, brown, 0.055); // cuello
      // collar con cascabeles
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * TAU;
        lights.add(db.world(new THREE.Vector3(-0.62 + Math.cos(a) * 0.04, 1.25, Math.sin(a) * 0.2)), 0.5, 5, -1, 1);
      }
      scene.add(makeSolid(db.d, shared, {}).pts);

      // cabeza (grupo aparte para que cabecee al ritmo)
      const head = new THREE.Group();
      head.position.copy(db.world(new THREE.Vector3(-0.85, 1.65, 0)));
      head.rotation.y = rot;
      const hb = new Builder(light);
      hb.frame(new THREE.Vector3(0, 0, 0), 0);
      hb.ellipsoid(new THREE.Vector3(-0.12, 0.1, 0), 0.24, 0.17, 0.16, 450, () => brown, 0.05);
      hb.ellipsoid(new THREE.Vector3(-0.36, 0.03, 0), 0.13, 0.1, 0.11, 200, () => belly, 0.05);
      hb.ellipsoid(new THREE.Vector3(-0.48, 0.05, 0), 0.04, 0.04, 0.045, 40, () => C("#2a1a12"), 0.045);
      for (const sz of [-1, 1]) {
        hb.ellipsoid(new THREE.Vector3(-0.2, 0.17, sz * 0.13), 0.03, 0.03, 0.03, 20, () => C("#111"), 0.04); // ojo
        hb.ellipsoid(new THREE.Vector3(0.0, 0.24, sz * 0.17), 0.09, 0.04, 0.05, 60, () => brown, 0.045); // oreja
        // astas
        const base = new THREE.Vector3(-0.05, 0.25, sz * 0.08);
        const tip = new THREE.Vector3(0.1, 0.75, sz * 0.32);
        hb.cyl(base, tip, 0.025, 110, antler, 0.04);
        hb.cyl(base.clone().lerp(tip, 0.4), new THREE.Vector3(-0.15, 0.6, sz * 0.25), 0.02, 50, antler, 0.035);
        hb.cyl(base.clone().lerp(tip, 0.7), new THREE.Vector3(0.28, 0.72, sz * 0.3), 0.02, 50, antler, 0.035);
      }
      const hp = makeSolid(hb.d, shared, {}).pts;
      head.add(hp);
      scene.add(head);
      deerHeads.push(head);

      // riendas
      for (let k = 0; k < 120; k++) {
        const u = Math.random();
        const p = new THREE.Vector3(-0.6, 1.25, 0).lerp(new THREE.Vector3(2.0, 0.9, -dz * 0.8), u);
        p.y -= Math.sin(u * Math.PI) * 0.15;
        solid.d.add(db.world(p), C("#b0202a"), 0.035);
      }
    }
  }

  /* ---------- Tocadiscos con la portada ---------- */
  const coverU = {
    uPixelRatio: shared.uPixelRatio,
    uProj: shared.uProj,
    uCover: { value: defaultCover() as THREE.Texture },
    uBright: { value: 1 },
  };
  const coverMat = new THREE.ShaderMaterial({ vertexShader: COVER_VERT, fragmentShader: COVER_FRAG, uniforms: coverU, transparent: true, depthWrite: true });
  const coverPoints = (pos: number[], uv: number[], size: number[]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("aUv", new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute("aSize", new THREE.Float32BufferAttribute(size, 1));
    const p = new THREE.Points(g, coverMat);
    p.frustumCulled = false;
    return p;
  };

  const ttPos = scr(-6.4, -3.4);
  const ttRot = faceCam + 0.25;
  const vinyl = new THREE.Group();
  const arm = new THREE.Group();
  {
    const TS = 1.6;
    const b = solid.frame(ttPos, ttRot, TS);
    b.sizeMul = 1.35;
    const wood = C("#a06b3d");
    const walnut = C("#5a3a24");
    // mesita
    b.box(new THREE.Vector3(0, 0.92, 0), 2.0, 0.08, 1.3, 900, () => wood, 0.05, "tfklr");
    for (const [x, z] of [[-0.88, -0.55], [0.88, -0.55], [-0.88, 0.55], [0.88, 0.55]]) {
      b.cyl(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, 0.92, z), 0.05, 110, wood, 0.045);
    }
    // nieve en la mesa
    for (let i = 0; i < 180; i++) {
      const x = (Math.random() - 0.5) * 2.0;
      const z = (Math.random() - 0.5) * 1.3;
      if (Math.abs(x) < 0.75 && Math.abs(z) < 0.55) continue;
      b.add(new THREE.Vector3(x, 1.02, z), UP, C("#f2f6ff"), 0.05);
    }
    // mueble del tocadiscos
    b.box(new THREE.Vector3(0, 1.0, 0), 1.5, 0.28, 1.1, 1100, (f) => (f === "t" ? C("#2a1e18") : walnut), 0.045, "tfklr");
    // perillas
    for (const x of [0.5, 0.62]) b.ellipsoid(new THREE.Vector3(x, 1.29, 0.42), 0.035, 0.02, 0.035, 30, () => C("#d8dde6"), 0.035);
    // plato plateado
    b.disc(new THREE.Vector3(-0.15, 1.29, 0), 0.5, 600, () => C("#9aa1ad"), 0.04);
    // luz piloto
    lights.add(b.world(new THREE.Vector3(0.62, 1.15, 0.56)), 0.35, 6, -1, 1);

    // vinilo (gira): surcos y etiqueta con la portada
    vinyl.position.copy(b.world(new THREE.Vector3(-0.15, 1.31, 0)));
    vinyl.rotation.y = ttRot;
    vinyl.scale.setScalar(TS);
    const vb = new Builder(light, 0.6);
    vb.frame(new THREE.Vector3(), 0);
    vb.sizeMul = 1.35;
    for (let i = 0; i < 2600; i++) {
      const rr = 0.2 + Math.sqrt(Math.random()) * 0.28;
      const a = Math.random() * TAU;
      // surcos: brillo que varía con el radio y un reflejo diagonal
      const sheen = 0.09 + 0.05 * Math.sin(rr * 160) + 0.12 * Math.max(0, Math.cos(a * 2)) ** 6;
      vb.add(new THREE.Vector3(Math.cos(a) * rr, 0, Math.sin(a) * rr), UP, new THREE.Color(sheen, sheen, sheen * 1.1), 0.035, 1);
    }
    vinyl.add(makeSolid(vb.d, shared, {}).pts);
    const lp: number[] = [], lu: number[] = [], ls: number[] = [];
    for (let i = 0; i < 900; i++) {
      const rr = Math.sqrt(Math.random()) * 0.19;
      const a = Math.random() * TAU;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      lp.push(x, 0.004, z);
      lu.push(0.5 + x / 0.38, 0.5 - z / 0.38);
      ls.push(0.04);
    }
    vinyl.add(coverPoints(lp, lu, ls));
    scene.add(vinyl);

    // brazo de la aguja (pivota en la esquina trasera derecha)
    arm.position.copy(b.world(new THREE.Vector3(0.5, 1.3, -0.35)));
    arm.rotation.y = ttRot;
    arm.scale.setScalar(TS);
    const ab = new Builder(light, 0.6);
    ab.frame(new THREE.Vector3(), 0);
    ab.sizeMul = 1.4;
    ab.cyl(new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0, 0.1, 0), 0.06, 80, C("#c9ced8"), 0.035);
    ab.cyl(new THREE.Vector3(0, 0.1, 0), new THREE.Vector3(-0.12, 0.1, 0.6), 0.015, 140, C("#e2e6ee"), 0.03);
    ab.cyl(new THREE.Vector3(-0.12, 0.1, 0.6), new THREE.Vector3(-0.2, 0.06, 0.7), 0.025, 40, C("#2a2a30"), 0.03);
    const armInner = new THREE.Group();
    armInner.add(makeSolid(ab.d, shared, {}).pts);
    arm.add(armInner);
    scene.add(arm);
    (arm.userData as { inner: THREE.Group }).inner = armInner;

    // funda del disco con la portada, apoyada junto a la mesa
    const fp: number[] = [], fu: number[] = [], fs: number[] = [];
    const sleeve = new THREE.Group();
    sleeve.position.copy(b.world(new THREE.Vector3(-1.75, 0, 0.3)));
    sleeve.rotation.set(-0.08, ttRot + 0.2, 0, "YXZ");
    const S = 1.6;
    const N = 96;
    for (let iy = 0; iy < N; iy++) {
      for (let ix = 0; ix < N; ix++) {
        const u = (ix + 0.5 + (Math.random() - 0.5) * 0.3) / N;
        const v = (iy + 0.5 + (Math.random() - 0.5) * 0.3) / N;
        fp.push((u - 0.5) * S, v * S, 0);
        fu.push(u, v);
        fs.push((S / N) * 1.4);
      }
    }
    sleeve.add(coverPoints(fp, fu, fs));
    // canto y dorso blanco
    const sb = new Builder(light);
    sb.frame(new THREE.Vector3(), 0);
    sb.rect(new THREE.Vector3(-S / 2, 0, -0.03), new THREE.Vector3(S, 0, 0), new THREE.Vector3(0, S, 0), 400, () => C("#e9e4da"), 0.05);
    sleeve.add(makeSolid(sb.d, shared, {}).pts);
    scene.add(sleeve);
    glows.push({ pos: ttPos.clone(), strength: 0.35 });
  }

  scene.add(makeSolid(solid.d, shared, {}).pts);

  // Carga de la portada cuando cambia la canción
  const loader = new THREE.TextureLoader();
  loader.setCrossOrigin("anonymous");
  let coverUrl: string | null = null;
  let spin = 0;
  let armAngle = 0;

  return {
    glows,
    update: (dt, t, env, playing) => {
      const url = music.cover;
      if (url !== coverUrl) {
        coverUrl = url;
        if (url) {
          loader.load(url, (tex) => {
            if (coverUrl !== url) return tex.dispose();
            tex.minFilter = THREE.LinearFilter;
            tex.generateMipmaps = false;
            const old = coverU.uCover.value;
            coverU.uCover.value = tex;
            if (old) old.dispose();
          });
        } else {
          coverU.uCover.value = defaultCover();
        }
      }
      // 33⅓ rpm al sonar, se detiene suave en pausa
      spin += dt * playing * 3.49;
      vinyl.rotation.y = ctx.faceCam + 0.25 + spin;
      const targetArm = playing > 0.5 ? -0.42 : 0;
      armAngle += (targetArm - armAngle) * (1 - Math.exp(-dt * 2));
      ((arm.userData as { inner: THREE.Group }).inner).rotation.y = armAngle;
      // renos cabeceando
      deerHeads.forEach((h, i) => {
        h.rotation.z = 0.04 * Math.sin(t * 0.8 + i) - 0.16 * env * playing * (i ? 1 : 0.8);
      });
      coverU.uBright.value = 0.85 + 0.25 * env * playing;
    },
  };
}
