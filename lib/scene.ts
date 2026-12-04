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
uniform float uProj;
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
  gl_PointSize = aSize * tw * uPixelRatio * (uProj / -mv.z) * (1.0 + uGlow * 0.3);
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
  float a = smoothstep(0.5, 0.42, d);
  if (a < 0.05) discard;
  gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);
}`;

// Luces (esferas del árbol, guirnalda, estrella, cielo): aditivas, con brillo
// aIdx >= 0: esfera con persecución al ritmo · -1: cuenta dorada · -2: estrella · -3: aura · <= -100: cielo
const LIGHT_VERT = /* glsl */ `
attribute float aSize;
attribute float aPal;
attribute float aIdx;
attribute float aBright;
attribute vec3 aRand;
uniform float uTime;
uniform float uPixelRatio;
uniform float uProj;
uniform vec3 uP0;
uniform vec3 uP1;
uniform vec3 uP2;
uniform float uBeat;
uniform float uPlaying;
uniform float uEnergy;
varying vec3 vColor;
varying float vAlpha;
vec3 palette(float p) {
  if (p < 0.5) return uP0;
  if (p < 1.5) return uP1;
  if (p < 2.5) return uP2;
  if (p < 3.5) return vec3(1.0, 0.9, 0.66);  // blanco cálido
  if (p < 4.5) return vec3(1.0, 0.82, 0.35);  // estrella
  if (p < 5.5) return vec3(0.95, 0.72, 0.32); // cuentas doradas
  if (p < 6.5) return vec3(1.0, 0.25, 0.25);  // rojo
  if (p < 7.5) return vec3(0.3, 1.0, 0.45);   // verde
  if (p < 8.5) return vec3(0.3, 0.75, 1.0);   // azul
  return vec3(1.0, 0.45, 0.85);               // rosa
}
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  // envolvente suave del beat: máxima en el golpe, sin saltos
  float pulse = pow(0.5 + 0.5 * cos(6.2831853 * fract(uBeat)), 3.0) * uPlaying;
  float tw = 0.7 + 0.3 * sin(uTime * (1.0 + aRand.x * 2.5) + aRand.y * 40.0);
  float b = tw;
  float sz = 1.0;
  if (aIdx >= 0.0) {
    // persecución: un tercio de las esferas se enciende en cada beat
    // cada grupo de luces se enciende cada 3 beats y se apaga de forma gradual
    float local = mod(uBeat - mod(aIdx, 3.0) + 0.04, 3.0);
    float on = smoothstep(0.0, 0.08, local) * exp(-local * 2.2) * uPlaying;
    b = 0.6 + 0.3 * tw + on * (0.9 + uEnergy);
    sz = 1.0 + on * 0.7;
  } else if (aIdx > -1.5) {
    b = 0.6 + 0.4 * tw + pulse * 0.35;
  } else if (aIdx > -2.5) {
    b = 1.0 + pulse * (0.8 + uEnergy);
    sz = 1.0 + pulse * 0.45;
  } else if (aIdx > -3.5) {
    b = 0.45 + pulse * 0.6;
    sz = 1.0 + pulse * 0.25;
  }
  gl_PointSize = aSize * sz * uPixelRatio * (uProj / -mv.z);
  vColor = palette(aPal) * b * aBright;
  vAlpha = clamp(b * aBright, 0.0, 1.0);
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
uniform float uProj;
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
  gl_PointSize = aSize * uPixelRatio * (uProj / -mv.z) * (1.0 + wave * 0.9);
  vColor = mix(aColor, uRippleColor * 1.4, clamp(wave, 0.0, 1.0));
  vAlpha = smoothstep(17.0, 7.0, r);
}`;

// Nieve que cae
const SNOW_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aRand;
uniform float uTime;
uniform float uProj;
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
  gl_PointSize = aSize * uPixelRatio * (uProj / -mv.z);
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
  static k = 1; // multiplicador de tamaño activo al construir cada grupo
  pos: number[] = [];
  col: number[] = [];
  size: number[] = [];
  rand: number[] = [];

  add(p: THREE.Vector3, c: THREE.Color, s: number) {
    this.pos.push(p.x, p.y, p.z);
    this.col.push(c.r, c.g, c.b);
    this.size.push(s * Dots.k);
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
type Shader = (c: THREE.Color, n: THREE.Vector3, amb?: number) => THREE.Color;

function shade(base: THREE.Color, normal: THREE.Vector3, amb = 0.42, L = LIGHT_DIR) {
  const k = amb + (1 - amb) * Math.max(0, normal.dot(L));
  return base.clone().multiplyScalar(k);
}

function sphere(d: Dots, center: THREE.Vector3, r: number, n: number, base: THREE.Color, size: number, sh: Shader = shade, vary = 0.08) {
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = golden * i;
    const nrm = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad);
    const rr = r * (1 - Math.random() * 0.05);
    const c = base.clone().offsetHSL(0, 0, (Math.random() - 0.5) * vary);
    d.add(tmpV.copy(nrm).multiplyScalar(rr).add(center), sh(c, nrm), size * (0.8 + Math.random() * 0.45));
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
    uProj: shared.uProj,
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
  const pulse = Math.pow(0.5 + 0.5 * Math.cos(TAU * b), 3); // suave, sin saltos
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
      const j = 0.5 - 0.5 * Math.cos(TAU * b);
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
/*  Escena: ver createScene más abajo                                  */
/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export type SceneHandle = { dispose: () => void };

type Accessory = "tophat" | "beanie" | "none";

type SnowmanOpts = {
  pos: THREE.Vector3;
  scale: number;
  balls: 2 | 3;
  accessory: Accessory;
  scarf: boolean;
  arms: boolean;
  faceMix: number; // 0 = mira a la cámara, 1 = mira al árbol
};

type Snowman = {
  base: THREE.Group;
  dancer: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group | null;
  armR: THREE.Group | null;
  hat: THREE.Group | null;
  eyes: THREE.Points[];
  scatter: { value: number };
  tints: { scarfA?: THREE.IUniform; scarfB?: THREE.IUniform; band?: THREE.IUniform };
  blinkAt: number;
  hatY: number;
};

const TREE_TOP = 7.1;
const WARM = new THREE.Color("#ffd9a0");

export function createScene(container: HTMLElement, onSky: (top: string, bottom: string) => void): SceneHandle {
  const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: true, powerPreference: "high-performance" });
  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  renderer.setClearColor(0x000000, 0);
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
  scene.add(camera); // el cielo cuelga de la cámara

  const shared = { uTime: { value: 0 }, uPixelRatio: { value: dpr }, uGlow: { value: 0 }, uProj: { value: 1000 } };
  const C = (hex: string) => new THREE.Color(hex);
  const snowWhite = C("#f4f8ff");
  const coal = C("#0b0e1a");

  // Posición base de la cámara: alta y hacia la derecha, como la ilustración
  const CAM_AZ = 0.42;
  const CAM_EL = 0.36;
  const camDirH = new THREE.Vector3(Math.sin(CAM_AZ), 0, Math.cos(CAM_AZ));

  /* ---------- Fábrica de muñecos ---------- */
  const makeSnowman = (o: SnowmanOpts): Snowman => {
    Dots.k = 0.42;
    const scatter = { value: 1 };
    const base = new THREE.Group();
    const dancer = new THREE.Group();
    base.add(dancer);
    base.position.copy(o.pos);
    base.scale.setScalar(o.scale);

    // Orientación: entre la cámara y el árbol
    const toCam = Math.atan2(camDirH.x * 30 - o.pos.x, camDirH.z * 30 - o.pos.z);
    const toTree = Math.atan2(-o.pos.x, -o.pos.z);
    let dA = toTree - toCam;
    dA = Math.atan2(Math.sin(dA), Math.cos(dA));
    const facing = toCam + dA * o.faceMix;
    base.rotation.y = facing;

    // Luz local: la del árbol (cálida) + relleno desde arriba/cámara
    const inv = (v: THREE.Vector3) => v.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), -facing);
    const toTreeV = inv(new THREE.Vector3(-o.pos.x, 3.5 - o.pos.y, -o.pos.z).normalize());
    const fill = inv(new THREE.Vector3(camDirH.x, 1.2, camDirH.z).normalize());
    const sh: Shader = (c, n, amb = 0.38) => {
      const kt = Math.max(0, n.dot(toTreeV));
      const kf = Math.max(0, n.dot(fill));
      const k = amb + (1 - amb) * Math.min(1, kf * 0.75 + kt * 0.55);
      return c.clone().multiplyScalar(k).lerp(WARM.clone().multiplyScalar(k), kt * 0.35);
    };

    const solid = (d: Dots, opts: { tint?: boolean; twinkle?: number } = {}) => makeSolid(d, shared, { ...opts, scatter });

    const torso = new THREE.Group();
    const head = new THREE.Group();
    dancer.add(torso);
    torso.add(head);

    const three = o.balls === 3;
    const bodyR = three ? 1.0 : 0.85;
    const body = new Dots();
    sphere(body, new THREE.Vector3(0, bodyR, 0), bodyR, three ? 5200 : 4300, snowWhite, 0.11, sh);
    if (!three) {
      for (const by of [0.4, 0.1]) {
        const v = new THREE.Vector3(0, by, 1).normalize().multiplyScalar(bodyR * 1.03).add(new THREE.Vector3(0, bodyR, 0));
        blob(body, v, 0.065, 110, coal, 0.11);
      }
    }
    dancer.add(solid(body).pts);

    let neckY: number;
    if (three) {
      torso.position.set(0, 1.85, 0);
      const mid = new Dots();
      sphere(mid, new THREE.Vector3(0, 0.5, 0), 0.72, 3200, snowWhite, 0.1, sh);
      for (const by of [0.38, 0.05, -0.28]) {
        const v = new THREE.Vector3(0, by, 1).normalize().multiplyScalar(0.75).add(new THREE.Vector3(0, 0.5, 0));
        blob(mid, v, 0.065, 110, coal, 0.11);
      }
      torso.add(solid(mid).pts);
      head.position.set(0, 1.12, 0);
      neckY = 1.1;
    } else {
      torso.position.set(0, bodyR * 2 - 0.2, 0);
      head.position.set(0, -0.05, 0);
      neckY = 0.0;
    }

    // Cabeza
    const hc = new THREE.Vector3(0, 0.42, 0);
    const hd = new Dots();
    sphere(hd, hc, 0.48, 2300, snowWhite, 0.09, sh);
    const face = new Dots();
    for (let i = -3; i <= 3; i++) {
      const v = new THREE.Vector3(Math.sin(i * 0.14), -0.3 + 0.022 * i * i, 1).normalize().multiplyScalar(0.5).add(hc);
      blob(face, v, 0.025, 18, coal, 0.07);
    }
    const orange = C("#ff8b2c");
    for (let i = 0; i < 520; i++) {
      const t = Math.random();
      const a = Math.random() * TAU;
      const rad = 0.075 * (1 - t);
      const nrm = new THREE.Vector3(Math.cos(a), Math.sin(a), 0.3).normalize();
      face.add(new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad + 0.02 + hc.y, 0.44 + t * 0.42), sh(orange, nrm, 0.6), 0.075);
    }
    for (const sx of [-1, 1]) {
      const v = new THREE.Vector3(sx * 0.55, -0.12, 0.85).normalize().multiplyScalar(0.49).add(hc);
      blob(face, v, 0.07, 60, C("#ff9fb0"), 0.07);
    }
    head.add(solid(hd).pts, solid(face).pts);

    const eyes: THREE.Points[] = [];
    for (const sx of [-1, 1]) {
      const e = new Dots();
      blob(e, new THREE.Vector3(0, 0, 0), 0.06, 130, coal, 0.1);
      e.add(new THREE.Vector3(0.022, 0.025, 0.05), C("#ffffff"), 0.06);
      const p = solid(e).pts;
      p.position.copy(new THREE.Vector3(sx * 0.35, 0.28, 0.9).normalize().multiplyScalar(0.49).add(hc));
      head.add(p);
      eyes.push(p);
    }

    const tints: Snowman["tints"] = {};
    let hat: THREE.Group | null = null;
    let hatY = 0;

    if (o.accessory === "tophat") {
      hat = new THREE.Group();
      hatY = 0.8;
      hat.position.set(0, hatY, 0);
      hat.rotation.z = 0.12;
      const hatD = new Dots();
      const hatC = C("#4a4f72");
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < 900; i++) {
        const a = Math.random() * TAU;
        const r = 0.36 + Math.sqrt(Math.random()) * 0.26;
        hatD.add(new THREE.Vector3(Math.cos(a) * r, (Math.random() - 0.5) * 0.04, Math.sin(a) * r), sh(hatC, up, 0.6), 0.08);
      }
      for (let i = 0; i < 1300; i++) {
        const a = Math.random() * TAU;
        const nrm = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        hatD.add(new THREE.Vector3(Math.cos(a) * 0.36, 0.13 + Math.random() * 0.5, Math.sin(a) * 0.36), sh(hatC, nrm, 0.5), 0.08);
      }
      for (let i = 0; i < 320; i++) {
        const a = Math.random() * TAU;
        const r = Math.sqrt(Math.random()) * 0.36;
        hatD.add(new THREE.Vector3(Math.cos(a) * r, 0.63, Math.sin(a) * r), sh(hatC, up, 0.6), 0.08);
      }
      hat.add(solid(hatD).pts);
      const band = new Dots();
      for (let i = 0; i < 560; i++) {
        const a = Math.random() * TAU;
        const nrm = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        band.add(new THREE.Vector3(Math.cos(a) * 0.375, 0.04 + Math.random() * 0.12, Math.sin(a) * 0.375), sh(snowWhite, nrm, 0.55), 0.085);
      }
      const bm = solid(band, { tint: true });
      tints.band = bm.uniforms.uTint;
      hat.add(bm.pts);
      head.add(hat);
    } else if (o.accessory === "beanie") {
      hat = new THREE.Group();
      hatY = 0.42;
      hat.position.set(0, hatY, 0);
      hat.rotation.z = -0.08;
      const knit = new Dots();
      const wool = C("#d8c3a3");
      for (let i = 0; i < 1700; i++) {
        // casquete sobre la cabeza
        const u = Math.random();
        const a = Math.random() * TAU;
        const y = 0.1 + u * 0.4;
        const n = new THREE.Vector3(Math.cos(a) * Math.sqrt(Math.max(0, 1 - (y / 0.52) ** 2)), y / 0.52, Math.sin(a) * Math.sqrt(Math.max(0, 1 - (y / 0.52) ** 2))).normalize();
        const p = n.clone().multiplyScalar(0.53);
        // textura de tejido en rayas verticales
        const rib = Math.floor((a / TAU) * 28) % 2 ? 1 : 0.85;
        knit.add(p, sh(wool.clone().multiplyScalar(rib), n, 0.5), 0.085);
      }
      hat.add(solid(knit).pts);
      const cuff = new Dots();
      for (let i = 0; i < 850; i++) {
        const a = Math.random() * TAU;
        const nrm = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
        cuff.add(new THREE.Vector3(Math.cos(a) * 0.54, 0.02 + Math.random() * 0.15, Math.sin(a) * 0.54), sh(snowWhite, nrm, 0.55), 0.09);
      }
      const cm = solid(cuff, { tint: true });
      tints.band = cm.uniforms.uTint;
      hat.add(cm.pts);
      const pom = new Dots();
      sphere(pom, new THREE.Vector3(0, 0.6, 0), 0.13, 260, snowWhite, 0.08, sh);
      hat.add(solid(pom).pts);
      head.add(hat);
    }

    if (o.scarf) {
      const sa = new Dots();
      const sb = new Dots();
      for (let i = 0; i < 1900; i++) {
        const u = Math.random() * TAU;
        const v = Math.random() * TAU;
        const R = 0.46;
        const r = 0.12;
        const p = new THREE.Vector3((R + r * Math.cos(v)) * Math.cos(u), neckY + r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u));
        const nrm = new THREE.Vector3(Math.cos(v) * Math.cos(u), Math.sin(v), Math.cos(v) * Math.sin(u));
        (Math.floor((u / TAU) * 14) % 2 ? sa : sb).add(p, sh(snowWhite, nrm, 0.5), 0.085);
      }
      for (let i = 0; i < 560; i++) {
        const t = Math.random();
        const w = (Math.random() - 0.5) * 0.2;
        const p = new THREE.Vector3(0.3 + w + t * 0.08, neckY - 0.05 - t * 0.7, 0.42 + t * 0.12 - t * t * 0.1);
        (Math.floor(t * 6) % 2 ? sa : sb).add(p, sh(snowWhite, new THREE.Vector3(0.2, 0.2, 1).normalize(), 0.5), 0.085);
      }
      const ma = solid(sa, { tint: true });
      const mb = solid(sb, { tint: true });
      tints.scarfA = ma.uniforms.uTint;
      tints.scarfB = mb.uniforms.uTint;
      torso.add(ma.pts, mb.pts);
    }

    let armL: THREE.Group | null = null;
    let armR: THREE.Group | null = null;
    if (o.arms) {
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
        const s = new THREE.Vector3();
        const e = new THREE.Vector3(1.1, 0.3, 0.05);
        seg(s, e, 420, 0.04);
        const m = s.clone().lerp(e, 0.62);
        seg(m, m.clone().add(new THREE.Vector3(0.22, 0.28, 0)), 90, 0.025);
        seg(e, e.clone().add(new THREE.Vector3(0.25, 0.2, 0)), 60, 0.02);
        seg(e, e.clone().add(new THREE.Vector3(0.28, -0.08, 0.03)), 60, 0.02);
        return solid(d).pts;
      };
      armR = new THREE.Group();
      armL = new THREE.Group();
      const ay = three ? 0.78 : -0.45;
      const ax = three ? 0.6 : 0.72;
      armR.position.set(ax, ay, 0);
      armL.position.set(-ax, ay, 0);
      armL.scale.x = -1;
      armR.add(makeArm());
      armL.add(makeArm());
      torso.add(armL, armR);
    }

    scene.add(base);
    return { base, dancer, torso, head, armL, armR, hat, eyes, scatter, tints, blinkAt: 2 + Math.random() * 4, hatY };
  };

  const snowmen = [
    makeSnowman({ pos: new THREE.Vector3(-4.1, 0, -0.5), scale: 0.66, balls: 3, accessory: "tophat", scarf: true, arms: true, faceMix: 0.2 }),
    makeSnowman({ pos: new THREE.Vector3(4.3, 0, -1.3), scale: 0.6, balls: 3, accessory: "beanie", scarf: false, arms: true, faceMix: 0.25 }),
    makeSnowman({ pos: new THREE.Vector3(-2.6, 0, 3.7), scale: 0.62, balls: 2, accessory: "none", scarf: false, arms: true, faceMix: 0.55 }),
    makeSnowman({ pos: new THREE.Vector3(2.9, 0, 3.5), scale: 0.66, balls: 2, accessory: "none", scarf: true, arms: false, faceMix: 0.15 }),
  ];

  /* ---------- Árbol ---------- */
  Dots.k = 0.4;
  const treeL = new THREE.Vector3(0.45, 0.55, 0.7).normalize();
  const treeSh = (c: THREE.Color, n: THREE.Vector3, amb = 0.4) => shade(c, n, amb, treeL);
  const tree = new Dots();
  const greens = [C("#35b06c"), C("#1f8a52"), C("#4cc47f"), C("#2a9d60")];
  const tiers = 5;
  const tierY = (i: number) => 0.55 + i * 1.15;
  const tierH = (i: number) => 2.0 - i * 0.12;
  const tierR = (i: number) => 2.55 - i * 0.46;
  for (let i = 0; i < tiers; i++) {
    const y0 = tierY(i);
    const h = tierH(i);
    const R = tierR(i);
    const n = 5800 - i * 820;
    for (let k = 0; k < n; k++) {
      const t = Math.sqrt(Math.random());
      const a = Math.random() * TAU;
      // borde ondulado: ramas que cuelgan
      const droop = t > 0.85 ? 0.12 * Math.max(0, Math.sin(a * 9)) : 0;
      const depth = 0.88 + Math.random() * 0.12;
      const r = R * t * depth;
      const nrm = new THREE.Vector3(Math.cos(a), R / h, Math.sin(a)).normalize();
      tree.add(new THREE.Vector3(Math.cos(a) * r, y0 + h * (1 - t) - droop, Math.sin(a) * r), treeSh(greens[k % 4], nrm, 0.32), 0.13);
    }
  }
  // Troncos en la base, radiales como en la ilustración
  const bark = [C("#a0683c"), C("#b97c4a"), C("#8a5830")];
  const nLogs = 7;
  for (let l = 0; l < nLogs; l++) {
    const a = (l / nLogs) * TAU + 0.3;
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const inner = dir.clone().multiplyScalar(0.7).add(new THREE.Vector3(0, 0.6, 0));
    const outer = dir.clone().multiplyScalar(2.85).add(new THREE.Vector3(0, 0.3, 0));
    const axis = outer.clone().sub(inner).normalize();
    const side = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 1, 0)).normalize();
    const upv = new THREE.Vector3().crossVectors(side, axis).normalize();
    const R = 0.27;
    for (let k = 0; k < 900; k++) {
      const t = Math.random();
      const th = Math.random() * TAU;
      const n = side.clone().multiplyScalar(Math.cos(th)).add(upv.clone().multiplyScalar(Math.sin(th)));
      const p = inner.clone().lerp(outer, t).add(n.clone().multiplyScalar(R));
      tree.add(p, treeSh(bark[k % 3], n, 0.55), 0.12);
    }
    // cara del corte, con anillos
    for (let k = 0; k < 200; k++) {
      const th = Math.random() * TAU;
      const rr = Math.sqrt(Math.random()) * R;
      const ring = Math.floor((rr / R) * 4) % 2 ? 0.85 : 1;
      const p = outer.clone().add(side.clone().multiplyScalar(Math.cos(th) * rr)).add(upv.clone().multiplyScalar(Math.sin(th) * rr));
      tree.add(p, treeSh(C("#e8bd84").multiplyScalar(ring), axis, 0.7), 0.11);
    }
  }
  const treeObj = makeSolid(tree, shared, {});
  scene.add(treeObj.pts);

  /* ---------- Luces ---------- */
  const L = { pos: [] as number[], size: [] as number[], pal: [] as number[], idx: [] as number[], bright: [] as number[], rand: [] as number[] };
  const addLight = (p: THREE.Vector3, size: number, pal: number, idx: number, bright = 1) => {
    L.pos.push(p.x, p.y, p.z);
    L.size.push(size * 0.3);
    L.pal.push(pal);
    L.idx.push(idx);
    L.bright.push(bright);
    L.rand.push(Math.random(), Math.random(), Math.random());
  };
  // radio exterior del árbol a una altura dada
  const treeRadius = (y: number) => {
    let r = 0;
    for (let i = 0; i < tiers; i++) {
      const t = 1 - (y - tierY(i)) / tierH(i);
      if (t >= 0 && t <= 1) r = Math.max(r, tierR(i) * t);
    }
    return r;
  };
  // Esferas: mitad con colores de la portada, mitad multicolor clásico
  let orn = 0;
  for (let i = 0; i < 140; i++) {
    const y = 0.8 + Math.pow(Math.random(), 1.15) * 6.0;
    const a = Math.random() * TAU;
    const r = treeRadius(y) * 1.04 + 0.04;
    if (r < 0.15) continue;
    const pal = i % 2 ? i % 3 : 6 + (i % 4);
    addLight(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), 1.25, pal, orn++);
  }
  // Guirnaldas de cuentas doradas (dos espirales)
  for (const off of [0, Math.PI]) {
    for (let y = 0.9; y < 6.6; y += 0.035) {
      const a = y * 2.1 + off;
      const r = treeRadius(y) * 1.03 + 0.05;
      if (r < 0.15) continue;
      addLight(new THREE.Vector3(Math.cos(a) * r, y - 0.06 * Math.sin(a * 3), Math.sin(a) * r), 0.2, 5, -1, 1);
    }
  }
  // Estrella de 5 puntas, en dos planos cruzados para verse desde cualquier ángulo
  const starC = new THREE.Vector3(0, TREE_TOP, 0);
  const inStar = (x: number, y: number) => {
    const ang = Math.atan2(y, x) - Math.PI / 2;
    const r = Math.hypot(x, y);
    const seg = TAU / 5;
    const m = ((ang % seg) + seg) % seg;
    const f = Math.abs(m - seg / 2) / (seg / 2); // 0 en la punta, 1 en el valle
    const edge = 0.6 - f * 0.34;
    return r <= edge;
  };
  for (let i = 0; i < 520; i++) {
    const x = (Math.random() - 0.5) * 1.3;
    const y = (Math.random() - 0.5) * 1.3;
    if (!inStar(x, y)) continue;
    const plane = i % 2 ? new THREE.Vector3(x, y, 0) : new THREE.Vector3(0, y, x);
    addLight(plane.add(starC), 0.22, 4, -2);
  }
  addLight(starC.clone(), 2.6, 4, -2, 0.7);
  addLight(starC.clone(), 9.0, 4, -3, 0.4);
  // Aura del árbol (brillo suave que respira con el ritmo)
  for (let i = 0; i < 70; i++) {
    const y = 0.6 + Math.random() * 6.0;
    const a = Math.random() * TAU;
    const r = treeRadius(y) * 0.7;
    addLight(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r), 6.0, 3, -3, 0.16);
  }


  /* ---------- Decoración: regalos y bastones de caramelo ---------- */
  Dots.k = 1;
  const deco = new Dots();
  const decoSh = (c: THREE.Color, n: THREE.Vector3, amb = 0.45) => {
    // luz del árbol (cálida) + relleno desde la cámara
    const k = amb + (1 - amb) * Math.min(1, Math.max(0, n.dot(treeL)) * 0.8 + Math.max(0, n.y) * 0.35);
    return c.clone().multiplyScalar(k);
  };

  // Regalo: caja con cinta en cruz y moño
  const gift = (pos: THREE.Vector3, w: number, h: number, d: number, rotY: number, box: string, ribbon: string) => {
    const boxC = C(box);
    const ribC = C(ribbon);
    const rw = Math.min(w, d) * 0.11;
    const rot = new THREE.Matrix4().makeRotationY(rotY);
    const put = (lp: THREE.Vector3, n: THREE.Vector3, c: THREE.Color, s = 0.05) => {
      const wn = n.clone().applyMatrix4(rot);
      deco.add(lp.applyMatrix4(rot).add(pos), decoSh(c, wn), s);
    };
    const area = (a: number, b: number) => Math.floor(a * b * 520);
    // tapa
    for (let i = 0, n = area(w, d); i < n; i++) {
      const x = (Math.random() - 0.5) * w;
      const z = (Math.random() - 0.5) * d;
      const rib = Math.abs(x) < rw || Math.abs(z) < rw;
      put(new THREE.Vector3(x, h, z), new THREE.Vector3(0, 1, 0), rib ? ribC : boxC);
    }
    // cuatro caras
    for (const [nx, nz, len] of [[1, 0, d], [-1, 0, d], [0, 1, w], [0, -1, w]] as const) {
      for (let i = 0, n = area(len, h); i < n; i++) {
        const u = (Math.random() - 0.5) * len;
        const y = Math.random() * h;
        const lp = nx !== 0 ? new THREE.Vector3((nx * w) / 2, y, u) : new THREE.Vector3(u, y, (nz * d) / 2);
        put(lp, new THREE.Vector3(nx, 0, nz), Math.abs(u) < rw ? ribC : boxC);
      }
    }
    // moño: dos lazos inclinados
    const bowR = Math.min(w, d) * 0.22;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 160; i++) {
        const a = Math.random() * TAU;
        const th = Math.random() * TAU;
        const tube = bowR * 0.28;
        const cx = side * bowR * 0.9;
        const p = new THREE.Vector3(cx + Math.cos(a) * bowR * 0.9 + Math.cos(th) * tube * Math.cos(a), h + bowR * 0.55 + Math.sin(a) * bowR * 0.55, Math.sin(th) * tube);
        put(p, new THREE.Vector3(Math.cos(a), Math.sin(a), 0).normalize(), ribC, 0.045);
      }
    }
    for (let i = 0; i < 40; i++) {
      put(new THREE.Vector3().randomDirection().multiplyScalar(bowR * 0.3).add(new THREE.Vector3(0, h + bowR * 0.3, 0)), new THREE.Vector3(0, 1, 0), ribC, 0.045);
    }
  };

  const polar = (deg: number, r: number) => {
    const a = THREE.MathUtils.degToRad(deg);
    return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
  };
  // [ángulo, radio, ancho, alto, fondo, giro, caja, cinta]
  const gifts: [number, number, number, number, number, number, string, string][] = [
    [82, 3.25, 0.9, 0.7, 0.9, 0.3, "#d63a3a", "#ffe3a3"],
    [97, 3.7, 0.6, 0.5, 0.6, -0.4, "#2f8fe0", "#ffffff"],
    [70, 3.9, 0.55, 0.8, 0.55, 0.9, "#e6b23a", "#d63a3a"],
    [150, 3.2, 0.8, 0.6, 0.7, 0.2, "#2fa35f", "#ffe3a3"],
    [205, 3.3, 0.75, 0.75, 0.75, -0.6, "#c94fa0", "#ffffff"],
    [265, 3.1, 1.0, 0.65, 0.8, 0.4, "#7d5ad6", "#ffe3a3"],
    [300, 3.4, 0.6, 0.55, 0.6, 1.1, "#d63a3a", "#ffffff"],
    [15, 3.2, 0.85, 0.6, 0.85, -0.2, "#2f8fe0", "#ffe3a3"],
  ];
  for (const [deg, r, w, h, d, rot, box, rib] of gifts) gift(polar(deg, r), w, h, d, rot, box, rib);
  // uno apilado sobre el regalo rojo del frente
  gift(polar(82, 3.25).add(new THREE.Vector3(0, 0.7, 0)), 0.55, 0.4, 0.55, 1.0, "#2fa35f", "#ffffff");

  // Bastón de caramelo con rayas diagonales, de cara a la cámara
  const caneRed = C("#e2333f");
  const caneWhite = C("#fff6f2");
  const camSide = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), camDirH).normalize();
  const cane = (base: THREE.Vector3, height: number, flip: number, lightOffset: number) => {
    const tubeR = 0.1;
    const hookR = 0.32;
    const side = camSide.clone().multiplyScalar(flip);
    // eje del bastón: recto y luego el gancho
    const path = (s: number) => {
      const straight = height - hookR;
      const total = straight + Math.PI * hookR;
      const d = s * total;
      if (d <= straight) return { p: base.clone().add(new THREE.Vector3(0, d, 0)), t: new THREE.Vector3(0, 1, 0) };
      const a = (d - straight) / hookR; // 0..π
      const c = base.clone().add(new THREE.Vector3(0, straight, 0)).add(side.clone().multiplyScalar(hookR));
      const p = c.clone().add(side.clone().multiplyScalar(-Math.cos(a) * hookR)).add(new THREE.Vector3(0, Math.sin(a) * hookR, 0));
      const t = side.clone().multiplyScalar(Math.sin(a)).add(new THREE.Vector3(0, Math.cos(a), 0)).normalize();
      return { p, t };
    };
    for (let i = 0; i < 2600; i++) {
      const s = Math.random();
      const { p, t } = path(s);
      const n1 = new THREE.Vector3().crossVectors(t, camDirH).normalize();
      if (n1.lengthSq() < 0.01) n1.set(1, 0, 0);
      const n2 = new THREE.Vector3().crossVectors(t, n1).normalize();
      const th = Math.random() * TAU;
      const n = n1.clone().multiplyScalar(Math.cos(th)).add(n2.clone().multiplyScalar(Math.sin(th)));
      const stripe = (s * 9 + th / TAU) % 1 < 0.45;
      deco.add(p.clone().add(n.clone().multiplyScalar(tubeR)), decoSh(stripe ? caneRed : caneWhite, n, 0.5), 0.05);
    }
    // luces en espiral alrededor del bastón
    for (let i = 0; i < 34; i++) {
      const s = i / 34;
      const { p, t } = path(s * 0.97);
      const n1 = new THREE.Vector3().crossVectors(t, new THREE.Vector3(0.3, 0, 1)).normalize();
      const n2 = new THREE.Vector3().crossVectors(t, n1).normalize();
      const th = s * TAU * 4;
      const q = p.add(n1.multiplyScalar(Math.cos(th) * 0.24)).add(n2.multiplyScalar(Math.sin(th) * 0.24));
      addLight(q, 0.8, [3, 6, 7, 4][i % 4], orn++ + lightOffset, 1);
    }
  };
  const canes: [number, number, number, number][] = [
    [22, 5.7, 2.3, 1],
    [152, 5.6, 2.1, -1],
    [228, 6.0, 2.5, 1],
    [322, 5.9, 2.4, -1],
  ];
  canes.forEach(([deg, r, h, f], i) => cane(polar(deg, r), h, f, i));

  // Cadena de luces sobre la nieve que rodea toda la escena, pasando por los bastones
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * TAU;
    const r = 5.75 + 0.2 * Math.sin(a * 4);
    const lift = 0.12 + 0.1 * Math.abs(Math.sin(a * 8)); // pequeñas comba entre soportes
    addLight(new THREE.Vector3(Math.cos(a) * r, lift, Math.sin(a) * r), 0.7, 6 + (i % 4), orn++, 1);
  }
  for (let i = 0; i < 30; i++) {
    // lucecitas cálidas esparcidas entre los regalos
    const a = Math.random() * TAU;
    const r = 2.9 + Math.random() * 1.3;
    addLight(new THREE.Vector3(Math.cos(a) * r, 0.08, Math.sin(a) * r), 0.55, 3, orn++, 0.9);
  }
  const decoObj = makeSolid(deco, shared, {});
  scene.add(decoObj.pts);

  const lightU = {
    uTime: shared.uTime,
    uPixelRatio: shared.uPixelRatio,
    uProj: shared.uProj,
    uP0: { value: new THREE.Color() },
    uP1: { value: new THREE.Color() },
    uP2: { value: new THREE.Color() },
    uBeat: { value: 0 },
    uPlaying: { value: 0 },
    uEnergy: { value: 0.7 },
  };
  const lightMat = new THREE.ShaderMaterial({
    vertexShader: LIGHT_VERT,
    fragmentShader: LIGHT_FRAG,
    uniforms: lightU,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lightPoints = (l: typeof L) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(l.pos, 3));
    g.setAttribute("aSize", new THREE.Float32BufferAttribute(l.size, 1));
    g.setAttribute("aPal", new THREE.Float32BufferAttribute(l.pal, 1));
    g.setAttribute("aIdx", new THREE.Float32BufferAttribute(l.idx, 1));
    g.setAttribute("aBright", new THREE.Float32BufferAttribute(l.bright, 1));
    g.setAttribute("aRand", new THREE.Float32BufferAttribute(l.rand, 3));
    const p = new THREE.Points(g, lightMat);
    p.frustumCulled = false;
    return p;
  };
  scene.add(lightPoints(L));

  // Cielo: estrellas y luna en el fondo, pegadas a la cámara (franja superior)
  const S = { pos: [] as number[], size: [] as number[], pal: [] as number[], idx: [] as number[], bright: [] as number[], rand: [] as number[] };
  const addSky = (x: number, y: number, size: number, pal: number, bright: number) => {
    S.pos.push(x, y, -60);
    S.size.push(size * 0.3);
    S.pal.push(pal);
    S.idx.push(-100);
    S.bright.push(bright);
    S.rand.push(Math.random(), Math.random(), Math.random());
  };
  for (let i = 0; i < 420; i++) {
    const y = 12 + Math.pow(Math.random(), 0.8) * 14;
    const big = Math.random() < 0.06;
    addSky((Math.random() - 0.5) * 110, y, big ? 1.4 : 0.35 + Math.random() * 0.5, big ? [6, 8, 9, 4][i % 4] : 3, big ? 0.9 : 0.85);
  }
  camera.add(lightPoints(S));
  // luna creciente (objeto aparte para acomodarla según el ancho de pantalla)
  S.pos = []; S.size = []; S.pal = []; S.idx = []; S.bright = []; S.rand = [];
  const moon = { x: 0, y: 0, r: 2.8 };
  for (let i = 0; i < 520; i++) {
    const a = Math.random() * TAU;
    const r = Math.sqrt(Math.random()) * moon.r;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (Math.hypot(x + 1.3, y + 0.7) < moon.r * 0.86) continue;
    addSky(moon.x + x, moon.y + y, 0.65, 3, 0.85);
  }
  addSky(moon.x - 0.9, moon.y - 0.3, 9, 3, 0.07);
  const moonObj = lightPoints(S);
  camera.add(moonObj);

  /* ---------- Suelo ---------- */
  Dots.k = 0.3;
  const groundD = new Dots();
  const step = 0.24;
  for (let x = -22; x <= 22; x += step) {
    for (let z = -22; z <= 22; z += step) {
      const px = x + (Math.random() - 0.5) * step * 0.9;
      const pz = z + (Math.random() - 0.5) * step * 0.9;
      const r = Math.hypot(px, pz);
      if (r > 22) continue;
      const y = 0.08 * Math.sin(px * 0.7) * Math.cos(pz * 0.6) + 0.04 * Math.sin(px * 1.9 + pz * 1.3) - 0.04;
      const glow = Math.exp(-(r * r) / 18);
      const c = C("#dfeaff").multiplyScalar(0.78 + 0.22 * Math.random()).lerp(WARM, glow * 0.6);
      groundD.add(new THREE.Vector3(px, y, pz), c, 0.1 + Math.random() * 0.05);
    }
  }
  const groundU = {
    uPixelRatio: shared.uPixelRatio,
    uProj: shared.uProj,
    uRippleR: { value: 0 },
    uRippleAmp: { value: 0 },
    uRippleColor: { value: new THREE.Color(1, 1, 1) },
  };
  const ground = new THREE.Points(
    groundD.geometry(),
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT.replace("smoothstep(17.0, 7.0, r)", "smoothstep(22.0, 12.0, r)"),
      fragmentShader: SOLID_FRAG.replace("uniform float uOpacity;", "const float uOpacity = 1.0;"),
      uniforms: groundU,
      transparent: true,
      depthWrite: false,
    }),
  );
  ground.frustumCulled = false;
  scene.add(ground);

  /* ---------- Nieve ---------- */
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 500;
  const snowN = isSmall ? 1100 : 1700;
  const sp: number[] = [];
  const ss: number[] = [];
  const sr: number[] = [];
  for (let i = 0; i < snowN; i++) {
    sp.push((Math.random() - 0.5) * 32, Math.random() * 15, (Math.random() - 0.5) * 32);
    ss.push((0.07 + Math.random() * 0.12) * 0.32);
    sr.push(Math.random(), Math.random(), Math.random());
  }
  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  snowGeo.setAttribute("aSize", new THREE.Float32BufferAttribute(ss, 1));
  snowGeo.setAttribute("aRand", new THREE.Float32BufferAttribute(sr, 3));
  const snowU = { uTime: shared.uTime, uPixelRatio: shared.uPixelRatio, uProj: shared.uProj, uFall: { value: 0 }, uWind: { value: 0 } };
  const snow = new THREE.Points(
    snowGeo,
    new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: snowU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  snow.frustumCulled = false;
  scene.add(snow);

  /* ---------- Animación ---------- */
  const pal = {
    p: new THREE.Color().setRGB(...music.palette.primary),
    s: new THREE.Color().setRGB(...music.palette.secondary),
    a: new THREE.Color().setRGB(...music.palette.accent),
  };
  const target = new THREE.Color();
  const lerpTo = (c: THREE.Color, rgb: RGB, k: number) => c.lerp(target.setRGB(...rgb), k);
  const hex = (c: THREE.Color) => `#${c.getHexString()}`;

  let playing = 0;
  let lastSegment = -1;
  let lastTrack = "";
  let seq = [0, 1, 2, 3, 4, 5];
  const styles = [0, 1, 2, 3];
  const prevStyles = [0, 1, 2, 3];
  const styleSince = [-10, -10, -10, -10];
  let lastBeatInt = -1;
  let lastBeatAt = -10;
  let beatStrength = 0;
  let fall = 0;
  let skyTimer = 0;
  let last = performance.now();
  let fpsFrames = 0;
  let fpsTime = -2; // ignora los primeros segundos de carga
  let lastSky = "";
  let elapsed = 0;

  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // píxeles por unidad de mundo a distancia 1: los puntos tienen tamaño real
    shared.uProj.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    // a 60 de distancia: media altura visible ≈ 21.8
    moonObj.position.set(Math.min(13, 21.8 * camera.aspect * 0.62), 15.5, 0);
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  let raf = 0;
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    elapsed += dt;
    const t = elapsed;
    shared.uTime.value = t;

    // Calidad adaptativa: si el equipo no llega a ~45 fps, baja la resolución
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime > 2.5) {
      const fps = fpsFrames / fpsTime;
      if (fps < 45 && dpr > 1) {
        dpr = Math.max(1, dpr - 0.35);
        renderer.setPixelRatio(dpr);
        shared.uPixelRatio.value = dpr;
        resize();
      }
      fpsFrames = 0;
      fpsTime = 0;
    }

    // Paleta
    const k = 1 - Math.exp(-dt * 1.4);
    lerpTo(pal.p, music.palette.primary, k);
    lerpTo(pal.s, music.palette.secondary, k);
    lerpTo(pal.a, music.palette.accent, k);
    for (const s of snowmen) {
      s.tints.scarfA?.value.copy(pal.p);
      s.tints.scarfB?.value.copy(pal.a).lerp(snowWhite, 0.35);
      s.tints.band?.value.copy(pal.s);
    }
    lightU.uP0.value.copy(pal.p);
    lightU.uP1.value.copy(pal.s);
    lightU.uP2.value.copy(pal.a);
    groundU.uRippleColor.value.copy(pal.a).lerp(WARM, 0.4);

    skyTimer += dt;
    if (skyTimer > 0.15) {
      skyTimer = 0;
      const top = hex(new THREE.Color("#040714").lerp(pal.s, 0.1));
      const bottom = hex(new THREE.Color("#141c46").lerp(pal.p, 0.14));
      // solo repintar el fondo si cambió el color
      if (top + bottom !== lastSky) {
        lastSky = top + bottom;
        onSky(top, bottom);
      }
    }

    // Reproducción
    const isPlaying = music.isPlaying && music.status === "playing";
    playing += ((isPlaying ? 1 : 0) - playing) * (1 - Math.exp(-dt * 2.5));
    const b = currentBeat(now);
    const prog = currentProgress(now) / Math.max(1, music.durationMs);
    const finale = prog > 0.85 ? (prog - 0.85) / 0.15 : 0;
    const e = (0.5 + 0.5 * music.energy) * (1 + finale * 0.35);
    lightU.uEnergy.value = music.energy;

    if (music.trackId !== lastTrack) {
      lastTrack = music.trackId;
      const h = hashString(music.trackId || "none");
      seq = [0, 1, 2, 3, 4, 5].sort((x, y) => ((h >> (x * 3)) & 7) - ((h >> (y * 3)) & 7) || x - y);
      lastSegment = -1;
    }
    // Cada muñeco con un baile distinto; rotan cada 16 beats
    const segment = Math.floor(b / 16);
    if (segment !== lastSegment) {
      lastSegment = segment;
      for (let i = 0; i < snowmen.length; i++) {
        const next = seq[(((segment + i) % 6) + 6) % 6];
        if (next !== styles[i]) {
          prevStyles[i] = styles[i];
          styles[i] = next;
          styleSince[i] = t + i * 0.15;
        }
      }
    }

    // Onda en el suelo una vez por compás (4 beats); se desvanece antes de la siguiente
    const bar = Math.floor(b / 4);
    if (isPlaying && bar !== lastBeatInt) {
      lastBeatAt = t;
      beatStrength = e;
    }
    lastBeatInt = bar;
    const sinceBeat = t - lastBeatAt;
    groundU.uRippleR.value = 1.5 + sinceBeat * 6;
    groundU.uRippleAmp.value = beatStrength * Math.exp(-sinceBeat * 1.8) * Math.min(1, sinceBeat * 6) * playing;
    lightU.uBeat.value = b;
    lightU.uPlaying.value = playing;
    shared.uGlow.value = Math.pow(0.5 + 0.5 * Math.cos(TAU * b), 3) * 0.25 * playing * e;

    // Muñecos
    const tc = (now - music.trackChangedAt) / 1000;
    snowmen.forEach((s, i) => {
      const blend = Math.max(0, Math.min(1, (t - styleSince[i]) / 1.3));
      const sm = blend * blend * (3 - 2 * blend);
      let dance = dancePose(styles[i], b, e);
      if (sm < 1) dance = mixPose(dancePose(prevStyles[i], b, e), dance, sm);
      const pose = mixPose(idlePose(t + i * 7.3), dance, playing);

      s.dancer.position.set(pose.x, pose.y, 0);
      s.dancer.rotation.set(0, pose.rotY, pose.rotZ);
      s.dancer.scale.set(1 - pose.sq * 0.5, 1 + pose.sq, 1 - pose.sq * 0.5);
      s.torso.rotation.set(pose.torsoX, pose.torsoY, pose.torsoZ);
      s.head.rotation.set(pose.headX, pose.headY, pose.headZ);
      s.armR?.rotation.set(0, pose.armRy, pose.armR);
      s.armL?.rotation.set(0, pose.armLy, -pose.armL);
      if (s.hat) {
        s.hat.position.y = s.hatY + pose.hat * 0.25;
      }

      if (t > s.blinkAt) {
        const bt = t - s.blinkAt;
        const sc = bt < 0.14 ? Math.max(0.1, 1 - Math.sin((bt / 0.14) * Math.PI)) : 1;
        s.eyes.forEach((ey) => ey.scale.set(1, sc, 1));
        if (bt > 0.14) s.blinkAt = t + 2.5 + Math.random() * 4;
      }

      // Dispersión escalonada al cambiar de canción
      const ti = tc - i * 0.18;
      let sc = 0;
      if (ti >= 0 && ti < 0.45) sc = 1 - Math.pow(1 - ti / 0.45, 3);
      else if (ti >= 0.45 && ti < 2.3) {
        const u = (ti - 0.45) / 1.85;
        sc = 1 - u * u * (3 - 2 * u);
      }
      const ts = t - i * 0.25;
      if (ts < 2.2) sc = Math.max(sc, 1 - Math.min(1, Math.max(0, ts) / 2.2) ** 0.6);
      s.scatter.value = sc;
    });

    // Nieve
    fall += dt * (0.35 + playing * (0.45 + 0.6 * e) + finale * 0.6);
    snowU.uFall.value = fall;
    snowU.uWind.value = 0.25 * Math.sin(t * 0.07) + playing * 0.15 * Math.sin(b * Math.PI * 0.25);

    // Cámara: alta, desde la derecha, con un leve vaivén
    const aspect = camera.aspect;
    const dist = 17.5 * Math.max(1, 1.08 / aspect) - shared.uGlow.value * 0.2;
    const az = CAM_AZ + 0.1 * Math.sin(t * 0.04) + 0.03 * playing * Math.sin((b * Math.PI) / 8);
    const el = CAM_EL + 0.03 * Math.sin(t * 0.05);
    const look = new THREE.Vector3(0, 2.4, 0);
    camera.position.set(Math.sin(az) * Math.cos(el) * dist, look.y + Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(look);

    renderer.render(scene, camera);
  };
  frame();

  return {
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
