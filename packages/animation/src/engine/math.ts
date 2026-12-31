export type P = [number, number];
export const TAU = Math.PI * 2;
export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0..1 progress of t through [a, a+d], clamped. */
export const ramp = (t: number, a: number, d: number) => (d <= 0 ? (t >= a ? 1 : 0) : clamp((t - a) / d));
export const rad = (d: number) => (d * Math.PI) / 180;

export const hash = (...parts: (string | number)[]): number => {
  let h = 2166136261;
  for (const c of parts.join("|")) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13; h = Math.imul(h, 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
};
export type Rng = (() => number) & { range(a: number, b: number): number; int(a: number, b: number): number; pick<T>(xs: readonly T[]): T; chance(p: number): boolean };
export const rng = (...seed: (string | number)[]): Rng => {
  let a = hash(...seed);
  const f = (() => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.range = (x, y) => x + f() * (y - x);
  f.int = (x, y) => Math.floor(f.range(x, y + 1));
  f.pick = (xs) => xs[Math.floor(f() * xs.length)]!;
  f.chance = (p) => f() < p;
  return f;
};
const h1 = (i: number, s: number) => {
  let h = Math.imul(i ^ Math.imul(s, 374761393), 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
};
/** Smooth 1D noise in -1..1. */
export const noise = (x: number, seed = 0) => {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lerp(h1(i, seed), h1(i + 1, seed), u);
};
export const fbm = (x: number, seed = 0) => noise(x, seed) * 0.6 + noise(x * 2.1, seed + 1) * 0.28 + noise(x * 4.3, seed + 2) * 0.12;

export const EASES = ["smooth", "linear", "in", "out", "snap", "bounce", "back"] as const;
export type EaseName = (typeof EASES)[number];
export const ease = (name: EaseName | undefined, t: number): number => {
  t = clamp(t);
  switch (name) {
    case "linear": return t;
    case "in": return t * t * t;
    case "out": return 1 - (1 - t) ** 3;
    case "snap": return t < 1 ? 1 - 2 ** (-12 * t) : 1;
    case "back": { const c = 1.9; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; }
    case "bounce": {
      const n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
      if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
      return n * (t -= 2.625 / d) * t + 0.984375;
    }
    default: return t * t * (3 - 2 * t);
  }
};

// ---- colour
export const hexRgb = (h: string): [number, number, number] => {
  let s = h.replace("#", "");
  if (s.length === 3) s = [...s].map((c) => c + c).join("");
  const n = parseInt(s.slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
export const mix = (a: string, b: string, t: number): string => {
  const x = hexRgb(a), y = hexRgb(b);
  return "#" + x.map((v, i) => Math.round(clamp(lerp(v, y[i]!, t), 0, 255)).toString(16).padStart(2, "0")).join("");
};
export const alpha = (h: string, a: number) => { const [r, g, b] = hexRgb(h); return `rgba(${r},${g},${b},${clamp(a).toFixed(3)})`; };
