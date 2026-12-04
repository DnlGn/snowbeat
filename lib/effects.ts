import * as THREE from "three";
import type { VisualStyle } from "./store";

/*
 * Estilos visuales: la escena se dibuja en una textura y un shader de
 * pantalla completa la convierte en pixel art, neón o semitono.
 * "puntos" dibuja directo, sin pasos extra.
 */

const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const PIXEL_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 quant(vec3 c, float n) { return floor(c * n + 0.5) / n; }
void main() {
  vec4 s = texture2D(tScene, vUv);
  // contorno oscuro en los bordes de los objetos, como en el pixel art
  float aN = texture2D(tScene, vUv + vec2(0.0, uTexel.y)).a;
  float aS = texture2D(tScene, vUv - vec2(0.0, uTexel.y)).a;
  float aE = texture2D(tScene, vUv + vec2(uTexel.x, 0.0)).a;
  float aW = texture2D(tScene, vUv - vec2(uTexel.x, 0.0)).a;
  float edge = step(0.6, s.a) * (1.0 - step(0.6, min(min(aN, aS), min(aE, aW))));
  float ae = max(s.a, max(max(s.r, s.g), s.b)); // las luces no escriben alfa
  vec3 c = s.rgb / max(ae, 0.001);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, 1.25);              // un poco más saturado
  c = quant(clamp(c, 0.0, 1.0), 6.0);      // paleta limitada
  c = mix(c, c * 0.35 + vec3(0.02, 0.03, 0.08), edge * 0.85);
  float a = ae > 0.55 ? 1.0 : ae > 0.2 ? 0.6 : 0.0;
  gl_FragColor = vec4(c * a, a);
}`;

const NEON_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
uniform float uTime;
varying vec2 vUv;
float lum(vec4 c) { return c.a * 0.8 + dot(c.rgb, vec3(0.299, 0.587, 0.114)) * 0.4; }
vec3 vivid(vec3 c) { float m = max(max(c.r, c.g), c.b); return m > 0.0 ? c / m : c; }
void main() {
  vec4 s = texture2D(tScene, vUv);
  // bordes (Sobel)
  vec2 t = uTexel * 1.0;
  float tl = lum(texture2D(tScene, vUv + vec2(-t.x, t.y)));
  float tc = lum(texture2D(tScene, vUv + vec2(0.0, t.y)));
  float tr = lum(texture2D(tScene, vUv + vec2(t.x, t.y)));
  float ml = lum(texture2D(tScene, vUv + vec2(-t.x, 0.0)));
  float mr = lum(texture2D(tScene, vUv + vec2(t.x, 0.0)));
  float bl = lum(texture2D(tScene, vUv + vec2(-t.x, -t.y)));
  float bc = lum(texture2D(tScene, vUv + vec2(0.0, -t.y)));
  float br = lum(texture2D(tScene, vUv + vec2(t.x, -t.y)));
  float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
  float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
  float edge = smoothstep(0.35, 1.1, length(vec2(gx, gy)));
  // resplandor: anillos de muestras
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    vec2 d = vec2(cos(a), sin(a));
    glow += texture2D(tScene, vUv + d * uTexel * 3.0).rgb;
    glow += texture2D(tScene, vUv + d * uTexel * 8.0).rgb * 0.7;
  }
  glow /= 20.4;
  vec3 base = s.rgb / max(max(s.a, max(max(s.r, s.g), s.b)), 0.001);
  vec3 line = vivid(base + 0.0001) * edge;
  vec3 c = line * 1.15 + glow * glow * 1.4 + s.rgb * 0.06;
  float a = clamp(max(max(c.r, c.g), c.b), 0.0, 1.0);
  gl_FragColor = vec4(c, a);
}`;

