/** Small numeric toolbox. Everything takes an explicit rng so results can be reproduced. */
export type Rng = () => number;

export function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const normal = (rng: Rng) => Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
export const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
export function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}
export function pickWeighted<T>(items: readonly { value: T; weight: number }[], rng: Rng): T {
  let r = rng() * items.reduce((a, i) => a + i.weight, 0);
  for (const i of items) if ((r -= i.weight) < 0) return i.value;
  return items[items.length - 1]!.value;
}

/** One-sided permutation test: how often would a random split make `after` look at least this much worse than `before`? */
export function worsePValue(before: readonly number[], after: readonly number[], rng: Rng = seeded(1), rounds = 4000): number {
  const all = [...before, ...after], n = after.length, observed = mean(after);
  let hits = 0;
  for (let r = 0; r < rounds; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const j = i + Math.floor(rng() * (all.length - i));
      [all[i], all[j]] = [all[j]!, all[i]!];
      sum += all[i]!;
    }
    if (sum / n <= observed + 1e-12) hits++;
  }
  return (hits + 1) / (rounds + 1);
}

/** Samples from the posterior of a linear model y = X·b + noise, with b ~ N(0, tau²) (tau per column). */
export function posteriorSamples(X: number[][], y: number[], tau: number[], sigma: number, draws: number, rng: Rng): number[][] {
  const k = tau.length, s2 = sigma * sigma;
  const L = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b = new Array<number>(k).fill(0);
  for (let i = 0; i < k; i++) {
    for (let j = 0; j <= i; j++) L[i]![j] = X.reduce((a, row) => a + row[i]! * row[j]!, 0) / s2 + (i === j ? 1 / tau[i]! ** 2 : 0);
    b[i] = X.reduce((a, row, r) => a + row[i]! * y[r]!, 0) / s2;
  }
  for (let i = 0; i < k; i++) for (let j = 0; j <= i; j++) {
    let v = L[i]![j]!;
    for (let m = 0; m < j; m++) v -= L[i]![m]! * L[j]![m]!;
    L[i]![j] = i === j ? Math.sqrt(v) : v / L[j]![j]!;
  }
  // Solves L·Lᵀ·mu = b; a draw is mu + L⁻ᵀ·z, so z is added between the two triangular solves.
  const f = [...b];
  for (let i = 0; i < k; i++) { for (let m = 0; m < i; m++) f[i]! -= L[i]![m]! * f[m]!; f[i]! /= L[i]![i]!; }
  return Array.from({ length: draws }, () => {
    const x = f.map((v) => v + normal(rng));
    for (let i = k - 1; i >= 0; i--) { for (let m = i + 1; m < k; m++) x[i]! -= L[m]![i]! * x[m]!; x[i]! /= L[i]![i]!; }
    return x;
  });
}

export function groupBy<T, K>(xs: readonly T[], key: (x: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const x of xs) { const k = key(x), g = out.get(k); if (g) g.push(x); else out.set(k, [x]); }
  return out;
}
