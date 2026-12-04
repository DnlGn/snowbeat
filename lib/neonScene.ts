import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { Choreo } from "./choreo";
import { coverTexture } from "./cover";
import type { Pose } from "./poses";
import { music } from "./store";
import type { FrameInfo } from "./solidScene";

/*
 * Neón: un letrero de tubos de luz sobre una pared de ladrillo oscura,
 * con piso mojado que refleja. Todo está en un plano frente a la cámara.
 */

const TAU = Math.PI * 2;
type V2 = [number, number];

/* ---------- Trazos ---------- */
class Path {
  segs: number[] = [];
  line(pts: V2[], closed = false) {
    for (let i = 0; i < pts.length - 1 + (closed ? 1 : 0); i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      this.segs.push(a[0], a[1], 0, b[0], b[1], 0);
    }
    return this;
  }
  arc(cx: number, cy: number, r: number, a0: number, a1: number, n = 40, ry = r) {
    const pts: V2[] = [];
    for (let i = 0; i <= n; i++) {
      const a = a0 + ((a1 - a0) * i) / n;
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * ry]);
    }
    return this.line(pts);
  }
  circle(cx: number, cy: number, r: number, n = 48, ry = r) {
    return this.arc(cx, cy, r, 0, TAU, n, ry);
  }
  rect(x: number, y: number, w: number, h: number) {
    return this.line([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);
  }
}

/** Tubo de neón: núcleo claro + halo de color, con brillo controlable */
class Tube {
  core: LineMaterial;
  halo: LineMaterial;
  obj = new THREE.Group();
  constructor(path: Path, public color: THREE.Color, width = 1) {
    const geo = new LineSegmentsGeometry().setPositions(path.segs);
    this.halo = new LineMaterial({ color: color.clone(), linewidth: 9 * width, transparent: true, opacity: 0.28, depthWrite: false });
    this.core = new LineMaterial({ color: color.clone().lerp(new THREE.Color(1, 1, 1), 0.55), linewidth: 2.6 * width, transparent: true, depthWrite: false });
    const h = new LineSegments2(geo, this.halo);
    const c = new LineSegments2(geo, this.core);
    h.frustumCulled = c.frustumCulled = false;
    this.obj.add(h, c);
    (this.halo.userData as { w: number }).w = 9 * width;
    (this.core.userData as { w: number }).w = 2.6 * width;
  }
  set(k: number) {
    this.halo.color.copy(this.color).multiplyScalar(k);
    this.core.color.copy(this.color).lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(k);
    this.halo.opacity = 0.28 * Math.min(1, k);
  }
  setColor(c: THREE.Color) {
    this.color.copy(c);
  }
}

/* ---------- Composición final ---------- */
const QUAD_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const BLUR_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv).rgb * 0.16;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 0.5236;
    vec2 d = vec2(cos(a), sin(a));
    c += texture2D(tSrc, vUv + d * uTexel * 2.0).rgb * 0.05;
    c += texture2D(tSrc, vUv + d * uTexel * 5.0).rgb * 0.02;
  }
  gl_FragColor = vec4(c * 1.15, 1.0);
}`;

const COMP_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBlur;
uniform float uHorizon;   // altura del piso en coordenadas de pantalla (0..1)
uniform float uAspect;
uniform float uTime;
uniform float uPulse;
varying vec2 vUv;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 45758.5); }
vec3 wall(vec2 uv) {
  vec2 p = vec2(uv.x * uAspect, uv.y) * 15.0;
  float row = floor(p.y);
  p.x += mod(row, 2.0) * 0.5;
  vec2 f = fract(p * vec2(0.5, 1.0));
  float mortar = step(0.94, f.y) + step(0.96, f.x);
  float n = hash(floor(p * vec2(0.5, 1.0)));
  vec3 brick = mix(vec3(0.075, 0.035, 0.06), vec3(0.11, 0.05, 0.075), n);
  return mix(brick, vec3(0.02, 0.015, 0.025), clamp(mortar, 0.0, 1.0));
}
void main() {
  vec4 s = texture2D(tScene, vUv);
  vec3 blur = texture2D(tBlur, vUv).rgb;
  vec3 bg;
  vec3 refl = vec3(0.0);
  if (vUv.y > uHorizon) {
    bg = wall(vUv);
  } else {
    // piso mojado: reflejo con ondas
    float d = uHorizon - vUv.y;
    vec2 m = vec2(vUv.x + sin(vUv.y * 140.0 + uTime * 2.0) * 0.0025 * (0.4 + d * 4.0), uHorizon + d);
    refl = (texture2D(tScene, m).rgb * 0.45 + texture2D(tBlur, m).rgb * 0.9) * (1.0 - smoothstep(0.0, 0.28, d));
    bg = mix(vec3(0.03, 0.025, 0.045), vec3(0.01, 0.01, 0.02), smoothstep(0.0, 0.3, d));
  }
  // el resplandor ilumina la pared
  vec3 lit = bg * (0.55 + dot(blur, vec3(0.33)) * 5.0) + bg * uPulse * 0.25;
  vec3 c = lit + refl + s.rgb + blur * 1.2;
  gl_FragColor = vec4(c, 1.0);
}`;

