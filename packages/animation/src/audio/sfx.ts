import { clamp, hash, noise, TAU } from "../engine/math.ts";
import { add, buf, edge, filter, gen, hit, mallet, noiseHit, normalize, pluck, reed, SR, thump, tuba, white, type Buf } from "./dsp.ts";

const wn = (sec: number, seed: number) => { const w = white(seed); return gen(sec, () => w()); };
const shape = (x: Buf, f: (t: number, len: number) => number) => { const len = x.length / SR; for (let i = 0; i < x.length; i++) x[i]! *= f(i / SR, len); return x; };
const sum = (sec: number, ...xs: [Buf, number, number][]) => { const o = buf(sec); for (const [x, t, g] of xs) add(o, x, t, g); return o; };
const sweep = (sec: number, f: (t: number) => number, wave = (p: number) => Math.sin(p)) => { let p = 0; return gen(sec, (t) => { p += (TAU * f(t)) / SR; return wave(p); }); };
const sq = (p: number) => Math.sin(p) + 0.33 * Math.sin(3 * p) + 0.2 * Math.sin(5 * p);

/** Every sound is synthesised here, so nothing needs a licence. Values: generator, loudness. */
const TABLE = {
  tick: [(s) => sum(0.06, [filter("bp", noiseHit(0.05, 0.0004, 0.006, s), 2600, 2), 0, 1], [mallet(1900, 0.04, 0.2), 0, 0.3]), 0.5],
  clack: [(s) => sum(0.12, [filter("bp", noiseHit(0.1, 0.0004, 0.014, s), 900, 1.6), 0, 1], [thump(300, 140, 0.015), 0, 0.5]), 0.6],
  thud: [(s) => sum(0.6, [thump(140, 46, 0.09), 0, 1], [filter("lp", noiseHit(0.3, 0.001, 0.04, s), 500), 0, 0.5]), 0.8],
  boom: [(s) => sum(2.4, [thump(110, 32, 0.38), 0, 1], [filter("lp", noiseHit(2.2, 0.002, 0.4, s), 160), 0, 1.2]), 1],
  sting: [(s) => { const o = buf(2.4); [1, 1.06, 1.414, 1.5, 2.12].forEach((r, i) => add(o, shape(sweep(2.3, (t) => 220 * r * (1 + noise(t * 9 + i, s) * 0.006), sq), (t, l) => hit(t, 0.006, 0.45) * edge(t, l, 0.004, 0.2)), 0, 0.25)); add(o, thump(120, 40, 0.3), 0, 0.9); return o; }, 0.75],
  riser: [(s) => { const o = shape(filter("bp", wn(2.2, s), (t) => 200 + 2600 * (t / 2.2) ** 2, 2.2), (t, l) => (t / l) ** 2.4 * clamp((l - t) / 0.03)); add(o, shape(sweep(2.2, (t) => 90 + 240 * (t / 2.2) ** 2, sq), (t, l) => (t / l) ** 3 * clamp((l - t) / 0.03)), 0, 0.12); return o; }, 0.5],
  whoosh: [(s) => shape(filter("bp", wn(0.5, s), (t) => 300 + 2400 * Math.sin((Math.PI * t) / 0.5), 1.1), (t, l) => Math.sin((Math.PI * t) / l) ** 2), 0.42],
  gust: [(s) => shape(filter("bp", wn(3, s), (t) => 380 + 260 * noise(t * 1.4, s) + 200 * Math.sin(t), 2.4), (t, l) => Math.sin((Math.PI * t) / l)), 0.4],
  creak: [(s) => { let p = 0; const o = gen(1.1, (t) => { const f = 46 + 40 * Math.sin(t * 3.1) + 22 * noise(t * 7, s); p += f / SR; if (p >= 1) { p -= 1; return 1; } return 0; }); return sum(1.15, [filter("bp", o, (t) => 620 + 260 * Math.sin(t * 2.6), 7), 0, 1], [filter("bp", o, 1500, 9), 0, 0.5]); }, 0.45],
  door: [(s) => sum(0.9, [thump(170, 58, 0.09), 0, 1], [filter("bp", noiseHit(0.2, 0.0005, 0.03, s), 700, 1), 0, 0.9], [filter("bp", noiseHit(0.1, 0.0005, 0.01, s + 1), 2300, 3), 0.05, 0.4]), 0.8],
  knock: [(s) => { const k = (n: number) => sum(0.2, [thump(260, 120, 0.028), 0, 1], [filter("bp", noiseHit(0.1, 0.0004, 0.01, s + n), 1100, 1.5), 0, 0.6]); return sum(0.95, [k(1), 0, 1], [k(2), 0.27, 0.85], [k(3), 0.54, 1]); }, 0.75],
  footsteps: [(s) => sum(1.7, ...[0, 0.42, 0.84, 1.26].map((t, i): [Buf, number, number] => [sum(0.2, [thump(120, 60, 0.03), 0, 0.9], [filter("lp", noiseHit(0.15, 0.002, 0.025, s + i), 1400), 0, 0.5]), t, i % 2 ? 0.8 : 1])), 0.45],
  heartbeat: [() => sum(1.9, ...[0, 0.95].flatMap((t): [Buf, number, number][] => [[thump(74, 42, 0.07), t, 1], [thump(66, 38, 0.06), t + 0.24, 0.7]])), 0.9],
  scrape: [(s) => shape(filter("bp", wn(0.9, s), (t) => 1700 + 900 * noise(t * 11, s), 5), (t, l) => edge(t, l, 0.1, 0.4) * (0.6 + 0.4 * noise(t * 34, s))), 0.4],
  whisper: [(s) => { const n = wn(1.6, s), syl = (t: number) => clamp(noise(t * 6.5, s) * 1.6 + 0.25) * edge(t, 1.6, 0.1, 0.3); return shape(sum(1.6, [filter("bp", n, (t) => 1300 + 700 * noise(t * 5, s + 3), 5), 0, 1], [filter("bp", n, (t) => 3300 + 900 * noise(t * 6, s + 4), 6), 0, 0.8]), syl); }, 0.3],
  breath: [(s) => shape(filter("bp", wn(2.4, s), (t) => (t < 1.1 ? 1100 : 650) + 150 * noise(t * 3, s), 1.6), (t) => (t < 1.1 ? Math.sin((Math.PI * t) / 1.1) * 0.7 : Math.sin((Math.PI * (t - 1.1)) / 1.3))), 0.35],
  growl: [(s) => { const o = shape(sweep(1.7, (t) => 52 + 9 * noise(t * 13, s) - 8 * t, (p) => { const x = (p / TAU) % 1; return (1 - x) ** 3 * 2 - 0.5; }), (t, l) => edge(t, l, 0.25, 0.6) * (0.7 + 0.3 * noise(t * 28, s))); return sum(1.7, [filter("bp", o, (t) => 330 + 170 * Math.sin(t * 2.2), 1.5), 0, 1], [filter("lp", o, 150), 0, 0.8]); }, 0.75],
  drip: [() => shape(sweep(0.3, (t) => 700 + 1500 * Math.exp(-t * 60) + 500 * t), (t) => hit(t, 0.002, 0.04)), 0.4],
  thunder: [(s) => shape(filter("lp", wn(3.4, s), (t) => 90 + 700 * Math.exp(-t * 2.4), 0.9), (t, l) => (hit(t, 0.02, 0.8) + 0.35 * Math.max(0, noise(t * 5, s)) * Math.exp(-t * 0.7)) * edge(t, l, 0.004, 0.8)), 0.9],
  bell: [() => { const o = buf(3.2); [[0.5, 0.6, 1.1], [1, 1, 0.8], [1.19, 0.5, 0.6], [1.5, 0.35, 0.5], [2, 0.5, 0.4], [2.74, 0.25, 0.25]].forEach(([r, a, d]) => add(o, gen(3.1, (t) => Math.sin(TAU * 247 * r! * t) * hit(t, 0.003, d!) * edge(t, 3.1, 0.001, 0.2)), 0, a! * 0.4)); return o; }, 0.55],
  crack: [(s) => sum(0.3, [filter("hp", noiseHit(0.12, 0.0003, 0.012, s), 900), 0, 1], [filter("bp", noiseHit(0.2, 0.0004, 0.02, s + 1), 1900, 2), 0.03, 0.8], [thump(210, 90, 0.02), 0, 0.6]), 0.6],
  static: [(s) => { const w = white(s); return gen(0.9, (t) => w() * (noise(t * 42, s) > -0.1 ? 0.8 : 0.15) * edge(t, 0.9, 0.005, 0.06)); }, 0.22],
  glass: [(s) => { const o = filter("hp", noiseHit(0.7, 0.0003, 0.05, s), 3000); for (let i = 0; i < 12; i++) add(o, mallet(2200 + (hash(s, i) % 4200), 0.25, 0.1), (hash(i, s) % 300) / 1000, 0.22); return o; }, 0.4],
  pop: [() => shape(sweep(0.12, (t) => 380 + 900 * Math.exp(-t * 40)), (t) => hit(t, 0.001, 0.02)), 0.5],
  click: [(s) => filter("bp", noiseHit(0.04, 0.0002, 0.004, s), 3200, 1.2), 0.35],
  chalk: [(s) => shape(filter("bp", wn(0.42, s), (t) => 3400 + 1200 * noise(t * 16, s), 1.6), (t, l) => edge(t, l, 0.01, 0.12) * clamp(0.5 + noise(t * 22, s))), 0.2],
  tap: [(s) => sum(0.1, [filter("bp", noiseHit(0.05, 0.0003, 0.005, s), 2100, 1.2), 0, 1], [mallet(820, 0.08, 0.1), 0, 0.35]), 0.35],
  ding: [() => sum(1.3, [mallet(1318.5, 1.2, 0.25), 0, 1], [mallet(1975.5, 1, 0.1), 0.07, 0.5]), 0.36],
  success: [() => sum(1.5, [mallet(784, 0.9), 0, 0.8], [mallet(988, 0.9), 0.1, 0.8], [mallet(1175, 0.9), 0.2, 0.8], [mallet(1568, 1.1), 0.3, 0.9]), 0.4],
  wrong: [() => sum(0.7, [reed(196, 0.24), 0, 1], [reed(147, 0.4), 0.22, 1]), 0.35],
  slide: [() => shape(sweep(0.5, (t) => 420 + 900 * t), (t, l) => edge(t, l, 0.03, 0.15)), 0.2],
  counter: [(s) => sum(0.8, ...Array.from({ length: 12 }, (_, i): [Buf, number, number] => [filter("bp", noiseHit(0.03, 0.0003, 0.004, s + i), 2600, 2), i * 0.055, 1])), 0.3],
  pencil: [(s) => shape(filter("bp", wn(0.55, s), (t) => 2300 + 900 * noise(t * 12, s), 1), (t, l) => edge(t, l, 0.01, 0.1) * Math.abs(Math.sin(t * 26)) ** 0.6), 0.2],
  paper: [(s) => shape(filter("hp", wn(0.4, s), 1800), (t, l) => edge(t, l, 0.02, 0.2) * clamp(0.35 + noise(t * 38, s))), 0.25],
  boing: [() => shape(sweep(0.75, (t) => 190 + 90 * Math.sin(t * 58) * Math.exp(-t * 3) + 110 * t, sq), (t, l) => hit(t, 0.004, 0.22) * edge(t, l, 0.002, 0.1)), 0.4],
  "sad-horn": [() => sum(2.2, ...[233, 220, 208].map((f, i): [Buf, number, number] => [tuba(f, 0.36), i * 0.4, 0.9]), [shape(sweep(0.95, (t) => 196 + 5 * Math.sin(t * 36), sq), (t, l) => edge(t, l, 0.03, 0.3) * 0.5), 1.2, 1]), 0.45],
  fanfare: [() => sum(1.5, ...([[392, 0, 0.16], [392, 0.18, 0.14], [392, 0.34, 0.14], [523, 0.5, 0.85]] as const).map(([f, t, d]): [Buf, number, number] => [sum(d, [tuba(f, d), 0, 0.8], [reed(f * 1.5, d), 0, 0.25]), t, 1])), 0.42],
  drumroll: [(s) => { const o = buf(1.6); for (let i = 0; i < 32; i++) add(o, filter("bp", noiseHit(0.09, 0.0004, 0.018, s + i), 1500, 0.8), i * 0.045, 0.35 + 0.5 * (i / 32)); add(o, filter("hp", noiseHit(0.3, 0.0004, 0.07, s), 700), 1.44, 1.2); return o; }, 0.4],
  honk: [() => sum(0.45, [reed(233, 0.2), 0, 1], [reed(175, 0.22), 0.2, 1]), 0.4],
  squeak: [() => shape(sweep(0.22, (t) => 1100 + 900 * Math.sin(t * 15)), (t, l) => edge(t, l, 0.01, 0.06)), 0.18],
  splat: [(s) => sum(0.4, [filter("lp", noiseHit(0.35, 0.001, 0.05, s), (t) => 2600 * Math.exp(-t * 14) + 200), 0, 1], [thump(180, 60, 0.04), 0, 0.6]), 0.5],
  crowd: [(s) => { const o = buf(2); for (let v = 0; v < 9; v++) { const f = 105 + (hash(s, v) % 120); add(o, shape(sweep(2, (t) => f * (1 + 0.12 * noise(t * 5, s + v)), sq), (t, l) => clamp(noise(t * 4.5, s + v * 3) + 0.4) * edge(t, l, 0.2, 0.5)), 0, 0.16); } return filter("bp", o, 620, 0.7); }, 0.3],
  coin: [() => sum(0.6, [mallet(1976, 0.12, 0.1), 0, 1], [mallet(2637, 0.55, 0.15), 0.08, 1]), 0.3],
  cannon: [(s) => sum(1.6, [thump(150, 36, 0.2), 0, 1], [filter("lp", noiseHit(1.5, 0.001, 0.22, s), (t) => 1800 * Math.exp(-t * 7) + 120), 0, 1.3]), 0.85],
  pluck: [(s) => pluck(196, 0.6, 0.7, s), 0.5],
} satisfies Record<string, [(seed: number) => Buf, number]>;
export type SfxName = keyof typeof TABLE;
export const SFX = Object.keys(TABLE) as [SfxName, ...SfxName[]];
export const makeSfx = (id: string, seed: number): Buf => { const d = TABLE[id as SfxName]; if (!d) throw new Error(`unknown sound "${id}"`); return normalize((d[0] as (s: number) => Buf)(seed || 1), d[1] as number); };
