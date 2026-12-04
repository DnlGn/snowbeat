import * as THREE from "three";
import { currentBeat, currentProgress, hashString, music, type RGB } from "./store";
import { blob, Dots, GROUND_VERT, LIGHT_FRAG, LIGHT_VERT, LightSet, makeSolid, shade, type Shader, SNOW_FRAG, SNOW_VERT, SOLID_FRAG, sphere, TAU } from "./dots";
import { dancePose, idlePose, mixPose } from "./poses";
import { buildProps } from "./props";
import { Effects } from "./effects";
import { buildNeon } from "./neonScene";
import { buildSolid, type World } from "./solidScene";
import { view } from "./store";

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
  const camera = new THREE.PerspectiveCamera(46, 1, 0.1, 240);
  scene.add(camera); // el cielo cuelga de la cámara

  const shared = { uTime: { value: 0 }, uPixelRatio: { value: dpr }, uGlow: { value: 0 }, uProj: { value: 1000 } };
  const C = (hex: string) => new THREE.Color(hex);
  const snowWhite = C("#f4f8ff");
  const coal = C("#0b0e1a");

  // Posición base de la cámara: alta y hacia la derecha, como la ilustración
  const CAM_AZ = 0.42;
  const CAM_EL = 0.36;
  const camDirH = new THREE.Vector3(Math.sin(CAM_AZ), 0, Math.cos(CAM_AZ));
  // Coordenadas "de pantalla" sobre el suelo: sx hacia la derecha de la vista, sz hacia el fondo
  const scrRight = new THREE.Vector3(Math.cos(CAM_AZ), 0, -Math.sin(CAM_AZ));
  const scrFwd = camDirH.clone().negate();
  const scr = (sx: number, sz: number) => scrRight.clone().multiplyScalar(sx).addScaledVector(scrFwd, sz);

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
    makeSnowman({ pos: scr(-4.7, 1.0), scale: 0.66, balls: 3, accessory: "tophat", scarf: true, arms: true, faceMix: 0.2 }),
    makeSnowman({ pos: scr(4.6, 0.4), scale: 0.6, balls: 3, accessory: "beanie", scarf: false, arms: true, faceMix: 0.25 }),
    makeSnowman({ pos: scr(-3.4, -2.9), scale: 0.62, balls: 2, accessory: "none", scarf: false, arms: true, faceMix: 0.55 }),
    makeSnowman({ pos: scr(1.7, -4.2), scale: 0.66, balls: 2, accessory: "none", scarf: true, arms: false, faceMix: 0.15 }),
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
  const L = new LightSet();
  const addLight = (p: THREE.Vector3, size: number, pal: number, idx: number, bright = 1) => L.add(p, size, pal, idx, bright);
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
  void canes;
  ([[-5.6, 4.0, 2.3, 1], [5.7, 4.2, 2.4, -1], [-5.4, -4.6, 2.2, 1], [5.0, -4.9, 2.3, -1]] as const).forEach(([sx, sz, h, f], i) => cane(scr(sx, sz), h, f, i));

  // Cadena de luces sobre la nieve que rodea toda la escena, pasando por los bastones
  for (let i = 0; i < 180; i++) {
    const a = (i / 180) * TAU;
    // elipse más ancha que profunda, de bastón a bastón
    const rx = 6.6 + 0.2 * Math.sin(a * 4);
    const rz = 5.2 + 0.2 * Math.sin(a * 4);
    const ep = scr(Math.cos(a) * rx, Math.sin(a) * rz - 0.2);
    const lift = 0.12 + 0.1 * Math.abs(Math.sin(a * 8)); // pequeñas comba entre soportes
    addLight(ep.setY(lift), 0.7, 6 + (i % 4), orn++, 1);
  }
  for (let i = 0; i < 30; i++) {
    // lucecitas cálidas esparcidas entre los regalos
    const a = Math.random() * TAU;
    const r = 2.9 + Math.random() * 1.3;
    addLight(new THREE.Vector3(Math.cos(a) * r, 0.08, Math.sin(a) * r), 0.55, 3, orn++, 0.9);
  }
  const decoObj = makeSolid(deco, shared, {});
  scene.add(decoObj.pts);

  /* ---------- Escenografía lateral y tocadiscos ---------- */
  L.next = orn;
  const props = buildProps({ scene, shared, lights: L, scr, faceCam: CAM_AZ });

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
  // Aditivas que no tocan el canal alfa: el brillo se suma sin oscurecer el cielo
  // (importante para los estilos que procesan la imagen)
  const glowBlend = {
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  } as const;
  const lightMat = new THREE.ShaderMaterial({
    vertexShader: LIGHT_VERT,
    fragmentShader: LIGHT_FRAG,
    uniforms: lightU,
    transparent: true,
    depthWrite: false,
    ...glowBlend,
  });
  const lightPoints = (l: LightSet) => l.points(lightMat);
  scene.add(lightPoints(L));

  // Cielo: estrellas y luna en el fondo, pegadas a la cámara (franja superior)
  let S = new LightSet();
  const addSky = (x: number, y: number, size: number, pal: number, bright: number) => S.add(new THREE.Vector3(x, y, -60), size, pal, -100, bright);
  for (let i = 0; i < 420; i++) {
    const y = 12 + Math.pow(Math.random(), 0.8) * 14;
    const big = Math.random() < 0.06;
    addSky((Math.random() - 0.5) * 150, y, big ? 1.4 : 0.35 + Math.random() * 0.5, big ? [6, 8, 9, 4][i % 4] : 3, big ? 0.9 : 0.85);
  }
  camera.add(lightPoints(S));
  // luna creciente (objeto aparte para acomodarla según el ancho de pantalla)
  S = new LightSet();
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
  const step = 0.26;
  const glowPts = [{ pos: new THREE.Vector3(), strength: 1 }, ...props.glows];
  for (let x = -30; x <= 30; x += step) {
    for (let z = -30; z <= 30; z += step) {
      const px = x + (Math.random() - 0.5) * step * 0.9;
      const pz = z + (Math.random() - 0.5) * step * 0.9;
      const r = Math.hypot(px, pz);
      if (r > 30) continue;
      const y = 0.08 * Math.sin(px * 0.7) * Math.cos(pz * 0.6) + 0.04 * Math.sin(px * 1.9 + pz * 1.3) - 0.04;
      let glow = 0;
      for (const g of glowPts) {
        const dd = (px - g.pos.x) ** 2 + (pz - g.pos.z) ** 2;
        glow += g.strength * Math.exp(-dd / (g === glowPts[0] ? 18 : 3.5));
      }
      glow = Math.min(1, glow);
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
    uOpacity: { value: 1 },
  };
  const ground = new THREE.Points(
    groundD.geometry(),
    new THREE.ShaderMaterial({
      vertexShader: GROUND_VERT.replace("smoothstep(17.0, 7.0, r)", "smoothstep(30.0, 18.0, r)"),
      fragmentShader: SOLID_FRAG,
      uniforms: groundU,
      transparent: true,
      depthWrite: false,
    }),
  );
  ground.frustumCulled = false;
  scene.add(ground);

  /* ---------- Nieve ---------- */
  const isSmall = Math.min(window.innerWidth, window.innerHeight) < 500;
  const snowN = isSmall ? 1400 : 2600;
  const sp: number[] = [];
  const ss: number[] = [];
  const sr: number[] = [];
  for (let i = 0; i < snowN; i++) {
    sp.push((Math.random() - 0.5) * 44, Math.random() * 15, (Math.random() - 0.5) * 36);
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
    new THREE.ShaderMaterial({ vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG, uniforms: snowU, transparent: true, depthWrite: false, ...glowBlend }),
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

  const effects = new Effects(renderer, shared.uPixelRatio, shared.uTime);
  // Escenarios propios de cada estilo (se crean la primera vez que se eligen)
  const worlds: Partial<Record<"pixel" | "neon" | "semitono", World>> = {};
  let cssW = 1;
  let cssH = 1;
  const getWorld = (st: "pixel" | "neon" | "semitono") => {
    if (!worlds[st]) {
      worlds[st] = st === "neon" ? buildNeon() : buildSolid(st === "pixel" ? "pixel" : "comic");
      worlds[st]!.resize(cssW, cssH, dpr);
    }
    return worlds[st]!;
  };
  const resize = () => {
    const w = container.clientWidth;
    const h = container.clientHeight;
    renderer.setSize(w, h, false);
    effects.setSize(w, h);
    cssW = w;
    cssH = h;
    Object.values(worlds).forEach((wd) => wd?.resize(w, h, dpr));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    // píxeles por unidad de mundo a distancia 1: los puntos tienen tamaño real
    shared.uProj.value = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    // a 60 de distancia: media altura visible ≈ 21.8
    moonObj.position.set(Math.min(16, 25.5 * camera.aspect * 0.58), 18, 0);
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
    const dist = 19.5 * Math.max(1, 1.5 / aspect) - shared.uGlow.value * 0.2;
    const az = CAM_AZ + 0.05 * Math.sin(t * 0.04) + 0.03 * playing * Math.sin((b * Math.PI) / 8);
    const el = CAM_EL + 0.03 * Math.sin(t * 0.05);
    const look = scr(0, 2.2).setY(1.4);
    camera.position.set(Math.sin(az) * Math.cos(el) * dist, look.y + Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist);
    camera.lookAt(look);

    // el neón solo dibuja contornos de objetos: el suelo casi desaparece
    const gTarget = view.style === "neon" ? 0.1 : view.style === "semitono" ? 0.6 : 1;
    groundU.uOpacity.value += (gTarget - groundU.uOpacity.value) * Math.min(1, dt * 6);
    props.update(dt, t, Math.pow(0.5 + 0.5 * Math.cos(TAU * b), 3), playing);
    if (view.style === "puntos") {
      effects.render(scene, camera, "puntos", dpr);
    } else {
      const wd = getWorld(view.style);
      wd.update({ t, dt, b, env: Math.pow(0.5 + 0.5 * Math.cos(TAU * b), 3), e, playing, pal });
      wd.render(renderer);
    }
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
      effects.dispose();
      Object.values(worlds).forEach((wd) => wd?.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
