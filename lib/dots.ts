import * as THREE from "three";

// Colores tal cual (sin conversión lineal) para que coincidan con los hex
THREE.ColorManagement.enabled = false;

/* ------------------------------------------------------------------ */
/*  Shaders                                                            */
/* ------------------------------------------------------------------ */

// Puntos "sólidos" (muñeco, árboles, suelo) con efecto de dispersión
export const SOLID_VERT = /* glsl */ `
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

export const SOLID_FRAG = /* glsl */ `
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
export const LIGHT_VERT = /* glsl */ `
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

export const LIGHT_FRAG = /* glsl */ `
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
export const GROUND_VERT = /* glsl */ `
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
export const SNOW_VERT = /* glsl */ `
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

export const SNOW_FRAG = /* glsl */ `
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

export const LIGHT_DIR = new THREE.Vector3(-0.5, 0.7, 0.6).normalize();
const tmpV = new THREE.Vector3();

export class Dots {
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
export type Shader = (c: THREE.Color, n: THREE.Vector3, amb?: number) => THREE.Color;

export function shade(base: THREE.Color, normal: THREE.Vector3, amb = 0.42, L = LIGHT_DIR) {
  const k = amb + (1 - amb) * Math.max(0, normal.dot(L));
  return base.clone().multiplyScalar(k);
}

export function sphere(d: Dots, center: THREE.Vector3, r: number, n: number, base: THREE.Color, size: number, sh: Shader = shade, vary = 0.08) {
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

export function blob(d: Dots, center: THREE.Vector3, r: number, n: number, c: THREE.Color, size: number) {
  for (let i = 0; i < n; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(r * Math.cbrt(Math.random()));
    d.add(v.add(center), c, size);
  }
}

export function makeSolid(d: Dots, shared: Record<string, THREE.IUniform>, opts: { tint?: boolean; twinkle?: number; scatter?: THREE.IUniform } = {}) {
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


export const TAU = Math.PI * 2;

/** Conjunto de luces aditivas (esferas, guirnaldas, faroles, cielo) */
export class LightSet {
  pos: number[] = [];
  size: number[] = [];
  pal: number[] = [];
  idx: number[] = [];
  bright: number[] = [];
  rand: number[] = [];
  next = 0; // contador para la persecución al ritmo
  add(p: THREE.Vector3, size: number, pal: number, idx: number, bright = 1) {
    this.pos.push(p.x, p.y, p.z);
    this.size.push(size * 0.3);
    this.pal.push(pal);
    this.idx.push(idx);
    this.bright.push(bright);
    this.rand.push(Math.random(), Math.random(), Math.random());
  }
  /** luz que participa de la persecución al ritmo */
  chase(p: THREE.Vector3, size: number, pal: number, bright = 1) {
    this.add(p, size, pal, this.next++, bright);
  }
  points(mat: THREE.Material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("aSize", new THREE.Float32BufferAttribute(this.size, 1));
    g.setAttribute("aPal", new THREE.Float32BufferAttribute(this.pal, 1));
    g.setAttribute("aIdx", new THREE.Float32BufferAttribute(this.idx, 1));
    g.setAttribute("aBright", new THREE.Float32BufferAttribute(this.bright, 1));
    g.setAttribute("aRand", new THREE.Float32BufferAttribute(this.rand, 3));
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    return p;
  }
}