const HALFTONE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uRes;      // tamaño de salida en píxeles
uniform float uCell;    // tamaño de celda en píxeles
uniform vec2 uTexel;
varying vec2 vUv;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float dotMask(vec2 frag, float ang, out vec2 centerUv) {
  vec2 p = rot(ang) * frag;
  vec2 cell = floor(p / uCell) * uCell + uCell * 0.5;
  vec2 back = rot(-ang) * cell;
  centerUv = back / uRes;
  return length(p - cell) / uCell; // 0 en el centro, ~0.7 en la esquina
}
void main() {
  vec2 frag = vUv * uRes;
  vec2 cuv;
  float dist = dotMask(frag, 0.785, cuv);
  vec4 s = texture2D(tScene, cuv);
  float ae = max(s.a, max(max(s.r, s.g), s.b));
  vec3 col = s.rgb / max(ae, 0.001);
  float l = max(max(col.r, col.g), col.b) * ae;
  float r = sqrt(clamp(l, 0.0, 1.0)) * 0.74;
  float dotA = smoothstep(r, r - 0.08, dist);
  // tinta: contorno oscuro donde cambia la cobertura
  float aN = texture2D(tScene, vUv + vec2(0.0, uTexel.y * 2.0)).a;
  float aE = texture2D(tScene, vUv + vec2(uTexel.x * 2.0, 0.0)).a;
  float a0 = texture2D(tScene, vUv).a;
  float ink = clamp((abs(a0 - aN) + abs(a0 - aE)) * 2.5, 0.0, 1.0);
  vec3 c = col * 1.3;
  vec3 outC = c * dotA;
  float outA = max(dotA * step(0.02, ae), ink * 0.9);
  outC = mix(outC, vec3(0.02, 0.02, 0.06), ink * 0.9);
  gl_FragColor = vec4(outC * (outA > 0.0 ? 1.0 : 0.0), outA);
}`;

type StyleDef = { scale: number; sizeMul: number; mat: THREE.ShaderMaterial | null; filter: THREE.MagnificationTextureFilter };

export class Effects {
  private rt: THREE.WebGLRenderTarget;
  private quad: THREE.Mesh;
  private ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private post = new THREE.Scene();
  private styles: Record<VisualStyle, StyleDef>;
  private w = 1;
  private h = 1;
  private current: VisualStyle | null = null;

  constructor(private renderer: THREE.WebGLRenderer, private pixelRatio: THREE.IUniform, private time: THREE.IUniform) {
    this.rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true, type: THREE.UnsignedByteType });
    const mk = (frag: string, extra: Record<string, THREE.IUniform> = {}) =>
      new THREE.ShaderMaterial({
        vertexShader: QUAD_VERT,
        fragmentShader: frag,
        uniforms: { tScene: { value: this.rt.texture }, uTexel: { value: new THREE.Vector2() }, uTime: time, ...extra },
        transparent: true,
        depthTest: false,
        depthWrite: false,
        premultipliedAlpha: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      });
    this.styles = {
      puntos: { scale: 1, sizeMul: 1, mat: null, filter: THREE.LinearFilter },
      pixel: { scale: 0.2, sizeMul: 1.9, mat: mk(PIXEL_FRAG), filter: THREE.NearestFilter },
      neon: { scale: 0.3, sizeMul: 1.5, mat: mk(NEON_FRAG), filter: THREE.LinearFilter },
      semitono: { scale: 0.5, sizeMul: 1.35, mat: mk(HALFTONE_FRAG, { uRes: { value: new THREE.Vector2() }, uCell: { value: 7 } }), filter: THREE.LinearFilter },
    };
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.post.add(this.quad);
  }

  /** tamaño CSS del lienzo */
  setSize(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.current = null; // fuerza a recalcular el target
  }

  private prepare(style: VisualStyle, dpr: number) {
    const def = this.styles[style];
    // el pixel art usa píxeles de ~5 px CSS sin importar la densidad de pantalla
    const scale = style === "pixel" ? def.scale : def.scale * dpr;
    const rw = Math.max(1, Math.floor(this.w * scale));
    const rh = Math.max(1, Math.floor(this.h * scale));
    this.rt.setSize(rw, rh);
    this.rt.texture.magFilter = def.filter;
    this.rt.texture.minFilter = def.filter === THREE.NearestFilter ? THREE.NearestFilter : THREE.LinearFilter;
    this.rt.texture.needsUpdate = true;
    if (def.mat) {
      def.mat.uniforms.uTexel.value.set(1 / rw, 1 / rh);
      if (def.mat.uniforms.uRes) {
        def.mat.uniforms.uRes.value.set(this.w * dpr, this.h * dpr);
        def.mat.uniforms.uCell.value = 7 * dpr;
      }
      this.quad.material = def.mat;
    }
    this.current = style;
    return { def, scale };
  }

  render(scene: THREE.Scene, camera: THREE.Camera, style: VisualStyle, dpr: number) {
    const def = this.styles[style];
    if (!def.mat) {
      this.renderer.setRenderTarget(null);
      this.renderer.render(scene, camera);
      return;
    }
    const scale = style === "pixel" ? def.scale : def.scale * dpr;
    if (this.current !== style) this.prepare(style, dpr);
    // los puntos se dibujan en la textura: ajustar su tamaño a esa resolución
    const prev = this.pixelRatio.value;
    this.pixelRatio.value = scale * def.sizeMul;
    this.renderer.setRenderTarget(this.rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    this.pixelRatio.value = prev;
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.post, this.ortho);
  }

  dispose() {
    this.rt.dispose();
    Object.values(this.styles).forEach((s) => s.mat?.dispose());
    this.quad.geometry.dispose();
  }
}
