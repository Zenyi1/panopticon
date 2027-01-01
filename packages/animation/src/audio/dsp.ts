import { clamp, TAU } from "../engine/math.ts";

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

/** A hall: short all-passes blur the onsets, eight damped lines carry the tail. Returns only the room. */
export const hall = (inL: Buf, inR: Buf, decay = 2, dark = 0.4): [Buf, Buf] => {
  const n = inL.length, L = new Float32Array(n), R = new Float32Array(n), ap = [229, 347, 557, 811].map((k) => ({ b: new Float32Array(k), i: 0 })), ap2 = [263, 379, 601, 877].map((k) => ({ b: new Float32Array(k), i: 0 }));
  const lens = [1559, 1867, 2203, 2539, 2903, 3251, 3659, 4099], d = lens.map((k) => new Float32Array(k)), at = new Int32Array(8), lp = new Float32Array(8), g = lens.map((k) => 10 ** ((-3 * k) / SR / decay)), y = new Float32Array(8), pre = Math.round(0.014 * SR);
  const blur = (x: number, chain: typeof ap) => { for (const a of chain) { const z = a.b[a.i]!, v = x - 0.62 * z; a.b[a.i] = v; x = z + 0.62 * v; a.i = a.i + 1 === a.b.length ? 0 : a.i + 1; } return x; };
  for (let i = 0; i < n; i++) {
    const a = blur(i >= pre ? inL[i - pre]! : 0, ap), b = blur(i >= pre ? inR[i - pre]! : 0, ap2); let sum = 0;
    for (let j = 0; j < 8; j++) { y[j] = d[j]![at[j]!]!; sum += y[j]!; } sum *= 0.25;
    for (let j = 0; j < 8; j++) { const v = (y[j]! - sum) * g[j]!; lp[j] = v + (lp[j]! - v) * dark; d[j]![at[j]!] = lp[j]! + (j & 1 ? b : a) * 0.35; at[j] = at[j]! + 1 === lens[j] ? 0 : at[j]! + 1; }
    L[i] = (y[0]! - y[2]! + y[4]! - y[6]!) * 0.6; R[i] = (y[1]! - y[3]! + y[5]! - y[7]!) * 0.6;
  }
  return [L, R];
};

// ---- instruments: short mono notes, mixed in by the caller
export const mallet = (f: number, sec: number, hard = 0.4): Buf => gen(sec, (t) => (Math.sin(TAU * f * t) * hit(t, 0.003, sec * 0.28) + hard * Math.sin(TAU * f * 3.93 * t) * hit(t, 0.001, 0.05) + 0.12 * Math.sin(TAU * f * 9.2 * t) * hit(t, 0.001, 0.02)) * edge(t, sec, 0.001, 0.02));
export const thump = (f0: number, f1: number, d: number): Buf => { let ph = 0; return gen(d * 6, (t) => { ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t * 26))) / SR; return Math.sin(ph) * hit(t, 0.002, d) * edge(t, d * 6, 0.001, 0.03); }); };
export const noiseHit = (sec: number, a: number, d: number, seed: number): Buf => { const w = white(seed); return gen(sec, (t) => w() * hit(t, a, d) * edge(t, sec, 0.0005, 0.01)); };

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
