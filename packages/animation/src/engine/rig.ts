import { lerp, rad, TAU, type P } from "./math.ts";

/** Limb angles in degrees. 0 hangs straight down, positive swings forward (the way the figure faces). `lean` tilts the spine forward. */
interface Pose { lean: number; neck: number; aF: P; aB: P; lF: P; lB: P; roll: number }
const pose = (o: Partial<Pose>): Pose => ({ lean: 0, neck: 0, aF: [8, 14], aB: [-10, 0], lF: [5, 1], lB: [-6, -3], roll: 0, ...o });
type PoseFn = (t: number) => Pose;
const s = (t: number, hz: number, ph = 0) => Math.sin(t * hz * TAU + ph);
const stride = (t: number, hz: number, a: number, bend: number, lean: number, arm: number): Pose => {
  const p = t * hz * TAU, k = Math.sin(p), leg = (q: number): P => { const th = Math.sin(q) * a; return [th, th - Math.max(0, Math.cos(q)) * bend - 4]; };
  return pose({ lean, lF: leg(p), lB: leg(p + Math.PI), aF: [-k * arm, -k * arm + bend * 0.45], aB: [k * arm, k * arm + bend * 0.45] });
};
/** Strides a second of everything that goes on foot; a foot comes down twice in each. */
export const STRIDES: Record<string, number> = { walk: 0.95, run: 1.7, sneak: 0.55, crawl: 0.8 };
const TABLE = {
  stand: (t) => pose({ lean: s(t, 0.22) * 0.8, aF: [7 + s(t, 0.2) * 1.5, 14], neck: s(t, 0.13) * 2 }),
  walk: (t) => stride(t, 0.95, 26, 42, 4, 24),
  run: (t) => stride(t, 1.7, 46, 88, 20, 52),
  sneak: (t) => ({ ...stride(t, 0.55, 34, 70, 26, 12), aF: [52, 118] as P, aB: [38, 105] as P }),
  crawl: (t) => pose({ lean: 82, neck: -48, aF: [s(t, 0.8) * 24, s(t, 0.8) * 10], aB: [-s(t, 0.8) * 24, -s(t, 0.8) * 10], lF: [s(t, 0.8) * 18 + 6, -84], lB: [-s(t, 0.8) * 18 + 6, -84] }),
  sit: (t) => pose({ lean: 3 + s(t, 0.2) * 0.8, aF: [28, 74], aB: [22, 66], lF: [86, 2], lB: [78, -4] }),
  slump: (t) => pose({ lean: 22, neck: 34 + s(t, 0.18) * 3, aF: [16, 8], aB: [-14, -4], lF: [94, 82], lB: [118, 24] }),
  crouch: () => pose({ lean: 40, neck: -22, aF: [42, 74], aB: [30, 60], lF: [98, -32], lB: [82, -44] }),
  kneel: () => pose({ lean: 8, neck: 12, aF: [28, 66], aB: [18, 58], lF: [88, 0], lB: [2, -86] }),
  cower: (t) => pose({ lean: 46 + s(t, 7) * 1.2, neck: 30, aF: [128, 208], aB: [116, 214], lF: [108, -26], lB: [92, -40] }),
  lie: (t) => pose({ roll: -90, neck: -4, aF: [10 + s(t, 0.2), 12], aB: [-8, -4], lF: [4, 0], lB: [-3, -6] }),
  reach: (t) => pose({ lean: 12, aF: [84 + s(t, 0.5) * 3, 92], aB: [-16, 0], lF: [14, 6], lB: [-14, -18] }),
  point: () => pose({ lean: 3, aF: [88, 90], aB: [-10, 6] }),
  "arms-up": (t) => pose({ aF: [158 + s(t, 2) * 6, 172], aB: [-158 - s(t, 2) * 6, -172], lF: [12, 8], lB: [-12, -8] }),
  shrug: (t) => pose({ neck: 9, aF: [34, 118 + s(t, 0.6) * 4], aB: [-34, -118 - s(t, 0.6) * 4] }),
  think: () => pose({ lean: 4, neck: 9, aF: [36, 158], aB: [24, 84] }),
  "hands-on-head": (t) => pose({ lean: s(t, 1.2) * 3, neck: 4, aF: [142, 246], aB: [-142, -246] }),
  "hands-on-hips": () => pose({ aF: [44, -42], aB: [-44, 42], lF: [12, 6], lB: [-12, -6] }),
  "arms-crossed": () => pose({ lean: -3, aF: [24, 102], aB: [16, 112] }),
  carry: () => pose({ lean: -5, aF: [34, 84], aB: [28, 80] }),
  wave: (t) => pose({ aF: [140, 168 + s(t, 1.8) * 26], aB: [-8, 0] }),
  salute: () => pose({ aF: [98, 232], aB: [-4, 0], lF: [2, 0], lB: [-2, 0] }),
  bow: () => pose({ lean: 62, neck: 26, aF: [44, 60], aB: [-40, -30] }),
  dance: (t) => pose({ lean: s(t, 1.1) * 12, aF: [90 + s(t, 1.1) * 60, 150 + s(t, 1.1) * 50], aB: [-90 + s(t, 1.1) * 60, -150 + s(t, 1.1) * 50], lF: [18 + s(t, 2.2) * 14, 0], lB: [-18 - s(t, 2.2) * 14, 0] }),
  fight: (t) => pose({ lean: 10, aF: [72 + Math.max(0, s(t, 1.4)) * 20, 128 - Math.max(0, s(t, 1.4)) * 40], aB: [48, 140], lF: [24, 8], lB: [-22, -30] }),
  stagger: (t) => pose({ lean: s(t, 0.7) * 16, neck: s(t, 0.7, 1) * 14, aF: [30 + s(t, 0.9) * 24, 40], aB: [-34 + s(t, 0.8) * 20, -20], lF: [14 + s(t, 0.7) * 10, 4], lB: [-16, -22] }),
  fall: (t) => pose({ lean: -14, roll: -38, aF: [120 + s(t, 3) * 20, 150], aB: [-100 - s(t, 3) * 20, -140], lF: [62, 30], lB: [28, -8] }),
  hang: (t) => pose({ roll: s(t, 0.35) * 5, neck: 26, aF: [4, 2], aB: [-4, -2], lF: [3, 5], lB: [-2, 3] }),
  "look-up": () => pose({ lean: -6, neck: -26 }),
  "look-back": () => pose({ lean: 6, neck: -14, aF: [22, 60], aB: [-24, -6], lF: [22, 8], lB: [-20, -30] }),
} satisfies Record<string, PoseFn>;
export type PoseName = keyof typeof TABLE;
export const POSES = Object.keys(TABLE) as [PoseName, ...PoseName[]];

