import { clamp, noise, rng, TAU } from "../engine/math.ts";

export const SR = 48000;
export type Buf = Float32Array;
export const buf = (sec: number): Buf => new Float32Array(Math.max(1, Math.ceil(sec * SR)));
/** Fill a buffer from a function of time in seconds. */
export const gen = (sec: number, f: (t: number, i: number) => number): Buf => { const b = buf(sec); for (let i = 0; i < b.length; i++) b[i] = f(i / SR, i); return b; };
export const white = (seed: number) => { let a = (seed | 0) || 1; return () => { a ^= a << 13; a ^= a >>> 17; a ^= a << 5; return a / 2147483648; }; };
/** Attack then exponential decay. */
export const hit = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));
/** Fades both ends so nothing clicks. */
export const edge = (t: number, len: number, a: number, r: number) => clamp(t / a) * clamp((len - t) / r);
export const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

/** Biquad with a moving cutoff. */
export const filter = (kind: "lp" | "hp" | "bp", x: Buf, f: number | ((t: number) => number), q = 0.7): Buf => {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  for (let i = 0; i < x.length; i++) {
    if (i % 64 === 0 && (i === 0 || typeof f !== "number")) {
      const w = (TAU * clamp(typeof f === "number" ? f : f(i / SR), 15, SR * 0.45)) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      if (kind === "lp") { b0 = b2 = (1 - c) / 2 / a0; b1 = (1 - c) / a0; } else if (kind === "hp") { b0 = b2 = (1 + c) / 2 / a0; b1 = -(1 + c) / a0; } else { b0 = al / a0; b1 = 0; b2 = -b0; }
      a1 = (-2 * c) / a0; a2 = (1 - al) / a0;
    }
    const v = b0 * x[i]! + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]!; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
};
export const add = (out: Buf, x: Buf, at: number, gain = 1) => { const o = Math.round(at * SR); for (let i = Math.max(0, -o); i < x.length && i + o < out.length; i++) out[i + o]! += x[i]! * gain; };
export const addPan = (L: Buf, R: Buf, x: Buf, at: number, gain = 1, pan = 0) => { add(L, x, at, gain * Math.cos(((pan + 1) * Math.PI) / 4) * 1.414); add(R, x, at, gain * Math.sin(((pan + 1) * Math.PI) / 4) * 1.414); };
export const normalize = (x: Buf, peak = 0.9): Buf => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); if (m > 0) for (let i = 0; i < x.length; i++) x[i]! *= peak / m; return x; };

/** Four-line feedback delay network: small, dark, cheap. */
export const reverb = (L: Buf, R: Buf, wet: number, decay = 0.78, damp = 0.45) => {
  const lens = [1687, 2053, 2399, 2887], d = lens.map((n) => new Float32Array(n)), k = [0, 0, 0, 0], lp = [0, 0, 0, 0];
  for (let i = 0; i < L.length; i++) {
    const a = d[0]![k[0]!]!, b = d[1]![k[1]!]!, c = d[2]![k[2]!]!, e = d[3]![k[3]!]!, s = (a + b + c + e) * 0.5, il = L[i]!, ir = R[i]!;
    const v = [a, b, c, e];
    for (let j = 0; j < 4; j++) { const f = (s - v[j]!) * decay; lp[j] = f + (lp[j]! - f) * damp; d[j]![k[j]!] = lp[j]! + (j & 1 ? ir : il); k[j] = (k[j]! + 1) % lens[j]!; }
    L[i] = il + (a + c) * wet; R[i] = ir + (b + e) * wet;
  }
};

