import * as THREE from "three";
import { Choreo } from "./choreo";
import { coverTexture } from "./cover";
import type { Pose } from "./poses";
import { music } from "./store";

/*
 * Escenario sólido (mallas) para los estilos Pixel art y Semitono.
 * Menos elementos que el de puntos: árbol, 4 muñecos, regalos y tocadiscos,
 * con la cámara más cerca para que cada pieza tenga detalle.
 */

export type SolidMode = "pixel" | "comic";

export type FrameInfo = {
  t: number;
  dt: number;
  b: number; // beat continuo
  env: number; // envolvente suave del beat 0..1
  e: number; // energía
  playing: number; // 0..1 suavizado
  pal: { p: THREE.Color; s: THREE.Color; a: THREE.Color };
};

export type World = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update: (f: FrameInfo) => void;
  resize: (w: number, h: number, dpr: number) => void;
  render: (r: THREE.WebGLRenderer) => void;
  dispose: () => void;
};

// Pixel art: se dibuja a baja resolución y se amplía sin suavizar, con tramado ordenado
const PIX_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const PIX_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uRes;
varying vec2 vUv;
float bayer(vec2 p) {
  vec2 q = mod(floor(p), 4.0);
  float i = q.x + q.y * 4.0;
  // matriz de Bayer 4x4
  float m[16];
  m[0]=0.0; m[1]=8.0; m[2]=2.0; m[3]=10.0; m[4]=12.0; m[5]=4.0; m[6]=14.0; m[7]=6.0;
  m[8]=3.0; m[9]=11.0; m[10]=1.0; m[11]=9.0; m[12]=15.0; m[13]=7.0; m[14]=13.0; m[15]=5.0;
  for (int k = 0; k < 16; k++) if (float(k) == i) return m[k] / 16.0 - 0.5;
  return 0.0;
}
void main() {
  vec3 c = texture2D(tScene, vUv).rgb;
  float levels = 7.0;
  c = floor(c * levels + 0.5 + bayer(vUv * uRes) * 0.9) / levels;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const TAU = Math.PI * 2;

/* ---------- Shaders ---------- */

const OUTLINE_VERT = /* glsl */ `
uniform float uThick;
void main() {
  vec3 p = position + normalize(normal) * uThick;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}`;
const OUTLINE_FRAG = /* glsl */ `
uniform vec3 uColor;
void main() { gl_FragColor = vec4(uColor, 1.0); }`;

const COMIC_VERT = /* glsl */ `
varying vec3 vN;
varying vec2 vUv;
void main() {
  vN = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const COMIC_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uLight;
uniform float uCell;
uniform sampler2D uMap;
uniform float uUseMap;
uniform float uFlat;
uniform float uBright;
varying vec3 vN;
varying vec2 vUv;
float halftone(float amount) {
  float a = 0.785;
  vec2 q = mat2(cos(a), -sin(a), sin(a), cos(a)) * gl_FragCoord.xy;
  vec2 cell = fract(q / uCell) - 0.5;
  float r = sqrt(amount) * 0.62;
  return 1.0 - smoothstep(r - 0.07, r + 0.07, length(cell));
}
void main() {
  vec3 base = uColor;
  if (uUseMap > 0.5) base *= texture2D(uMap, vUv).rgb;
  if (uFlat > 0.5) { gl_FragColor = vec4(base * uBright, 1.0); return; }
  vec3 n = normalize(vN);
  float ndl = dot(n, normalize(uLight));
  vec3 shadow = base * vec3(0.5, 0.56, 0.86);
  vec3 c = base;
  if (ndl < 0.0) c = mix(base * 0.8, shadow * 0.75, halftone(0.6));
  else if (ndl < 0.42) c = mix(base, shadow, halftone(0.25));
  float spec = pow(max(0.0, dot(reflect(-normalize(uLight), n), vec3(0.0, 0.0, 1.0))), 30.0);
  if (spec > 0.55) c = mix(c, vec3(1.0), 0.9);
  gl_FragColor = vec4(c * uBright, 1.0);
}`;

// Nieve que cae: cuadrados (pixel) o círculos con tinta (cómic)
const FLAKE_VERT = /* glsl */ `
attribute vec3 aRand;
uniform float uFall;
uniform float uTime;
uniform float uSize;
void main() {
  vec3 p = position;
  p.y = mod(p.y - uFall * (0.6 + aRand.x), 12.0) - 0.3;
  p.x += sin(uTime * (0.4 + aRand.y) + aRand.z * 20.0) * 0.3;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = min(uSize * (0.6 + aRand.z * 0.8) * (14.0 / -mv.z), uSize * 1.6);
}`;
const FLAKE_FRAG_PIXEL = /* glsl */ `
void main() { gl_FragColor = vec4(0.95, 0.97, 1.0, 1.0); }`;
const FLAKE_FRAG_COMIC = /* glsl */ `
void main() {
  float d = length(gl_PointCoord - 0.5);
  if (d > 0.5) discard;
  gl_FragColor = vec4(d > 0.36 ? vec3(0.05) : vec3(1.0), 1.0);
}`;

/* ---------- Fondos ---------- */

function nightSky() {
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 200;
  const g = c.getContext("2d")!;
  // franjas de color, como degradado de pixel art
  const bands = ["#070a1c", "#0b1030", "#111845", "#18205a", "#22296b", "#2e2f78", "#3a3481"];
  bands.forEach((col, i) => {
    g.fillStyle = col;
    g.fillRect(0, (i * c.height) / bands.length, c.width, c.height / bands.length + 1);
  });
  for (let i = 0; i < 90; i++) {
    g.fillStyle = ["#ffffff", "#ffe9a8", "#a8d8ff", "#ffb3e6"][i % 4];
    const x = Math.floor(Math.random() * c.width);
    const y = Math.floor(Math.random() * c.height * 0.6);
    g.fillRect(x, y, 1, 1);
    if (i % 9 === 0) {
      g.fillRect(x - 1, y, 3, 1);
      g.fillRect(x, y - 1, 1, 3);
    }
  }
  // luna creciente
  g.fillStyle = "#f6f0c8";
  g.beginPath();
  g.arc(250, 38, 16, 0, TAU);
  g.fill();
  g.fillStyle = "#0b1030";
  g.beginPath();
  g.arc(242, 33, 15, 0, TAU);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestFilter;
  return t;
}

function daySky() {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 640;
  const g = c.getContext("2d")!;
  g.fillStyle = "#bfe6ff";
  g.fillRect(0, 0, c.width, c.height);
  // tramado de puntos azul, más denso arriba
  const cell = 14;
  for (let y = 0; y < c.height; y += cell) {
    for (let x = (y / cell) % 2 ? cell / 2 : 0; x < c.width; x += cell) {
      const k = 1 - y / c.height;
      const r = cell * 0.42 * Math.sqrt(k);
      g.fillStyle = "#7cc4f2";
      g.beginPath();
      g.arc(x, y, r, 0, TAU);
      g.fill();
    }
  }
  // nubes con contorno de tinta
  const cloud = (cx: number, cy: number, s: number) => {
    const puffs = [[0, 0, 40], [45, -12, 46], [92, 0, 38], [30, 14, 36], [70, 14, 36]];
    g.lineWidth = 7;
    g.strokeStyle = "#111";
    puffs.forEach(([x, y, r]) => {
      g.beginPath();
      g.arc(cx + x * s, cy + y * s, r * s, 0, TAU);
      g.stroke();
    });
    g.fillStyle = "#ffffff";
    puffs.forEach(([x, y, r]) => {
      g.beginPath();
      g.arc(cx + x * s, cy + y * s, r * s - 3, 0, TAU);
      g.fill();
    });
  };
  cloud(110, 110, 1.1);
  cloud(700, 80, 0.9);
  cloud(420, 150, 0.7);
  // sol
  g.fillStyle = "#ffe066";
  g.strokeStyle = "#111";
  g.lineWidth = 7;
  g.beginPath();
  g.arc(905, 130, 52, 0, TAU);
  g.fill();
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/* ---------- Construcción ---------- */

export function buildSolid(mode: SolidMode): World {
  const pixel = mode === "pixel";
  const scene = new THREE.Scene();
  scene.background = pixel ? nightSky() : daySky();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);

  const CAM_AZ = 0.42;
  const camDirH = new THREE.Vector3(Math.sin(CAM_AZ), 0, Math.cos(CAM_AZ));
  const right = new THREE.Vector3(Math.cos(CAM_AZ), 0, -Math.sin(CAM_AZ));
  const fwd = camDirH.clone().negate();
  const scr = (sx: number, sz: number) => right.clone().multiplyScalar(sx).addScaledVector(fwd, sz);

  // Luces (las usa el material toon del pixel art)
  const lightDirWorld = new THREE.Vector3(0.35, 0.8, 0.55).normalize();
  if (pixel) {
    scene.add(new THREE.AmbientLight(0x8c96d8, 0.9));
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
    sun.position.copy(camDirH.clone().multiplyScalar(4).add(new THREE.Vector3(-3, 8, 0)));
    scene.add(sun);
    const warm = new THREE.PointLight(0xffc46b, 18, 9, 1.6);
    warm.position.set(0, 2.5, 0);
    scene.add(warm);
  }

  const gradient = (() => {
    const d = new Uint8Array([70, 70, 70, 255, 150, 150, 150, 255, 255, 255, 255, 255]);
    const t = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.needsUpdate = true;
    return t;
  })();

  const comicLight = { value: new THREE.Vector3() };
  const comicCell = { value: 7 };
  const outlineColor = pixel ? new THREE.Color("#0b0d22") : new THREE.Color("#0a0a0a");
  const outlineMat = (thick: number) =>
    new THREE.ShaderMaterial({
      vertexShader: OUTLINE_VERT,
      fragmentShader: OUTLINE_FRAG,
      uniforms: { uThick: { value: thick }, uColor: { value: outlineColor } },
      side: THREE.BackSide,
    });
  const OUT = pixel ? 0.035 : 0.05;
  const outlineCache = new Map<number, THREE.ShaderMaterial>();
  const getOutline = (k: number) => {
    if (!outlineCache.has(k)) outlineCache.set(k, outlineMat(OUT * k));
    return outlineCache.get(k)!;
  };

  type MatOpts = { flat?: boolean; map?: THREE.Texture };
  /** material según el estilo; color mutable vía userData.color */
  const mat = (color: string | THREE.Color, o: MatOpts = {}): THREE.Material => {
    const col = new THREE.Color(color);
    if (pixel) {
      const m = o.flat
        ? new THREE.MeshBasicMaterial({ color: col, map: o.map ?? null })
        : new THREE.MeshToonMaterial({ color: col, gradientMap: gradient, map: o.map ?? null });
      m.userData.color = m.color;
      return m;
    }
    const m = new THREE.ShaderMaterial({
      vertexShader: COMIC_VERT,
      fragmentShader: COMIC_FRAG,
      uniforms: {
        uColor: { value: col },
        uLight: comicLight,
        uCell: comicCell,
        uMap: { value: o.map ?? null },
        uUseMap: { value: o.map ? 1 : 0 },
        uFlat: { value: o.flat ? 1 : 0 },
        uBright: { value: 1 },
      },
    });
    m.userData.color = col;
    return m;
  };
  const setBright = (m: THREE.Material, k: number) => {
    if (m instanceof THREE.ShaderMaterial && m.uniforms.uBright) m.uniforms.uBright.value = k;
    else if (m instanceof THREE.MeshBasicMaterial) m.color.copy(m.userData.base).multiplyScalar(k);
  };

  /** malla con contorno de tinta */
  const mesh = (geo: THREE.BufferGeometry, m: THREE.Material, outline = 1) => {
    const me = new THREE.Mesh(geo, m);
    if (outline > 0) {
      const o = new THREE.Mesh(geo, getOutline(outline));
      me.add(o);
    }
    return me;
  };

  const C = (h: string) => new THREE.Color(h);
  const SEG = pixel ? 14 : 28;

  /* ----- Suelo ----- */
  const ground = mesh(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), mat(pixel ? "#eef3ff" : "#ffffff"), 0);
  scene.add(ground);
  // montículos de nieve
  for (let i = 0; i < 14; i++) {
    const p = scr((Math.random() - 0.5) * 22, -6 + Math.random() * 16);
    if (p.length() < 3.5) continue;
    const s = 0.5 + Math.random() * 1.1;
    const m = mesh(new THREE.SphereGeometry(1, SEG, 8, 0, TAU, 0, Math.PI / 2), mat(pixel ? "#eef3ff" : "#ffffff"), 0);
    m.scale.set(s * 1.6, s * 0.35, s);
    m.position.copy(p);
    scene.add(m);
  }

  /* ----- Árbol ----- */
  const tree = new THREE.Group();
  scene.add(tree);
  const tierY = (i: number) => 0.55 + i * 0.98;
  const tierH = (i: number) => 1.75 - i * 0.1;
  const tierR = (i: number) => 2.2 - i * 0.4;
  for (let i = 0; i < 5; i++) {
    const g = new THREE.ConeGeometry(tierR(i), tierH(i), pixel ? 9 : 14, 1, true);
    g.translate(0, tierY(i) + tierH(i) / 2, 0);
    g.rotateY(i * 0.3);
    tree.add(mesh(g, mat(i % 2 ? "#2f9a58" : "#3cae66"), 1));
    // borde de nieve en cada piso
    const rim = new THREE.TorusGeometry(tierR(i) * 0.97, 0.07, 6, pixel ? 18 : 36).rotateX(Math.PI / 2);
    rim.translate(0, tierY(i) + 0.04, 0);
    tree.add(mesh(rim, mat("#f4f8ff"), 0.6));
  }
  const treeRadius = (y: number) => {
    let r = 0;
    for (let i = 0; i < 5; i++) {
      const t = 1 - (y - tierY(i)) / tierH(i);
      if (t >= 0 && t <= 1) r = Math.max(r, tierR(i) * t);
    }
    return r;
  };
  // guirnalda dorada en espiral
  const pts: THREE.Vector3[] = [];
  for (let y = 0.8; y < 5.6; y += 0.05) {
    const a = y * 2.3;
    const r = treeRadius(y) + 0.06;
    pts.push(new THREE.Vector3(Math.cos(a) * r, y - 0.12 * Math.sin(a * 2), Math.sin(a) * r));
  }
  tree.add(mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 240, 0.05, 5), mat("#f2c14e"), 0));
  // esferas (luces que se encienden por grupos al ritmo)
  const ornaments: { m: THREE.Material; group: number }[] = [];
  const ornColors = ["#ff4d5e", "#4dd2ff", "#ffd84d", "#9dff6a", "#ff7ae0"];
  let k = 0;
  for (let y = 1.0; y < 5.4; y += 0.42) {
    const n = Math.max(3, Math.floor(treeRadius(y) * 3.2));
    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU + y * 1.7;
      const r = treeRadius(y) + 0.06;
      const m = mat(ornColors[k % ornColors.length], { flat: true });
      m.userData.base = new THREE.Color(ornColors[k % ornColors.length]);
      const o = mesh(new THREE.SphereGeometry(0.13, 10, 8), m, 0.5);
      o.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
      tree.add(o);
      ornaments.push({ m, group: k % 3 });
      k++;
    }
  }
  // estrella
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.22 : 0.5;
    const a = (i / 10) * TAU + Math.PI / 2;
    if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const starMat = mat("#ffd84d", { flat: true });
  starMat.userData.base = new THREE.Color("#ffd84d");
  const star = mesh(new THREE.ExtrudeGeometry(starShape, { depth: 0.12, bevelEnabled: false }).center(), starMat, 1);
  star.position.set(0, tierY(4) + tierH(4) + 0.35, 0);
  star.rotation.y = CAM_AZ;
  tree.add(star);
  // troncos radiales
  for (let l = 0; l < 6; l++) {
    const a = (l / 6) * TAU + 0.4;
    const g = new THREE.CylinderGeometry(0.24, 0.24, 1.9, pixel ? 8 : 14);
    const log = mesh(g, mat("#9a6236"), 1);
    log.position.set(Math.cos(a) * 1.55, 0.3, Math.sin(a) * 1.55);
    log.rotation.set(0, -a, Math.PI / 2 - 0.15);
    const cap = mesh(new THREE.CircleGeometry(0.22, pixel ? 8 : 14), mat("#e3b37a"), 0);
    cap.position.y = 0.951;
    cap.rotation.x = -Math.PI / 2;
    log.add(cap);
    tree.add(log);
  }

  /* ----- Regalos ----- */
  const gift = (p: THREE.Vector3, w: number, h: number, d: number, rot: number, box: string, rib: string) => {
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = rot;
    const bm = mat(box);
    const rm = mat(rib);
    const b = mesh(new THREE.BoxGeometry(w, h, d), bm, 1);
    b.position.y = h / 2;
    g.add(b);
    const r1 = mesh(new THREE.BoxGeometry(w * 1.02, h * 1.02, d * 0.18), rm, 0);
    r1.position.y = h / 2;
    const r2 = mesh(new THREE.BoxGeometry(w * 0.18, h * 1.02, d * 1.02), rm, 0);
    r2.position.y = h / 2;
    g.add(r1, r2);
    for (const s of [-1, 1]) {
      const bow = mesh(new THREE.TorusGeometry(Math.min(w, d) * 0.16, 0.04, 6, 14), rm, 0.6);
      bow.position.set(s * Math.min(w, d) * 0.14, h + 0.08, 0);
      bow.rotation.set(0, Math.PI / 2, s * 0.6);
      g.add(bow);
    }
    scene.add(g);
    return g;
  };
  const polar = (deg: number, r: number) => new THREE.Vector3(Math.cos((deg * Math.PI) / 180) * r, 0, Math.sin((deg * Math.PI) / 180) * r);
  ([
    [80, 2.7, 0.8, 0.6, 0.8, 0.3, "#e8394a", "#ffe38a"],
    [100, 3.1, 0.55, 0.45, 0.55, -0.4, "#3aa0f0", "#ffffff"],
    [60, 3.2, 0.5, 0.7, 0.5, 0.8, "#f2b632", "#e8394a"],
    [150, 2.7, 0.7, 0.55, 0.65, 0.2, "#35b26a", "#ffe38a"],
    [20, 2.8, 0.75, 0.5, 0.7, -0.2, "#b15ce0", "#ffffff"],
  ] as const).forEach(([deg, r, w, h, d, rot, bx, rb]) => gift(polar(deg, r), w, h, d, rot, bx, rb));
  // pila de regalos a la derecha para equilibrar al tocadiscos
  const pile = scr(5.6, -0.8);
  gift(pile, 1.1, 0.8, 1.0, 0.2, "#e8394a", "#ffe38a");
  gift(pile.clone().add(new THREE.Vector3(0, 0.8, 0)), 0.8, 0.6, 0.75, -0.3, "#3aa0f0", "#ffffff");
  gift(pile.clone().add(new THREE.Vector3(0, 1.4, 0)), 0.5, 0.45, 0.5, 0.5, "#f2b632", "#35b26a");
  gift(pile.clone().add(scr(0.9, -0.6)), 0.6, 0.5, 0.6, 0.9, "#b15ce0", "#ffe38a");

  /* ----- Muñecos ----- */
  type Rig = { base: THREE.Group; dancer: THREE.Group; torso: THREE.Group; head: THREE.Group; armL?: THREE.Group; armR?: THREE.Group; hat?: THREE.Group; hatY: number; eyes: THREE.Object3D[]; scarf?: THREE.Material; band?: THREE.Material };
  const coal = "#15161d";
  const snowColor = pixel ? "#f2f5ff" : "#ffffff";
  const snowman = (pos: THREE.Vector3, scale: number, three: boolean, acc: "tophat" | "beanie" | "none", scarf: boolean, arms: boolean): Rig => {
    const base = new THREE.Group();
    base.position.copy(pos);
    base.scale.setScalar(scale);
    base.rotation.y = Math.atan2(camDirH.x * 30 - pos.x, camDirH.z * 30 - pos.z) * 0.85;
    const dancer = new THREE.Group();
    const torso = new THREE.Group();
    const head = new THREE.Group();
    base.add(dancer);
    dancer.add(torso);
    torso.add(head);
    const white = mat(snowColor);
    const black = mat(coal, { flat: true });
    const bodyR = three ? 1.0 : 0.85;
    const body = mesh(new THREE.SphereGeometry(bodyR, SEG, SEG / 2), white, 1);
    body.position.y = bodyR;
    dancer.add(body);
    let neckY = 0;
    if (three) {
      torso.position.y = 1.85;
      const mid = mesh(new THREE.SphereGeometry(0.72, SEG, SEG / 2), white, 1);
      mid.position.y = 0.5;
      torso.add(mid);
      for (const by of [0.38, 0.05, -0.28]) {
        const bt = mesh(new THREE.SphereGeometry(0.07, 8, 6), black, 0);
        bt.position.copy(new THREE.Vector3(0, by, 1).normalize().multiplyScalar(0.72).add(new THREE.Vector3(0, 0.5, 0)));
        torso.add(bt);
      }
      head.position.y = 1.12;
      neckY = 1.1;
    } else {
      torso.position.y = bodyR * 2 - 0.2;
      head.position.y = -0.05;
      for (const by of [0.4, 0.1]) {
        const bt = mesh(new THREE.SphereGeometry(0.07, 8, 6), black, 0);
        bt.position.copy(new THREE.Vector3(0, by, 1).normalize().multiplyScalar(bodyR).add(new THREE.Vector3(0, bodyR, 0)));
        dancer.add(bt);
      }
    }
    const hc = new THREE.Vector3(0, 0.42, 0);
    const hd = mesh(new THREE.SphereGeometry(0.48, SEG, SEG / 2), white, 1);
    hd.position.copy(hc);
    head.add(hd);
    const eyes: THREE.Object3D[] = [];
    for (const sx of [-1, 1]) {
      const e = mesh(new THREE.SphereGeometry(0.065, 8, 6), black, 0);
      e.position.copy(new THREE.Vector3(sx * 0.35, 0.28, 0.9).normalize().multiplyScalar(0.47).add(hc));
      head.add(e);
      eyes.push(e);
      const ch = mesh(new THREE.SphereGeometry(0.07, 8, 6), mat("#ff9fb5", { flat: true }), 0);
      ch.position.copy(new THREE.Vector3(sx * 0.55, -0.12, 0.85).normalize().multiplyScalar(0.46).add(hc));
      ch.scale.z = 0.4;
      head.add(ch);
    }
    for (let i = -2; i <= 2; i++) {
      const m = mesh(new THREE.SphereGeometry(0.035, 6, 4), black, 0);
      m.position.copy(new THREE.Vector3(Math.sin(i * 0.17), -0.3 + 0.03 * i * i, 1).normalize().multiplyScalar(0.48).add(hc));
      head.add(m);
    }
    const nose = mesh(new THREE.ConeGeometry(0.08, 0.45, 10).rotateX(Math.PI / 2), mat("#ff8b2c"), 0.6);
    nose.position.set(0, hc.y + 0.02, 0.66);
    head.add(nose);

    const rig: Rig = { base, dancer, torso, head, hatY: 0, eyes };
    if (acc === "tophat") {
      const hat = new THREE.Group();
      hat.position.y = 0.8;
      hat.rotation.z = 0.12;
      const hm = mat("#3d4266");
      const brim = mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.05, SEG), hm, 1);
      const top = mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.62, SEG), hm, 1);
      top.position.y = 0.33;
      rig.band = mat("#e8394a");
      const band = mesh(new THREE.CylinderGeometry(0.385, 0.385, 0.13, SEG), rig.band, 0);
      band.position.y = 0.1;
      hat.add(brim, top, band);
      head.add(hat);
      rig.hat = hat;
      rig.hatY = 0.8;
    } else if (acc === "beanie") {
      const hat = new THREE.Group();
      hat.position.y = 0.42;
      hat.rotation.z = -0.08;
      const dome = mesh(new THREE.SphereGeometry(0.53, SEG, SEG / 2, 0, TAU, 0, Math.PI / 2), mat("#d8c3a3"), 1);
      dome.position.y = 0.1;
      rig.band = mat("#e8394a");
      const cuff = mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.18, SEG), rig.band, 1);
      cuff.position.y = 0.1;
      const pom = mesh(new THREE.SphereGeometry(0.14, 12, 8), mat("#ffffff"), 1);
      pom.position.y = 0.66;
      hat.add(dome, cuff, pom);
      head.add(hat);
      rig.hat = hat;
      rig.hatY = 0.42;
    }
    if (scarf) {
      rig.scarf = mat("#e8394a");
      const ring = mesh(new THREE.TorusGeometry(0.46, 0.13, 8, SEG), rig.scarf, 1);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = neckY;
      const tail = mesh(new THREE.BoxGeometry(0.22, 0.7, 0.08), rig.scarf, 1);
      tail.position.set(0.32, neckY - 0.38, 0.45);
      tail.rotation.set(0.25, 0, 0.12);
      torso.add(ring, tail);
    }
    if (arms) {
      const wood = mat("#8a5a34");
      const makeArm = () => {
        const g = new THREE.Group();
        const a1 = mesh(new THREE.CylinderGeometry(0.035, 0.045, 1.15, 6).rotateZ(-Math.PI / 2 + 0.26).translate(0.55, 0.15, 0), wood, 0.8);
        const tw = mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.4, 5).rotateZ(-0.6).translate(1.0, 0.45, 0), wood, 0.6);
        const tw2 = mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.35, 5).rotateZ(-1.9).translate(1.18, 0.2, 0), wood, 0.6);
        g.add(a1, tw, tw2);
        return g;
      };
      const ay = three ? 0.78 : -0.45;
      const ax = three ? 0.6 : 0.72;
      rig.armR = makeArm();
      rig.armR.position.set(ax, ay, 0);
      rig.armL = makeArm();
      rig.armL.position.set(-ax, ay, 0);
      rig.armL.scale.x = -1;
      torso.add(rig.armR, rig.armL);
    }
    scene.add(base);
    return rig;
  };
  const rigs = [
    snowman(scr(-3.7, 1.2), 0.72, true, "tophat", true, true),
    snowman(scr(3.8, 1.0), 0.66, true, "beanie", false, true),
    snowman(scr(-2.3, -2.5), 0.66, false, "none", false, true),
    snowman(scr(2.5, -2.4), 0.7, false, "none", true, false),
  ];

  /* ----- Tocadiscos con la portada ----- */
  const cover = coverTexture();
  const tt = new THREE.Group();
  tt.position.copy(scr(-5.3, -1.4));
  tt.rotation.y = CAM_AZ + 0.3;
  tt.scale.setScalar(1.25);
  scene.add(tt);
  const wood = mat("#a8703f");
  const top = mesh(new THREE.BoxGeometry(2.0, 0.09, 1.3), wood, 1);
  top.position.y = 0.92;
  tt.add(top);
  for (const [x, z] of [[-0.88, -0.55], [0.88, -0.55], [-0.88, 0.55], [0.88, 0.55]]) {
    const leg = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.92, 6), wood, 0.8);
    leg.position.set(x, 0.46, z);
    tt.add(leg);
  }
  const plinth = mesh(new THREE.BoxGeometry(1.5, 0.28, 1.1), mat("#5a3a24"), 1);
  plinth.position.y = 1.1;
  tt.add(plinth);
  const platter = mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.04, SEG), mat("#b9c0cc"), 0.6);
  platter.position.set(-0.15, 1.26, 0);
  tt.add(platter);
  const vinyl = new THREE.Group();
  vinyl.position.set(-0.15, 1.29, 0);
  tt.add(vinyl);
  vinyl.add(mesh(new THREE.CylinderGeometry(0.49, 0.49, 0.02, SEG * 2), mat("#17171f"), 0));
  for (const r of [0.3, 0.38, 0.45]) {
    const g = mesh(new THREE.RingGeometry(r, r + 0.012, SEG * 2).rotateX(-Math.PI / 2), mat("#3a3a48", { flat: true }), 0);
    g.position.y = 0.011;
    vinyl.add(g);
  }
  const label = mesh(new THREE.CircleGeometry(0.2, SEG).rotateX(-Math.PI / 2), mat("#ffffff", { flat: true, map: cover.texture }), 0);
  label.position.y = 0.012;
  vinyl.add(label);
  const armPivot = new THREE.Group();
  armPivot.position.set(0.5, 1.3, -0.35);
  tt.add(armPivot);
  const armInner = new THREE.Group();
  armPivot.add(armInner);
  armInner.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 10), mat("#cfd5de"), 0.6));
  const armRod = mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.62, 6), mat("#e2e6ee"), 0.6);
  armRod.position.set(-0.06, 0.08, 0.3);
  armRod.rotation.set(Math.PI / 2, 0, 0.2);
  armInner.add(armRod);
  // funda con la portada, apoyada al lado
  const sleeve = new THREE.Group();
  sleeve.position.set(1.0, 0, 1.05);
  sleeve.rotation.set(-0.1, -0.25, 0, "YXZ");
  tt.add(sleeve);
  const sb = mesh(new THREE.BoxGeometry(1.3, 1.3, 0.04), mat("#efe8dc"), 1);
  sb.position.y = 0.65;
  sleeve.add(sb);
  const face = mesh(new THREE.PlaneGeometry(1.26, 1.26), mat("#ffffff", { flat: !pixel ? false : true, map: cover.texture }), 0);
  face.position.set(0, 0.65, 0.022);
  sleeve.add(face);

  /* ----- Nieve que cae ----- */
  const flakeN = 700;
  const fp: number[] = [];
  const fr: number[] = [];
  for (let i = 0; i < flakeN; i++) {
    fp.push((Math.random() - 0.5) * 30, Math.random() * 12, (Math.random() - 0.5) * 24);
    fr.push(Math.random(), Math.random(), Math.random());
  }
  const fg = new THREE.BufferGeometry();
  fg.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3));
  fg.setAttribute("aRand", new THREE.Float32BufferAttribute(fr, 3));
  const flakeU = { uFall: { value: 0 }, uTime: { value: 0 }, uSize: { value: 6 } };
  const flakes = new THREE.Points(fg, new THREE.ShaderMaterial({ vertexShader: FLAKE_VERT, fragmentShader: pixel ? FLAKE_FRAG_PIXEL : FLAKE_FRAG_COMIC, uniforms: flakeU }));
  flakes.frustumCulled = false;
  scene.add(flakes);

  /* ----- Animación ----- */
  const choreo = new Choreo(rigs.length);
  let fall = 0;
  let spin = 0;
  let armAngle = 0;
  let lastTrackAt = music.trackChangedAt;
  const blinkAt = rigs.map(() => 2 + Math.random() * 4);
  const applyPose = (r: Rig, p: Pose, extraSpin: number, hop: number) => {
    r.dancer.position.set(p.x, p.y + hop, 0);
    r.dancer.rotation.set(0, p.rotY + extraSpin, p.rotZ);
    r.dancer.scale.set(1 - p.sq * 0.5, 1 + p.sq, 1 - p.sq * 0.5);
    r.torso.rotation.set(p.torsoX, p.torsoY, p.torsoZ);
    r.head.rotation.set(p.headX, p.headY, p.headZ);
    r.armR?.rotation.set(0, p.armRy, p.armR);
    r.armL?.rotation.set(0, p.armLy, -p.armL);
    if (r.hat) r.hat.position.y = r.hatY + p.hat * 0.25;
  };

  // tubería del pixel art
  const PIX = 3; // tamaño del píxel en px CSS: más chico = más detalle
  const rt = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
  const pixMat = new THREE.ShaderMaterial({ vertexShader: PIX_VERT, fragmentShader: PIX_FRAG, uniforms: { tScene: { value: rt.texture }, uRes: { value: new THREE.Vector2() } }, depthTest: false });
  const post = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), pixMat);
  quad.frustumCulled = false;
  post.add(quad);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  return {
    scene,
    camera,
    render: (r) => {
      if (!pixel) {
        r.setRenderTarget(null);
        r.render(scene, camera);
        return;
      }
      r.setRenderTarget(rt);
      r.render(scene, camera);
      r.setRenderTarget(null);
      r.render(post, ortho);
    },
    resize: (w, h, dpr) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const rw = Math.max(1, Math.floor(w / PIX));
      const rh = Math.max(1, Math.floor(h / PIX));
      rt.setSize(rw, rh);
      pixMat.uniforms.uRes.value.set(rw, rh);
      flakeU.uSize.value = pixel ? Math.max(1, rh / 160) : 7 * dpr * (h / 800);
      comicCell.value = 6 * dpr;
    },
    update: (f) => {
      cover.update();
      // colores de la portada en bufandas y bandas
      rigs.forEach((r) => {
        if (r.scarf) (r.scarf.userData.color as THREE.Color).copy(f.pal.p);
        if (r.band) (r.band.userData.color as THREE.Color).copy(f.pal.s);
      });
      // luces del árbol por grupos, con envolvente suave
      const pulse = f.env * f.playing;
      ornaments.forEach(({ m, group }) => {
        const local = (((f.b - group + 0.04) % 3) + 3) % 3;
        const on = Math.min(1, local / 0.08) * Math.exp(-local * 2.2) * f.playing;
        setBright(m, 0.75 + on * 0.7);
      });
      setBright(starMat, 1 + pulse * 0.4);
      star.scale.setScalar(1 + pulse * 0.12);

      // cambio de canción: salto y giro
      if (music.trackChangedAt !== lastTrackAt) lastTrackAt = music.trackChangedAt;
      const since = (performance.now() - lastTrackAt) / 1000;
      const poses = choreo.poses(f.t, f.b, f.e, f.playing);
      rigs.forEach((r, i) => {
        const ti = since - i * 0.15;
        const u = ti > 0 && ti < 0.9 ? ti / 0.9 : ti >= 0.9 ? 1 : 0;
        const hop = ti > 0 && ti < 0.9 ? Math.sin(u * Math.PI) * 0.8 : 0;
        const sp = u * u * (3 - 2 * u) * TAU * (ti > 0 && ti < 0.9 ? 1 : 0);
        applyPose(r, poses[i], sp, hop);
        if (f.t > blinkAt[i]) {
          const bt = f.t - blinkAt[i];
          const s = bt < 0.14 ? Math.max(0.1, 1 - Math.sin((bt / 0.14) * Math.PI)) : 1;
          r.eyes.forEach((e) => e.scale.set(1, s, 1));
          if (bt > 0.14) blinkAt[i] = f.t + 2.5 + Math.random() * 4;
        }
      });

      spin += f.dt * f.playing * 3.49;
      vinyl.rotation.y = spin;
      const target = f.playing > 0.5 ? -0.42 : 0;
      armAngle += (target - armAngle) * (1 - Math.exp(-f.dt * 2));
      armInner.rotation.y = armAngle;

      fall += f.dt * (0.4 + f.playing * 0.5);
      flakeU.uFall.value = fall;
      flakeU.uTime.value = f.t;

      // cámara cercana, alta y hacia la derecha
      const dist = 14.5 * Math.max(1, 1.45 / camera.aspect);
      const az = CAM_AZ + 0.04 * Math.sin(f.t * 0.05);
      const el = 0.3;
      const look = new THREE.Vector3(0, 2.3, 0).add(scr(0, 0.5));
      camera.position.set(look.x + Math.sin(az) * Math.cos(el) * dist, look.y + Math.sin(el) * dist, look.z + Math.cos(az) * Math.cos(el) * dist);
      camera.lookAt(look);
      camera.updateMatrixWorld();
      comicLight.value.copy(lightDirWorld).transformDirection(camera.matrixWorldInverse);
    },
    dispose: () => {
      rt.dispose();
      pixMat.dispose();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          const m = o.material as THREE.Material | THREE.Material[];
          (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
        }
      });
    },
  };
}