export interface Proportions { leg: number; torso: number; neck: number; arm: number; head: number; shoulder: number; hip: number }
export const HUMAN: Proportions = { leg: 0.475, torso: 0.32, neck: 0.045, arm: 0.385, head: 0.074, shoulder: 0.012, hip: 0.01 };
/** Joint positions; y grows downward, the lowest contact point sits at y = 0, x = 0 is under the hips. */
export interface Skeleton { hip: P; chest: P; head: P; headTilt: number; lean: number; elbowF: P; handF: P; elbowB: P; handB: P; kneeF: P; footF: P; kneeB: P; footB: P; roll: number }

export const solve = (a: PoseName, b: PoseName, m: number, t: number, k: Proportions = HUMAN, armF?: P): Skeleton => {
  const A = TABLE[a](t), B = TABLE[b](t), L = (x: number, y: number) => lerp(x, y, m), L2 = (x: P, y: P): P => [L(x[0], y[0]), L(x[1], y[1])];
  const q: Pose = { ...(m >= 1 ? B : m <= 0 ? A : { lean: L(A.lean, B.lean), neck: L(A.neck, B.neck), roll: L(A.roll, B.roll), aF: L2(A.aF, B.aF), aB: L2(A.aB, B.aB), lF: L2(A.lF, B.lF), lB: L2(A.lB, B.lB) }) };
  if (armF) q.aF = [armF[0] + (q.aF[0] - 7) * 0.12, armF[1]];
  const down = (o: P, ang: number, len: number): P => [o[0] + Math.sin(rad(ang)) * len, o[1] + Math.cos(rad(ang)) * len];
  const hip: P = [0, 0], chest = down(hip, 180 - q.lean, k.torso), head = down(chest, 180 - q.lean - q.neck, k.neck + k.head);
  const j = { hip, chest, head, elbowF: down(chest, q.aF[0], k.arm / 2), elbowB: down(chest, q.aB[0], k.arm / 2), kneeF: down(hip, q.lF[0], k.leg / 2), kneeB: down(hip, q.lB[0], k.leg / 2) } as Skeleton;
  j.handF = down(j.elbowF, q.aF[1], k.arm / 2); j.handB = down(j.elbowB, q.aB[1], k.arm / 2);
  j.footF = down(j.kneeF, q.lF[1], k.leg / 2); j.footB = down(j.kneeB, q.lB[1], k.leg / 2);
  const c = Math.cos(rad(q.roll)), n = Math.sin(rad(q.roll));
  const keys = ["hip", "chest", "head", "elbowF", "handF", "elbowB", "handB", "kneeF", "footF", "kneeB", "footB"] as const;
  let low = -Infinity;
  for (const key of keys) { const [x, y] = j[key]; j[key] = [x * c - y * n, x * n + y * c]; low = Math.max(low, j[key][1] + (key === "head" ? k.head : 0)); }
  for (const key of keys) j[key] = [j[key][0], j[key][1] - low];
  j.headTilt = rad(q.lean * 0.55 + q.neck + q.roll); j.lean = rad(q.lean + q.roll); j.roll = rad(q.roll);
  return j;
};
