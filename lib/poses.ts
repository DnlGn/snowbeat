import { TAU } from "./dots";

/* ------------------------------------------------------------------ */
/*  Poses de baile                                                     */
/* ------------------------------------------------------------------ */

export type Pose = {
  x: number; y: number; rotY: number; rotZ: number; sq: number;
  torsoX: number; torsoY: number; torsoZ: number;
  headX: number; headY: number; headZ: number;
  armL: number; armR: number; armLy: number; armRy: number; hat: number;
};

const ZERO: Pose = { x: 0, y: 0, rotY: 0, rotZ: 0, sq: 0, torsoX: 0, torsoY: 0, torsoZ: 0, headX: 0, headY: 0, headZ: 0, armL: 0.25, armR: 0.25, armLy: 0, armRy: 0, hat: 0 };
const KEYS = Object.keys(ZERO) as (keyof Pose)[];

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  const o = { ...a };
  for (const k of KEYS) o[k] = a[k] + (b[k] - a[k]) * t;
  return o;
}

export const STYLE_NAMES = ["Balanceo", "Rebote", "Cabeceo", "Giro", "Saludo", "Twist"];

export function dancePose(style: number, b: number, e: number): Pose {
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

export function idlePose(t: number): Pose {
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