// ---- instruments: short mono notes, mixed in by the caller
export const pluck = (f: number, sec: number, bright = 0.5, seed = 1): Buf => {
  const n = Math.max(2, Math.round(SR / f)), ring = new Float32Array(n), w = white(seed * 7919 + n);
  let lp = 0; for (let i = 0; i < n; i++) { lp += (w() - lp) * (0.15 + bright * 0.8); ring[i] = lp; }
  let j = 0; const b = buf(sec);
  for (let i = 0; i < b.length; i++) { const v = ring[j]!, m = ring[(j + 1) % n]!; ring[j] = (v * 0.5 + m * 0.5) * 0.996; j = (j + 1) % n; b[i] = v * clamp((b.length - i) / 900); }
  return b;
};
export const mallet = (f: number, sec: number, hard = 0.4): Buf => gen(sec, (t) => (Math.sin(TAU * f * t) * hit(t, 0.003, sec * 0.28) + hard * Math.sin(TAU * f * 3.93 * t) * hit(t, 0.001, 0.05) + 0.12 * Math.sin(TAU * f * 9.2 * t) * hit(t, 0.001, 0.02)) * edge(t, sec, 0.001, 0.02));
export const reed = (f: number, sec: number): Buf => gen(sec, (t) => { const p = TAU * f * t + Math.sin(TAU * 5.1 * t) * 0.06 * clamp(t * 4); return (Math.sin(p) + 0.42 * Math.sin(3 * p) + 0.2 * Math.sin(5 * p) + 0.08 * Math.sin(7 * p)) * 0.6 * edge(t, sec, 0.02, 0.05); });
export const tuba = (f: number, sec: number): Buf => gen(sec, (t) => { const p = TAU * f * t, b = Math.exp(-t * 6) * 0.6 + 0.3; return (Math.sin(p) + b * Math.sin(2 * p) + b * 0.7 * Math.sin(3 * p) + b * 0.3 * Math.sin(4 * p)) * 0.55 * edge(t, sec, 0.018, 0.06); });
export const pad = (f: number, sec: number, seed: number, dark = 0.6): Buf => { const h = [1, 2, 3, 4, 5].map((n) => ({ n, a: 1 / n ** (1 + dark), d: 1 + noise(n, seed) * 0.0025 })); return gen(sec, (t) => { let s = 0; for (const { n, a, d } of h) s += a * (Math.sin(TAU * f * n * t) + Math.sin(TAU * f * n * d * t + n)) * (0.75 + 0.25 * noise(t * 0.7 + n * 5, seed)); return s * 0.3 * edge(t, sec, Math.min(1.2, sec / 3), Math.min(1.6, sec / 2.5)); }); };
export const thump = (f0: number, f1: number, d: number): Buf => { let ph = 0; return gen(d * 6, (t) => { ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t * 26))) / SR; return Math.sin(ph) * hit(t, 0.002, d) * edge(t, d * 6, 0.001, 0.03); }); };
export const noiseHit = (sec: number, a: number, d: number, seed: number): Buf => { const w = white(seed); return gen(sec, (t) => w() * hit(t, a, d) * edge(t, sec, 0.0005, 0.01)); };
export const seeded = rng;

// ---- loudness (ITU-R BS.1770, gated)
export const lufs = (L: Buf, R: Buf): number => {
  const k = (x: Buf) => { // published 48 kHz coefficients
    const y = new Float32Array(x.length); let a1 = 0, a2 = 0, b1 = 0, b2 = 0, c1 = 0, c2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]!, s = 1.53512485958697 * v - 2.69169618940638 * a1 + 1.19839281085285 * a2 + 1.69065929318241 * b1 - 0.73248077421585 * b2;
      a2 = a1; a1 = v; const o = s - 2 * b1 + b2 + 1.99004745483398 * c1 - 0.99007225036621 * c2; b2 = b1; b1 = s; c2 = c1; c1 = o; y[i] = o;
    }
    return y;
  };
  const l = k(L), r = k(R), hop = SR / 10, sums: number[] = [], z: number[] = [];
  for (let i = 0; i + hop <= l.length; i += hop) { let s = 0; for (let j = i; j < i + hop; j++) s += l[j]! ** 2 + r[j]! ** 2; sums.push(s); }
  for (let i = 0; i + 4 <= sums.length; i++) z.push((sums[i]! + sums[i + 1]! + sums[i + 2]! + sums[i + 3]!) / (4 * hop));
  const db = (v: number) => -0.691 + 10 * Math.log10(v + 1e-12), mean = (q: number[]) => q.reduce((a, b) => a + b, 0) / Math.max(1, q.length);
  const g1 = z.filter((v) => db(v) > -70), rel = db(mean(g1)) - 10;
  return db(mean(g1.filter((v) => db(v) > rel)));
};
/** Look-ahead limiter: 5 ms, linked stereo. */
export const limit = (L: Buf, R: Buf, ceil: number) => {
  const n = L.length, look = Math.round(SR * 0.005), need = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = Math.max(Math.abs(L[i]!), Math.abs(R[i]!)); need[i] = p > ceil ? ceil / p : 1; }
  let g = 1; const rel = 1 - Math.exp(-1 / (SR * 0.08)), dq = new Int32Array(n); let h = 0, tl = 0;
  for (let i = 0, j = 0; i < n; i++) {
    while (j < n && j <= i + look) { while (tl > h && need[dq[tl - 1]!]! >= need[j]!) tl--; dq[tl++] = j++; }
    while (dq[h]! < i) h++;
    const m = need[dq[h]!]!;
    g = m < g ? Math.max(m, g - (g - m) * 0.03 - 0.0002) : g + (m - g) * rel;
    const q = Math.min(g, need[i]!); L[i]! *= q; R[i]! *= q;
  }
};
