import * as THREE from "three";
import { currentBeat, currentProgress, hashString, music, type RGB } from "./store";

// Colores tal cual (sin conversión lineal) para que coincidan con los hex
THREE.ColorManagement.enabled = false;

/* ------------------------------------------------------------------ */
/*  Shaders                                                            */
/* ------------------------------------------------------------------ */

// Puntos "sólidos" (muñeco, árboles, suelo) con efecto de dispersión
const SOLID_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute vec3 aRand;
uniform float uTime;
uniform float uScatter;
uniform float uPixelRatio;
uniform float uTwinkle;
uniform vec3 uTint;
uniform float uTintAmount;
uniform float uGlow;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = fract(sin(dot(aRand.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 p = position;
  float s = uScatter;
  if (s > 0.001) {
    vec3 dir = normalize(aRand + vec3(0.0001));
    p += dir * s * (1.2 + 3.2 * r);
    float ang = s * (1.5 + 3.0 * r);
    float c = cos(ang), sn = sin(ang);
    p.xz = vec2(c * p.x - sn * p.z, sn * p.x + c * p.z);
    p.y += s * s * 1.8 * r;
  }
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float tw = 1.0 + uTwinkle * 0.5 * sin(uTime * (1.5 + 3.0 * r) + aRand.y * 30.0);
  gl_PointSize = aSize * tw * uPixelRatio * (300.0 / -mv.z) * (1.0 + uGlow * 0.3);
  vec3 tinted = aColor * mix(vec3(1.0), uTint, uTintAmount);
  vColor = tinted * (1.0 + uGlow * 0.35);
  vAlpha = 1.0 - s * 0.55;
}`;

const SOLID_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  float a = smoothstep(0.5, 0.34, d);
  if (a < 0.05) discard;
  gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);
}`;

// Luces (guirnaldas, estrellas, luna): aditivas, con brillo
const LIGHT_VERT = /* glsl */ `
attribute float aSize;
attribute float aPal;
attribute float aIdx;
attribute vec3 aRand;
uniform float uTime;
uniform float uPixelRatio;
uniform vec3 uP0;
uniform vec3 uP1;
uniform vec3 uP2;
uniform vec3 uWarm;
uniform float uBeatIndex;
uniform float uBeatFrac;
uniform float uPlaying;
uniform float uTwinkle;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  vec3 col = aPal < 0.5 ? uP0 : aPal < 1.5 ? uP1 : aPal < 2.5 ? uP2 : uWarm;
  float tw = 0.65 + uTwinkle * 0.35 * sin(uTime * (1.0 + aRand.x * 2.0) + aRand.y * 40.0);
  // Persecución de luces al ritmo
  float chase = mod(aIdx - uBeatIndex, 3.0) < 0.5 ? exp(-uBeatFrac * 4.0) * uPlaying : 0.0;
  float b = tw + chase * 1.2;
  gl_PointSize = aSize * uPixelRatio * (300.0 / -mv.z) * (0.8 + chase * 0.7);
  vColor = col * b;
  vAlpha = clamp(b, 0.0, 1.0);
}`;

const LIGHT_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float core = smoothstep(0.45, 0.0, d);
  float halo = pow(1.0 - d, 2.2) * 0.6;
  gl_FragColor = vec4(vColor * (core + halo), (core + halo) * vAlpha);
}`;

// Suelo con onda expansiva en cada beat
const GROUND_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
uniform float uPixelRatio;
uniform float uRippleR;
uniform float uRippleAmp;
uniform vec3 uRippleColor;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec3 p = position;
  float r = length(p.xz);
  float wave = uRippleAmp * exp(-pow((r - uRippleR) * 1.6, 2.0));
  p.y += wave * 0.22;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (300.0 / -mv.z) * (1.0 + wave * 0.9);
  vColor = mix(aColor, uRippleColor * 1.4, clamp(wave, 0.0, 1.0));
  vAlpha = smoothstep(17.0, 7.0, r);
}`;

// Nieve que cae
const SNOW_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aRand;
uniform float uTime;
uniform float uFall;
uniform float uWind;
uniform float uPixelRatio;
varying float vAlpha;
void main() {
  vec3 p = position;
  float sp = 0.55 + 0.9 * aRand.x;
  p.y = mod(p.y - uFall * sp, 15.0) - 0.5;
  p.x += sin(uTime * (0.4 + aRand.y) + aRand.z * 20.0) * 0.35 + uWind * (15.0 - p.y) * 0.06;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uPixelRatio * (300.0 / -mv.z);
  vAlpha = smoothstep(-0.5, 1.0, p.y) * smoothstep(14.5, 12.0, p.y);
}`;

const SNOW_FRAG = /* glsl */ `
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float a = pow(1.0 - d, 1.6);
  gl_FragColor = vec4(vec3(0.92, 0.96, 1.0) * a, a * vAlpha * 0.9);
}`;

/* ------------------------------------------------------------------ */
/*  Construcción de nubes de puntos                                    */
/* ------------------------------------------------------------------ */

const LIGHT_DIR = new THREE.Vector3(-0.5, 0.7, 0.6).normalize();
const tmpV = new THREE.Vector3();

class Dots {
  pos: number[] = [];
  col: number[] = [];
  size: number[] = [];
  rand: number[] = [];

  add(p: THREE.Vector3, c: THREE.Color, s: number) {
    this.pos.push(p.x, p.y, p.z);
    this.col.push(c.r, c.g, c.b);
    this.size.push(s);
    // dirección aleatoria en la esfera (para dispersión y parpadeo)
    const u = Math.random() * 2 - 1;
    const a = Math.random() * Math.PI * 2;
    const k = Math.sqrt(1 - u * u);
    this.rand.push(Math.cos(a) * k, u, Math.sin(a) * k);
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("aColor", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("aSize", new THREE.Float32BufferAttribute(this.size, 1));
    g.setAttribute("aRand", new THREE.Float32BufferAttribute(this.rand, 3));
    return g;
  }
}

// Sombreado horneado: la cara iluminada brilla más, da volumen a los puntos
function shade(base: THREE.Color, normal: THREE.Vector3, amb = 0.42) {
  const k = amb + (1 - amb) * Math.max(0, normal.dot(LIGHT_DIR));
  return base.clone().multiplyScalar(k);
}

function sphere(d: Dots, center: THREE.Vector3, r: number, n: number, base: THREE.Color, size: number, vary = 0.08) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = golden * i;
    const nrm = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const rr = r * (1 - Math.random() * 0.05);
    const c = base.clone().offsetHSL(0, 0, (Math.random() - 0.5) * vary);
    d.add(tmpV.copy(nrm).multiplyScalar(rr).add(center), shade(c, nrm), size * (0.8 + Math.random() * 0.45));
  }
}

function blob(d: Dots, center: THREE.Vector3, r: number, n: number, c: THREE.Color, size: number) {
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(r * Math.cbrt(Math.random()));
    d.add(v.add(center), c, size);
  }
}

function makeSolid(d: Dots, shared: Record<string, THREE.IUniform>, opts: { tint?: boolean; twinkle?: number; scatter?: THREE.IUniform } = {}) {
  const uniforms = {
    uTime: shared.uTime,
    uPixelRatio: shared.uPixelRatio,
    uGlow: shared.uGlow,
    uScatter: opts.scatter ?? { value: 0 },
    uTwinkle: { value: opts.twinkle ?? 0 },
    uTint: { value: new THREE.Color(1, 1, 1) },
    uTintAmount: { value: opts.tint ? 1 : 0 },
    uOpacity: { value: 1 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader: SOLID_VERT,
    fragmentShader: SOLID_FRAG,
    uniforms,
    transparent: true,
    depthWrite: true,
  });
  const pts = new THREE.Points(d.geometry(), mat);
  pts.frustumCulled = false;
  return { pts, uniforms };
}

/* ------------------------------------------------------------------ */
/*  Poses de baile                                                     */
/* ------------------------------------------------------------------ */

type Pose = {
  x: number; y: number; rotY: number; rotZ: number; sq: number;
  torsoX: number; torsoY: number; torsoZ: number;
  headX: number; headY: number; headZ: number;
  armL: number; armR: number; armLy: number; armRy: number; hat: number;
};

const ZERO: Pose = { x: 0, y: 0, rotY: 0, rotZ: 0, sq: 0, torsoX: 0, torsoY: 0, torsoZ: 0, headX: 0, headY: 0, headZ: 0, armL: 0.25, armR: 0.25, armLy: 0, armRy: 0, hat: 0 };
const KEYS = Object.keys(ZERO) as (keyof Pose)[];

function mixPose(a: Pose, b: Pose, t: number): Pose {
  const o = { ...a };
  for (const k of KEYS) o[k] = a[k] + (b[k] - a[k]) * t;
  return o;
}

const TAU = Math.PI * 2;
export const STYLE_NAMES = ["Balanceo", "Rebote", "Cabeceo", "Giro", "Saludo", "Twist"];

function dancePose(style: number, b: number, e: number): Pose {
  const ph = b * TAU;
  const pulse = Math.exp(-(b - Math.floor(b)) * 5);
  const half = Math.sin(ph / 2);
  const p = { ...ZERO };
  switch (style) {
    case 0: // balanceo lateral
      p.x = 0.28 * half * e;
      p.rotZ = -0.09 * half * e;
      p.torsoZ = 0.14 * Math.sin(ph / 2 + 0.7) * e;
      p.headZ = 0.18 * Math.sin(ph / 2 + 1.3) * e;
      p.armR = 0.3 + 0.7 * Math.max(0, half) * e;
      p.armL = 0.3 + 0.7 * Math.max(0, -half) * e;
      p.y = 0.07 * Math.abs(Math.sin(ph / 2)) * e;
      p.sq = -0.04 * pulse * e;
      break;
    case 1: { // rebote
      const j = Math.abs(Math.sin(Math.PI * b));
      p.y = 0.32 * j * e;
      p.sq = (-0.09 * pulse + 0.04 * j) * e;
      p.armR = 0.2 + 1.0 * j * e;
      p.armL = 0.2 + 1.0 * j * e;
      p.headX = -0.12 * pulse * e;
      p.hat = 0.18 * pulse * e;
      break;
    }
    case 2: // cabeceo
      p.headX = 0.28 * pulse * e - 0.04;
      p.torsoX = 0.1 * pulse * e;
      p.rotY = 0.3 * Math.sin(ph / 4) * e;
      p.armR = 0.5 + 0.45 * Math.sin(ph) * e;
      p.armL = 0.5 - 0.45 * Math.sin(ph) * e;
      p.y = 0.05 * pulse * e;
      p.hat = 0.12 * pulse * e;
      break;
    case 3: // giro
      p.rotY = Math.sin(ph / 16) * 2.3 * e;
      p.armR = 0.05 + 0.25 * Math.sin(ph) * e;
      p.armL = 0.05 - 0.25 * Math.sin(ph) * e;
      p.torsoY = 0.25 * Math.sin(ph / 2) * e;
      p.y = 0.12 * pulse * e;
      p.headZ = 0.1 * half * e;
      break;
    case 4: // saludo
      p.armR = 1.25 + 0.4 * Math.sin(ph) * e;
      p.armRy = 0.3 * Math.sin(ph) * e;
      p.armL = 0.1 + 0.2 * Math.sin(ph / 2) * e;
      p.headZ = 0.17 * half * e;
      p.headY = 0.15 * Math.sin(ph / 4) * e;
      p.rotZ = 0.05 * half * e;
      p.y = 0.05 * pulse * e;
      break;
    case 5: // twist
      p.torsoY = 0.5 * half * e;
      p.headY = -0.35 * half * e;
      p.rotY = -0.18 * half * e;
      p.armR = 0.45 + 0.5 * Math.sin(ph / 2 + 1) * e;
      p.armL = 0.45 - 0.5 * Math.sin(ph / 2 + 1) * e;
      p.armRy = 0.4 * half * e;
      p.armLy = -0.4 * half * e;
      p.y = 0.08 * Math.abs(half) * e;
      p.sq = -0.05 * pulse * e;
      break;
  }
  return p;
}

function idlePose(t: number): Pose {
  const p = { ...ZERO };
  p.sq = 0.015 * Math.sin(t * 1.6);
  p.headY = 0.4 * Math.sin(t * 0.21) * Math.sin(t * 0.13);
  p.headZ = 0.06 * Math.sin(t * 0.37);
  p.headX = 0.04 * Math.sin(t * 0.29);
  p.torsoZ = 0.02 * Math.sin(t * 0.5);
  p.armR = 0.18 + 0.06 * Math.sin(t * 0.9);
  p.armL = 0.18 + 0.06 * Math.sin(t * 0.9 + 1.5);
  return p;
}

/* ------------------------------------------------------------------ */
/*  Escena                                                             */
/* ------------------------------------------------------------------ */

export type SceneHandle = { dispose: () => void; getStyle: () => number };

export function createScene(container: HTMLElement, onSky: (top: string, bottom: string) => void): SceneHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "high-performance" });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);

  const shared = {
    uTime: { value: 0 },
    uPixelRatio: { value: dpr },
    uGlow: { value: 0 },
  };
  const scatter = { value: 1 };

  const C = (hex: string) => new THREE.Color(hex);
  const snowWhite = C("#f4f8ff");
  const coal = C("#0b0e1a");

  /* ---------- Muñeco ---------- */
  const root = new THREE.Group();
  const torso = new THREE.Group();
  const head = new THREE.Group();
  const armL = new THREE.Group();
  const armR = new THREE.Group();
  const hat = new THREE.Group();
  root.add(torso);
  torso.position.set(0, 1.85, 0);
  torso.add(head);
  head.position.set(0, 1.12, 0);
  head.add(hat);
  torso.add(armL, armR);
  armR.position.set(0.6, 0.78, 0);
  armL.position.set(-0.6, 0.78, 0);
  armL.scale.x = -1;
  scene.add(root);

  const materials: THREE.ShaderMaterial[] = [];
  const track = <T extends { pts: THREE.Points }>(o: T) => {
    materials.push(o.pts.material as THREE.ShaderMaterial);
    return o;
  };

  // Cuerpo
  const body = new Dots();
  sphere(body, new THREE.Vector3(0, 1, 0), 1.0, 2600, snowWhite, 0.11);
  root.add(track(makeSolid(body, shared, { scatter })).pts);

  const mid = new Dots();
  sphere(mid, new THREE.Vector3(0, 0.5, 0), 0.72, 1600, snowWhite, 0.1);
  const btnDirs = [[0, 0.38, 1], [0, 0.05, 1], [0, -0.28, 1]];
  for (const b of btnDirs) {
    const v = new THREE.Vector3(...(b as [number, number, number])).normalize().multiplyScalar(0.75).add(new THREE.Vector3(0, 0.5, 0));
    blob(mid, v, 0.065, 50, coal, 0.11);
  }
  torso.add(track(makeSolid(mid, shared, { scatter })).pts);

  // Cabeza y cara
  const hd = new Dots();
  const hc = new THREE.Vector3(0, 0.42, 0);
  sphere(hd, hc, 0.48, 1150, snowWhite, 0.09);
  const mouth = new Dots();
  for (let i = -3; i <= 3; i++) {
    const v = new THREE.Vector3(Math.sin(i * 0.14), -0.3 + 0.022 * i * i, 1).normalize().multiplyScalar(0.5).add(hc);
    blob(mouth, v, 0.025, 10, coal, 0.07);
  }
  const nose = new Dots();
  const orange = C("#ff8b2c");
  for (let i = 0; i < 220; i++) {
    const t = Math.random();
    const a = Math.random() * TAU;
    const rad = 0.075 * (1 - t);
    const nrm = new THREE.Vector3(Math.cos(a), Math.sin(a), 0.3).normalize();
    const p = new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad + 0.02, 0.44 + t * 0.42).add(new THREE.Vector3(0, hc.y, 0));
    nose.add(p, shade(orange, nrm, 0.55), 0.075);
  }
  const cheeks = new Dots();
  for (const sx of [-1, 1]) {
    const v = new THREE.Vector3(sx * 0.55, -0.12, 0.85).normalize().multiplyScalar(0.49).add(hc);
    blob(cheeks, v, 0.07, 30, C("#ff9fb0"), 0.07);
  }
  head.add(track(makeSolid(hd, shared, { scatter })).pts);
  head.add(track(makeSolid(mouth, shared, { scatter })).pts);
  head.add(track(makeSolid(nose, shared, { scatter })).pts);
  head.add(track(makeSolid(cheeks, shared, { scatter, twinkle: 0.4 })).pts);

  // Ojos aparte para poder parpadear
  const eyes: THREE.Points[] = [];
  for (const sx of [-1, 1]) {
    const e = new Dots();
    blob(e, new THREE.Vector3(0, 0, 0), 0.06, 55, coal, 0.1);
    e.add(new THREE.Vector3(0.022, 0.025, 0.05), C("#ffffff"), 0.06); // brillito
    const o = track(makeSolid(e, shared, { scatter }));
    o.pts.position.copy(new THREE.Vector3(sx * 0.35, 0.28, 0.9).normalize().multiplyScalar(0.49).add(hc));
    head.add(o.pts);
    eyes.push(o.pts);
  }

  // Sombrero
  hat.position.set(0, 0.8, 0);
  hat.rotation.z = 0.12;
  const hatD = new Dots();
  const hatC = C("#4a4f72");
  for (let i = 0; i < 420; i++) {
    const a = Math.random() * TAU;
    const r = 0.36 + Math.sqrt(Math.random()) * 0.26;
    hatD.add(new THREE.Vector3(Math.cos(a) * r, (Math.random() - 0.5) * 0.04, Math.sin(a) * r), shade(hatC, new THREE.Vector3(0, 1, 0.3).normalize(), 0.6), 0.08);
  }
  for (let i = 0; i < 600; i++) {
    const a = Math.random() * TAU;
    const y = 0.13 + Math.random() * 0.5;
    const nrm = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    hatD.add(new THREE.Vector3(Math.cos(a) * 0.36, y, Math.sin(a) * 0.36), shade(hatC, nrm, 0.5), 0.08);
  }
  for (let i = 0; i < 140; i++) {
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random()) * 0.36;
    hatD.add(new THREE.Vector3(Math.cos(a) * r, 0.63, Math.sin(a) * r), shade(hatC, new THREE.Vector3(0, 1, 0), 0.6), 0.08);
  }
  hat.add(track(makeSolid(hatD, shared, { scatter })).pts);
  const band = new Dots();
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * TAU;
    const nrm = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    band.add(new THREE.Vector3(Math.cos(a) * 0.375, 0.04 + Math.random() * 0.12, Math.sin(a) * 0.375), shade(snowWhite, nrm, 0.55), 0.085);
  }
  const bandMat = track(makeSolid(band, shared, { scatter, tint: true }));
  hat.add(bandMat.pts);

  // Bufanda con rayas (dos materiales teñidos con la paleta de la portada)
  const scarfA = new Dots();
  const scarfB = new Dots();
  const neckY = 1.1;
  for (let i = 0; i < 900; i++) {
    const u = Math.random() * TAU;
    const v = Math.random() * TAU;
    const R = 0.46;
    const r = 0.12;
    const p = new THREE.Vector3((R + r * Math.cos(v)) * Math.cos(u), neckY + r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u));
    const nrm = new THREE.Vector3(Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u));
    (Math.floor((u / TAU) * 14) % 2 ? scarfA : scarfB).add(p, shade(snowWhite, nrm, 0.5), 0.085);
  }
  // cola de la bufanda
  for (let i = 0; i < 260; i++) {
    const t = Math.random();
    const w = (Math.random() - 0.5) * 0.2;
    const p = new THREE.Vector3(0.3 + w + t * 0.08, neckY - 0.05 - t * 0.7, 0.42 + t * 0.12 - t * t * 0.1);
    (Math.floor(t * 6) % 2 ? scarfA : scarfB).add(p, shade(snowWhite, new THREE.Vector3(0.2, 0.2, 1).normalize(), 0.5), 0.085);
  }
  const scarfMatA = track(makeSolid(scarfA, shared, { scatter, tint: true }));
  const scarfMatB = track(makeSolid(scarfB, shared, { scatter, tint: true }));
  torso.add(scarfMatA.pts, scarfMatB.pts);

  // Brazos de rama
  const makeArm = () => {
    const d = new Dots();
    const wood = C("#b07a45");
    const seg = (a: THREE.Vector3, b: THREE.Vector3, n: number, th: number) => {
      for (let i = 0; i < n; i++) {
        const t = Math.random();
        const p = a.clone().lerp(b, t).add(new THREE.Vector3().randomDirection().multiplyScalar(th * (1 - t * 0.4)));
        d.add(p, wood.clone().offsetHSL(0, 0, (Math.random() - 0.5) * 0.1), 0.065);
      }
    };
    const s = new THREE.Vector3(0, 0, 0);
    const e = new THREE.Vector3(1.15, 0.3, 0.05);
    seg(s, e, 230, 0.04);
    const m = s.clone().lerp(e, 0.62);
    seg(m, m.clone().add(new THREE.Vector3(0.22, 0.28, 0)), 50, 0.025);
    seg(e, e.clone().add(new THREE.Vector3(0.25, 0.2, 0)), 35, 0.02);
    seg(e, e.clone().add(new THREE.Vector3(0.28, -0.08, 0.03)), 35, 0.02);
    seg(e, e.clone().add(new THREE.Vector3(0.15, 0.3, -0.02)), 30, 0.02);
    return track(makeSolid(d, shared, { scatter })).pts;
  };
  armR.add(makeArm());
  armL.add(makeArm());

  /* ---------- Entorno ---------- */
  // Suelo nevado
  const groundD = new Dots();
  const step = 0.27;
  for (let x = -17; x <= 17; x += step) {
    for (let z = -17; z <= 17; z += step) {
      const px = x + (Math.random() - 0.5) * step * 0.9;
      const pz = z + (Math.random() - 0.5) * step * 0.9;
      const r = Math.hypot(px, pz);
      if (r > 17) continue;
      const y = 0.08 * Math.sin(px * 0.7) * Math.cos(pz * 0.6) + 0.04 * Math.sin(px * 1.9 + pz * 1.3) + 0.22 * Math.exp(-(r * r) / 2.2) - 0.05;
      const c = C("#cfe0ff").multiplyScalar(0.45 + 0.35 * Math.random());
      groundD.add(new THREE.Vector3(px, y, pz), c, 0.075 + Math.random() * 0.04);
    }
  }
  const groundU = {
    uPixelRatio: shared.uPixelRatio,
    uRippleR: { value: 0 },
    uRippleAmp: { value: 0 },
    uRippleColor: { value: new THREE.Color(1, 1, 1) },
  };
  const ground = new THREE.Points(
    groundD.geometry(),
    new THREE.ShaderMaterial({ vertexShader: GROUND_VERT, fragmentShader: SOLID_FRAG.replace("uniform float uOpacity;", "const float uOpacity = 1.0;"), uniforms: groundU, transparent: true, depthWrite: false }),
  );
  ground.frustumCulled = false;
  scene.add(ground);

  // Luces (guirnaldas, estrellas en puntas, estrellas del cielo, luna)
  const lightPos: number[] = [];
  const lightSize: number[] = [];
  const lightPal: number[] = [];
  const lightIdx: number[] = [];
  const lightRand: number[] = [];
  const addLight = (p: THREE.Vector3, size: number, pal: number, idx: number) => {
    lightPos.push(p.x, p.y, p.z);
    lightSize.push(size);
    lightPal.push(pal);
    lightIdx.push(idx);
    lightRand.push(Math.random(), Math.random(), Math.random());
  };

  // Pinos
  const treeSpots: [number, number, number][] = [
    [-5.2, -3.5, 1.0], [5.0, -4.5, 1.15], [-8.6, -9, 1.35], [8.4, -10, 1.4], [-2.2, -11.5, 1.2], [2.8, -14, 1.5], [-11.5, -4, 0.9], [11.2, -3.2, 0.85],
  ];
  const treeD = new Dots();
  const greens = [C("#2f8f5b"), C("#1f6e47"), C("#3fa36a")];
  let lightCounter = 0;
  for (const [tx, tz, sc] of treeSpots) {
    const base = new THREE.Vector3(tx, 0, tz);
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * TAU;
      treeD.add(new THREE.Vector3(Math.cos(a) * 0.15 * sc, Math.random() * 0.5 * sc, Math.sin(a) * 0.15 * sc).add(base), C("#7a5030"), 0.08 * sc);
    }
    for (let tier = 0; tier < 3; tier++) {
      const y0 = (0.45 + tier * 0.85) * sc;
      const h = 1.5 * sc;
      const R = (1.35 - tier * 0.32) * sc;
      const n = Math.floor(480 * sc);
      for (let i = 0; i < n; i++) {
        const t = Math.sqrt(Math.random());
        const a = Math.random() * TAU;
        const r = R * t;
        const nrm = new THREE.Vector3(Math.cos(a), R / h, Math.sin(a)).normalize();
        const c = shade(greens[i % 3], nrm, 0.45);
        treeD.add(new THREE.Vector3(Math.cos(a) * r, y0 + h * (1 - t), Math.sin(a) * r).add(base), c, 0.085 * sc);
      }
      for (let i = 0; i < 70 * sc; i++) {
        const a = Math.random() * TAU;
        const r = R * (0.75 + Math.random() * 0.25);
        treeD.add(new THREE.Vector3(Math.cos(a) * r, y0 + h * (1 - r / R) + 0.05, Math.sin(a) * r).add(base), snowWhite.clone().multiplyScalar(0.85), 0.08 * sc);
      }
    }
    // guirnalda en espiral
    const top = (0.45 + 2 * 0.85 + 1.5) * sc;
    const nL = Math.floor(46 * sc);
    for (let i = 0; i < nL; i++) {
      const t = i / nL;
      const y = 0.55 * sc + t * (top - 0.8 * sc);
      const rr = 1.3 * sc * (1 - t) + 0.12;
      const a = t * TAU * 3.2 + tx;
      addLight(new THREE.Vector3(Math.cos(a) * rr, y, Math.sin(a) * rr).add(base), 0.34 * sc, lightCounter % 3, lightCounter);
      lightCounter++;
    }
    addLight(new THREE.Vector3(0, top + 0.08, 0).add(base), 0.9 * sc, 3, -10);
  }
  scene.add(track(makeSolid(treeD, shared, {})).pts);

  // Estrellas del cielo
  for (let i = 0; i < 520; i++) {
    const v = new THREE.Vector3().randomDirection();
    v.y = Math.abs(v.y) * 0.85 + 0.12;
    v.z = -Math.abs(v.z);
    v.normalize().multiplyScalar(60);
    addLight(v, 0.35 + Math.random() * 0.7, 3, -100 - i);
  }
  // Luna de puntos
  const moonC = new THREE.Vector3(-14, 17, -40);
  for (let i = 0; i < 380; i++) {
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random()) * 3.2;
    addLight(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0).add(moonC), 0.75, 3, -1000 - i);
  }

  const lightGeo = new THREE.BufferGeometry();
  lightGeo.setAttribute("position", new THREE.Float32BufferAttribute(lightPos, 3));
  lightGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(lightSize, 1));
  lightGeo.setAttribute("aPal", new THREE.Float32BufferAttribute(lightPal, 1));
  lightGeo.setAttribute("aIdx", new THREE.Float32BufferAttribute(lightIdx, 1));
  lightGeo.setAttribute("aRand", new THREE.Float32BufferAttribute(lightRand, 3));
  const lightU = {
    uTime: shared.uTime,
    uPixelRatio: shared.uPixelRatio,
    uP0: { value: new THREE.Color() },
    uP1: { value: new THREE.Color() },
    uP2: { value: new THREE.Color() },
    uWarm: { value: new THREE.Color("#ffe6a8") },
    uBeatIndex: { value: 0 },
    uBeatFrac: { value: 1 },
    uPlaying: { value: 0 },
    uTwinkle: { value: 1 },
  };
  const lights = new THREE.Points(
    lightGeo,
    new THREE.ShaderMaterial({ vertexShader: LIGHT_VERT, fragmentShader: LIGHT_FRAG, uniforms: lightU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  lights.frustumCulled = false;
  scene.add(lights);

  // Nieve cayendo
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 500;
  const snowN = isSmall ? 1100 : 1700;
  const snowPos: number[] = [];
  const snowSize: number[] = [];
  const snowRand: number[] = [];
  for (let i = 0; i < snowN; i++) {
    snowPos.push((Math.random() - 0.5) * 30, Math.random() * 15, -16 + Math.random() * 25);
    snowSize.push(0.06 + Math.random() * 0.12);
    snowRand.push(Math.random(), Math.random(), Math.random());
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute("position", new THREE.Float32BufferAttribute(snowPos, 3));
  snowGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(snowSize, 1));
  snowGeo.setAttribute("aRand", new THREE.Float32BufferAttribute(snowRand, 3));
  const snowU = { uTime: shared.uTime, uPixelRatio: shared.uPixelRatio, uFall: { value: 0 }, uWind: { value: 0 } };
  const snow = new THREE.Points(
    snowGeo,
    new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: snowU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  snow.frustumCulled = false;
  scene.add(snow);

  /* ---------- Estado de animación ---------- */
  const pal = {
    p: new THREE.Color().setRGB(...music.palette.primary),
    s: new THREE.Color().setRGB(...music.palette.secondary),
    a: new THREE.Color().setRGB(...music.palette.accent),
  };
  const target = new THREE.Color();
  const lerpTo = (c: THREE.Color, rgb: RGB, k: number) => c.lerp(target.setRGB(...rgb), k);

  let playing = 0; // 0..1 suavizado
  let style = 0;
  let prevStyle = 0;
  let styleSince = -10;
  let lastSegment = -1;
  let lastTrack = "";
  let seq = [0, 1, 2, 3, 4, 5];
  let lastBeatInt = -1;
  let lastBeatAt = -10;
  let beatStrength = 0;
  let fall = 0;
  let blinkAt = 3;
  let skyTimer = 0;
  let last = performance.now();
  let elapsed = 0;

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  const hex = (c: THREE.Color) => `#${c.getHexString()}`;

  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    elapsed += dt;
    const t = elapsed;
    shared.uTime.value = t;

    // Paleta suave
    const k = 1 - Math.exp(-dt * 1.4);
    lerpTo(pal.p, music.palette.primary, k);
    lerpTo(pal.s, music.palette.secondary, k);
    lerpTo(pal.a, music.palette.accent, k);
    scarfMatA.uniforms.uTint.value.copy(pal.p);
    scarfMatB.uniforms.uTint.value.copy(pal.a).lerp(snowWhite, 0.35);
    bandMat.uniforms.uTint.value.copy(pal.s);
    lightU.uP0.value.copy(pal.p);
    lightU.uP1.value.copy(pal.s);
    lightU.uP2.value.copy(pal.a);
    groundU.uRippleColor.value.copy(pal.a);

    // Cielo (CSS detrás del canvas)
    skyTimer += dt;
    if (skyTimer > 0.15) {
      skyTimer = 0;
      const top = new THREE.Color("#03050c").lerp(pal.s, 0.13);
      const bottom = new THREE.Color("#0a1430").lerp(pal.p, 0.2);
      onSky(hex(top), hex(bottom));
    }

    // Reproducción
    const isPlaying = music.isPlaying && music.status === "playing";
    playing += ((isPlaying ? 1 : 0) - playing) * (1 - Math.exp(-dt * 2.5));
    const b = currentBeat(now);
    const prog = currentProgress(now) / Math.max(1, music.durationMs);
    const finale = prog > 0.85 ? (prog - 0.85) / 0.15 : 0;
    const e = (0.5 + 0.5 * music.energy) * (1 + finale * 0.35);

    // Cambio de canción: nueva secuencia de bailes
    if (music.trackId !== lastTrack) {
      lastTrack = music.trackId;
      const h = hashString(music.trackId || "none");
      seq = [0, 1, 2, 3, 4, 5].sort((x, y) => ((h >> (x * 3)) & 7) - ((h >> (y * 3)) & 7) || x - y);
      lastSegment = -1;
    }
    const segment = Math.floor(b / 16);
    if (segment !== lastSegment) {
      lastSegment = segment;
      const next = seq[((segment % seq.length) + seq.length) % seq.length];
      if (next !== style) {
        prevStyle = style;
        style = next;
        styleSince = t;
      }
    }

    // Eventos de beat
    const bi = Math.floor(b);
    if (isPlaying && bi !== lastBeatInt) {
      lastBeatAt = t;
      beatStrength = e;
    }
    lastBeatInt = bi;
    const sinceBeat = t - lastBeatAt;
    groundU.uRippleR.value = sinceBeat * 7.5;
    groundU.uRippleAmp.value = beatStrength * Math.exp(-sinceBeat * 1.1) * playing;
    lightU.uBeatIndex.value = bi;
    lightU.uBeatFrac.value = b - bi;
    lightU.uPlaying.value = playing;
    shared.uGlow.value = Math.exp(-(b - bi) * 6) * 0.45 * playing * e;

    // Pose final
    const blend = Math.min(1, (t - styleSince) / 1.3);
    const sm = blend * blend * (3 - 2 * blend);
    let dance = dancePose(style, b, e);
    if (sm < 1) dance = mixPose(dancePose(prevStyle, b, e), dance, sm);
    const pose = mixPose(idlePose(t), dance, playing);

    root.position.set(pose.x, pose.y, 0);
    root.rotation.set(0, pose.rotY, pose.rotZ);
    root.scale.set(1 - pose.sq * 0.5, 1 + pose.sq, 1 - pose.sq * 0.5);
    torso.rotation.set(pose.torsoX, pose.torsoY, pose.torsoZ);
    head.rotation.set(pose.headX, pose.headY, pose.headZ);
    armR.rotation.set(0, pose.armRy, pose.armR);
    armL.rotation.set(0, pose.armLy, -pose.armL);
    hat.rotation.z = 0.12 + pose.hat;
    hat.position.y = 0.8 + pose.hat * 0.25;

    // Parpadeo
    if (t > blinkAt) {
      const bt = t - blinkAt;
      const s = bt < 0.14 ? Math.max(0.1, 1 - Math.sin((bt / 0.14) * Math.PI)) : 1;
      eyes.forEach((ey) => ey.scale.set(1, s, 1));
      if (bt > 0.14) blinkAt = t + 2.5 + Math.random() * 4;
    }

    // Dispersión al cambiar de canción
    const tc = (now - music.trackChangedAt) / 1000;
    let sc = 0;
    if (tc < 0.45) sc = 1 - Math.pow(1 - tc / 0.45, 3);
    else if (tc < 2.3) {
      const u = (tc - 0.45) / 1.85;
      sc = 1 - u * u * (3 - 2 * u);
    }
    // Al iniciar: se forma desde la nada
    if (t < 2.2) sc = Math.max(sc, 1 - Math.min(1, t / 2.2) ** 0.6);
    scatter.value = sc;

    // Nieve
    const fallSpeed = 0.35 + playing * (0.45 + 0.6 * e) + finale * 0.6;
    fall += dt * fallSpeed;
    snowU.uFall.value = fall;
    snowU.uWind.value = 0.25 * Math.sin(t * 0.07) + playing * 0.15 * Math.sin(b * Math.PI * 0.25);

    // Cámara
    const aspect = camera.aspect;
    const dist = 10.8 * Math.max(1, 0.78 / aspect) - shared.uGlow.value * 0.15;
    const orbit = 0.32 * Math.sin(t * 0.045) + 0.05 * playing * Math.sin(b * Math.PI / 8);
    camera.position.set(Math.sin(orbit) * dist, 3.1 + 0.15 * Math.sin(t * 0.06), Math.cos(orbit) * dist);
    camera.lookAt(0, 2.35, 0);

    renderer.render(scene, camera);
  };
  frame();

  return {
    getStyle: () => style,
    dispose: () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      scene.traverse((o) => {
        if (o instanceof THREE.Points) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