export type NeonWorld = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update: (f: FrameInfo) => void;
  resize: (w: number, h: number, dpr: number) => void;
  render: (r: THREE.WebGLRenderer) => void;
  dispose: () => void;
};

export function buildNeon(): NeonWorld {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  const tubes: Tube[] = [];
  const C = (h: string) => new THREE.Color(h);
  const tube = (p: Path, color: string | THREE.Color, parent: THREE.Object3D, width = 1) => {
    const t = new Tube(p, new THREE.Color(color), width);
    parent.add(t.obj);
    tubes.push(t);
    return t;
  };

  /* ----- Árbol ----- */
  const tree = new THREE.Group();
  scene.add(tree);
  const tiers = [
    { y: 0.6, h: 2.1, w: 2.3 },
    { y: 2.0, h: 1.9, w: 1.85 },
    { y: 3.3, h: 1.7, w: 1.4 },
    { y: 4.5, h: 1.6, w: 0.95 },
  ];
  const treeP = new Path();
  tiers.forEach((t, i) => {
    // piso dentado, como ramas
    const pts: V2[] = [[-t.w, t.y]];
    const teeth = 5 - Math.min(i, 2);
    for (let k = 1; k <= teeth; k++) {
      const x = -t.w + ((2 * t.w) / teeth) * k;
      pts.push([x - t.w / teeth, t.y + 0.22], [x, t.y]);
    }
    treeP.line([[-t.w, t.y], [0, t.y + t.h], [t.w, t.y]]);
    treeP.line(pts);
  });
  tube(treeP, "#39ff88", tree, 1.1);
  // guirnaldas
  const garland = new Path();
  tiers.forEach((t) => garland.arc(0, t.y + t.h * 0.45 + 0.6, t.w * 0.75, Math.PI * 1.15, Math.PI * 1.85, 24, 0.55));
  tube(garland, "#ffcf3f", tree, 0.7);
  // tronco y troncos
  const trunk = new Path().rect(-0.35, -0.0, 0.7, 0.6).line([[-1.9, 0.05], [-0.6, 0.35]]).line([[1.9, 0.05], [0.6, 0.35]]);
  tube(trunk, "#ff9a3c", tree, 0.9);
  // esferas
  const ornaments: { t: Tube; g: number }[] = [];
  const ornCols = ["#ff3b6b", "#3bd5ff", "#ffd83b", "#b46bff", "#ff7a3b"];
  let oi = 0;
  tiers.forEach((t) => {
    const n = Math.max(2, Math.round(t.w * 1.8));
    for (let k = 0; k < n; k++) {
      const x = -t.w * 0.75 + ((t.w * 1.5) / Math.max(1, n - 1)) * k;
      const y = t.y + 0.55 + (k % 2) * 0.35;
      const p = new Path().circle(x, y, 0.14, 16);
      ornaments.push({ t: tube(p, ornCols[oi % ornCols.length], tree, 0.8), g: oi % 3 });
      oi++;
    }
  });
  // estrella
  const starP = new Path();
  const sp: V2[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.25 : 0.6;
    const a = (i / 10) * TAU + Math.PI / 2;
    sp.push([Math.cos(a) * r, 6.55 + Math.sin(a) * r]);
  }
  starP.line(sp, true);
  const star = tube(starP, "#ffe14a", tree, 1.2);

  /* ----- Muñecos ----- */
  type Rig = { base: THREE.Group; dancer: THREE.Group; torso: THREE.Group; head: THREE.Group; armL?: THREE.Group; armR?: THREE.Group; hat?: THREE.Group; hatY: number; eyes: THREE.Group; scarf?: Tube; band?: Tube };
  const snowman = (x: number, scale: number, three: boolean, acc: "tophat" | "beanie" | "none", scarf: boolean, arms: boolean): Rig => {
    const base = new THREE.Group();
    base.position.set(x, 0, 0.6);
    base.scale.setScalar(scale);
    scene.add(base);
    const dancer = new THREE.Group();
    const torso = new THREE.Group();
    const head = new THREE.Group();
    base.add(dancer);
    dancer.add(torso);
    torso.add(head);
    const white = "#d9fbff";
    const bodyR = three ? 1.0 : 0.85;
    tube(new Path().circle(0, bodyR, bodyR), white, dancer);
    let neck = 0;
    if (three) {
      torso.position.y = 1.85;
      tube(new Path().circle(0, 0.5, 0.72), white, torso);
      const bt = new Path();
      [0.75, 0.45, 0.15].forEach((y) => bt.circle(0, y, 0.06, 10));
      tube(bt, "#7af0ff", torso, 0.7);
      head.position.y = 1.12;
      neck = 1.1;
    } else {
      torso.position.y = bodyR * 2 - 0.2;
      head.position.y = -0.05;
      const bt = new Path();
      [1.3, 0.95].forEach((y) => bt.circle(0, y, 0.06, 10));
      tube(bt, "#7af0ff", dancer, 0.7);
    }
    tube(new Path().circle(0, 0.42, 0.48), white, head);
    const eyes = new THREE.Group();
    eyes.position.set(0, 0.52, 0);
    head.add(eyes);
    tube(new Path().circle(-0.16, 0, 0.05, 8).circle(0.16, 0, 0.05, 8), "#ffffff", eyes, 0.8);
    tube(new Path().arc(0, 0.38, 0.22, Math.PI * 1.15, Math.PI * 1.85, 14), "#ff6bd6", head, 0.8); // sonrisa
    tube(new Path().line([[0.02, 0.44], [0.42, 0.38], [0.02, 0.36]]), "#ff8a2a", head, 0.9); // zanahoria
    const rig: Rig = { base, dancer, torso, head, hatY: 0, eyes };
    if (acc === "tophat") {
      const hat = new THREE.Group();
      hat.position.y = 0.82;
      hat.rotation.z = 0.12;
      tube(new Path().line([[-0.6, 0], [0.6, 0]]).rect(-0.36, 0, 0.72, 0.62), "#b46bff", hat);
      rig.band = tube(new Path().line([[-0.36, 0.14], [0.36, 0.14]]), "#ff3b6b", hat, 0.8);
      head.add(hat);
      rig.hat = hat;
      rig.hatY = 0.82;
    } else if (acc === "beanie") {
      const hat = new THREE.Group();
      hat.position.y = 0.6;
      tube(new Path().arc(0, 0, 0.5, 0, Math.PI, 24).circle(0, 0.62, 0.12, 14), "#ffb86b", hat);
      rig.band = tube(new Path().rect(-0.52, -0.12, 1.04, 0.16), "#ff3b6b", hat, 0.9);
      head.add(hat);
      rig.hat = hat;
      rig.hatY = 0.6;
    }
    if (scarf) {
      rig.scarf = tube(new Path().line([[-0.45, neck], [0.45, neck]]).line([[0.25, neck], [0.38, neck - 0.6], [0.2, neck - 0.62]]), "#ff3b6b", torso);
    }
    if (arms) {
      const mk = () => {
        const g = new THREE.Group();
        tube(new Path().line([[0, 0], [1.1, 0.3]]).line([[0.75, 0.2], [0.95, 0.5]]).line([[1.1, 0.3], [1.35, 0.4]]).line([[1.1, 0.3], [1.3, 0.12]]), "#ff9a3c", g, 0.9);
        return g;
      };
      const ay = three ? 0.78 : -0.45;
      const ax = three ? 0.62 : 0.8;
      rig.armR = mk();
      rig.armR.position.set(ax, ay, 0);
      rig.armL = mk();
      rig.armL.position.set(-ax, ay, 0);
      rig.armL.scale.x = -1;
      torso.add(rig.armL, rig.armR);
    }
    return rig;
  };
  const rigs = [
    snowman(-4.8, 0.82, true, "tophat", true, true),
    snowman(4.9, 0.8, true, "beanie", false, true),
    snowman(-2.9, 0.75, false, "none", false, true),
    snowman(3.0, 0.75, false, "none", true, false),
  ];

  /* ----- Regalos ----- */
  const gifts = new THREE.Group();
  gifts.position.z = 0.9;
  scene.add(gifts);
  const gift = (x: number, y: number, w: number, h: number, color: string, rib: string) => {
    tube(new Path().rect(x - w / 2, y, w, h), color, gifts);
    tube(new Path().line([[x, y], [x, y + h]]).line([[x - w / 2, y + h * 0.55], [x + w / 2, y + h * 0.55]]).circle(x - 0.14, y + h + 0.1, 0.12, 12).circle(x + 0.14, y + h + 0.1, 0.12, 12), rib, gifts, 0.75);
  };
  gift(-1.1, 0.0, 0.8, 0.6, "#ff3b6b", "#ffe14a");
  gift(1.2, 0.0, 0.7, 0.75, "#3bd5ff", "#ffffff");
  gift(0.05, 0.0, 0.55, 0.42, "#b46bff", "#39ff88");
  // pila a la derecha
  gift(7.5, 0.0, 1.2, 0.85, "#ff3b6b", "#ffe14a");
  gift(7.5, 0.95, 0.85, 0.65, "#3bd5ff", "#ffffff");
  gift(7.5, 1.75, 0.55, 0.45, "#39ff88", "#ff3b6b");

  /* ----- Tocadiscos y portada ----- */
  const tt = new THREE.Group();
  tt.position.set(-7.5, 0, 0.4);
  scene.add(tt);
  tube(new Path().line([[-1.2, 1.0], [1.2, 1.0]]).line([[-1.0, 1.0], [-1.0, 0]]).line([[1.0, 1.0], [1.0, 0]]), "#ff9a3c", tt);
  tube(new Path().rect(-0.95, 1.05, 1.9, 0.32), "#3bd5ff", tt);
  // vinilo visto en perspectiva (elipse) con brillos que giran
  const disc = new THREE.Group();
  disc.position.set(-0.15, 1.5, 0);
  tt.add(disc);
  tube(new Path().circle(0, 0, 0.75, 48, 0.2), "#ff6bd6", disc);
  const shine = new THREE.Group();
  disc.add(shine);
  const shineP = new Path().arc(0, 0, 0.5, 0.2, 0.9, 10, 0.13).arc(0, 0, 0.5, Math.PI + 0.2, Math.PI + 0.9, 10, 0.13);
  const shineT = tube(shineP, "#ffffff", shine, 0.6);
  const arm = new THREE.Group();
  arm.position.set(0.75, 1.45, 0);
  tt.add(arm);
  tube(new Path().line([[0, 0], [0, 0.35], [-0.7, 0.2]]), "#d9fbff", arm, 0.8);
  // notas musicales que suben al sonar
  const notes: { g: THREE.Group; off: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    tt.add(g);
    const p = new Path().circle(0, 0, 0.11, 12).line([[0.11, 0], [0.11, 0.42], [0.3, 0.32]]);
    tube(p, ["#ffe14a", "#3bd5ff", "#ff6bd6"][i], g, 0.8);
    notes.push({ g, off: i / 3 });
  }
  // cuadro con la portada colgado en la pared
  const cover = coverTexture();
  const frame = new THREE.Group();
  frame.position.set(-7.2, 5.5, -0.2);
  scene.add(frame);
  const coverMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.5, 2.5), new THREE.MeshBasicMaterial({ map: cover.texture, color: new THREE.Color(0.85, 0.85, 0.85) }));
  frame.add(coverMesh);
  const frameT = tube(new Path().rect(-1.4, -1.4, 2.8, 2.8), "#ff6bd6", frame, 1.1);

  /* ----- Luna y estrellas (equilibran el lado derecho) ----- */
  const sky = new THREE.Group();
  sky.position.set(6.9, 6.3, -0.3);
  scene.add(sky);
  tube(new Path().arc(0, 0, 1.1, Math.PI * 0.35, Math.PI * 1.65, 40).arc(0.45, 0, 0.85, Math.PI * 0.58, Math.PI * 1.42, 30), "#ffe14a", sky);
  const twinkles: Tube[] = [];
  ([[-2.2, 1.2], [1.6, 1.3], [-1.0, -1.3], [2.0, -0.8], [-12.5, 0.4], [-8.4, 2.0]] as V2[]).forEach(([x, y], i) => {
    const s = 0.18 + (i % 2) * 0.08;
    twinkles.push(tube(new Path().line([[x - s, y], [x + s, y]]).line([[x, y - s], [x, y + s]]), "#d9fbff", sky, 0.7));
  });

  /* ----- Postproceso: resplandor, pared y reflejo ----- */
  const rtScene = new THREE.WebGLRenderTarget(1, 1);
  const rtBlur = new THREE.WebGLRenderTarget(1, 1);
  const blurMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: BLUR_FRAG, uniforms: { tSrc: { value: rtScene.texture }, uTexel: { value: new THREE.Vector2() } }, depthTest: false });
  const compU = {
    tScene: { value: rtScene.texture },
    tBlur: { value: rtBlur.texture },
    uHorizon: { value: 0.25 },
    uAspect: { value: 1.6 },
    uTime: { value: 0 },
    uPulse: { value: 0 },
  };
  const compMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: COMP_FRAG, uniforms: compU, depthTest: false });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blurMat);
  quad.frustumCulled = false;
  const post = new THREE.Scene();
  post.add(quad);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /* ----- Animación ----- */
  const choreo = new Choreo(rigs.length);
  const flicker = tubes.map(() => ({ until: 0, next: 4 + Math.random() * 20 }));
  let spin = 0;
  let armA = 0;
  const blinkAt = rigs.map(() => 2 + Math.random() * 4);
  const applyPose = (r: Rig, p: Pose, hop: number) => {
    // en el letrero solo hay movimiento en el plano
    r.dancer.position.set(p.x, p.y + hop, 0);
    r.dancer.rotation.set(0, 0, p.rotZ + Math.sin(p.rotY) * 0.15);
    r.dancer.scale.set(1 - p.sq * 0.5, 1 + p.sq, 1);
    r.torso.rotation.set(0, 0, p.torsoZ + p.torsoY * 0.2);
    r.head.rotation.set(0, 0, p.headZ + p.headY * 0.2 - p.headX * 0.1);
    r.armR?.rotation.set(0, 0, p.armR);
    r.armL?.rotation.set(0, 0, -p.armL);
    if (r.hat) r.hat.position.y = r.hatY + p.hat * 0.25;
  };

  let W = 1, H = 1, DPR = 1;
  return {
    scene,
    camera,
    resize: (w, h, dpr) => {
      W = w;
      H = h;
      DPR = dpr;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      rtScene.setSize(Math.floor(w * dpr), Math.floor(h * dpr));
      rtBlur.setSize(Math.max(1, Math.floor((w * dpr) / 4)), Math.max(1, Math.floor((h * dpr) / 4)));
      blurMat.uniforms.uTexel.value.set(4 / (w * dpr), 4 / (h * dpr));
      compU.uAspect.value = w / h;
      tubes.forEach((t) => {
        t.core.resolution.set(w * dpr, h * dpr);
        t.halo.resolution.set(w * dpr, h * dpr);
        t.core.linewidth = (t.core.userData as { w: number }).w * dpr * (h / 800);
        t.halo.linewidth = (t.halo.userData as { w: number }).w * dpr * (h / 800);
      });
    },
    update: (f) => {
      cover.update();
      const pulse = f.env * f.playing;
      // parpadeo ocasional de algún tubo, como un letrero real
      tubes.forEach((t, i) => {
        const fl = flicker[i];
        if (f.t > fl.next) {
          fl.until = f.t + 0.08 + Math.random() * 0.25;
          fl.next = f.t + 6 + Math.random() * 25;
        }
        const k = f.t < fl.until ? (Math.random() < 0.5 ? 0.15 : 0.7) : 1;
        t.set(k * (0.85 + pulse * 0.35));
      });
      ornaments.forEach(({ t, g }) => {
        const local = (((f.b - g + 0.04) % 3) + 3) % 3;
        const on = Math.min(1, local / 0.08) * Math.exp(-local * 2.2) * f.playing;
        t.set(0.55 + on * 1.1);
      });
      star.set(1 + pulse * 0.8);
      twinkles.forEach((t, i) => t.set(0.5 + 0.5 * Math.sin(f.t * (1.3 + i * 0.37) + i)));
      rigs.forEach((r) => {
        if (r.scarf) r.scarf.setColor(f.pal.p.clone().lerp(new THREE.Color(1, 1, 1), 0.1));
        if (r.band) r.band.setColor(f.pal.s.clone());
      });
      frameT.setColor(f.pal.a.clone());

      const since = (performance.now() - music.trackChangedAt) / 1000;
      const poses = choreo.poses(f.t, f.b, f.e, f.playing);
      rigs.forEach((r, i) => {
        const ti = since - i * 0.15;
        const hop = ti > 0 && ti < 0.8 ? Math.sin((ti / 0.8) * Math.PI) * 0.9 : 0;
        applyPose(r, poses[i], hop);
        if (f.t > blinkAt[i]) {
          const bt = f.t - blinkAt[i];
          r.eyes.scale.y = bt < 0.14 ? Math.max(0.1, 1 - Math.sin((bt / 0.14) * Math.PI)) : 1;
          if (bt > 0.14) blinkAt[i] = f.t + 2.5 + Math.random() * 4;
        }
      });
      // vinilo, brazo y notas
      spin += f.dt * f.playing * 3.49;
      shine.rotation.z = 0; // la elipse se simula con escala: rotamos los brillos en su plano
      shine.scale.set(Math.cos(spin) * 1, 1, 1);
      shineT.set(0.5 + 0.5 * Math.abs(Math.cos(spin)));
      armA += ((f.playing > 0.5 ? 0.35 : 0) - armA) * (1 - Math.exp(-f.dt * 2));
      arm.rotation.z = armA;
      notes.forEach((n, i) => {
        const u = (f.t * 0.35 + n.off) % 1;
        n.g.position.set(-0.4 + i * 0.4 + Math.sin(u * 6 + i) * 0.2, 1.9 + u * 2.4, 0);
        n.g.visible = f.playing > 0.3;
        n.g.scale.setScalar(Math.sin(u * Math.PI) * 1.1);
      });

      // cámara frontal, apenas respira
      camera.position.set(0.4 * Math.sin(f.t * 0.05), 3.3, 15.8 * Math.max(1, 1.5 / camera.aspect));
      camera.lookAt(0, 3.0, 0);
      camera.updateMatrixWorld();
      const hz = new THREE.Vector3(0, 0, 0.6).project(camera);
      compU.uHorizon.value = hz.y * 0.5 + 0.5;
      compU.uTime.value = f.t;
      compU.uPulse.value = pulse;
    },
    render: (r) => {
      void W; void H; void DPR;
      r.setRenderTarget(rtScene);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.render(scene, camera);
      quad.material = blurMat;
      r.setRenderTarget(rtBlur);
      r.render(post, ortho);
      quad.material = compMat;
      r.setRenderTarget(null);
      r.render(post, ortho);
    },
    dispose: () => {
      rtScene.dispose();
      rtBlur.dispose();
      blurMat.dispose();
      compMat.dispose();
      tubes.forEach((t) => {
        t.core.dispose();
        t.halo.dispose();
      });
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof LineSegments2) o.geometry.dispose();
      });
    },
  };
}
