import { clamp, hash, noise, TAU } from "../engine/math.ts";
import type { Sfx } from "../engine/style.ts";
import { kazoo, play, type Play } from "./bank.ts";
import { add, buf, edge, filter, gen, hit, mallet, noiseHit, normalize, SR, thump, white, type Buf } from "./dsp.ts";

const wn = (sec: number, seed: number) => { const w = white(seed); return gen(sec, () => w()); };
const shape = (x: Buf, f: (t: number, len: number) => number) => { const len = x.length / SR; for (let i = 0; i < x.length; i++) x[i]! *= f(i / SR, len); return x; };
const sum = (sec: number, ...xs: [Buf, number, number][]) => { const o = buf(sec); for (const [x, t, g] of xs) add(o, x, t, g); return o; };
const sweep = (sec: number, f: (t: number) => number, wave = (p: number) => Math.sin(p)) => { let p = 0; return gen(sec, (t) => { p += (TAU * f(t)) / SR; return wave(p); }); };
const sq = (p: number) => Math.sin(p) + 0.33 * Math.sin(3 * p) + 0.2 * Math.sin(5 * p);

/** s: seed; n: how many times this sound has been heard already; root: the key of the music (midi, around middle C); len: seconds it should take */
interface Ask { s: number; n: number; root: number; len: number }
/** -1..1, a different one for each k */
const vary = (a: Ask, k: number) => (hash(a.s, k) % 2001) / 1000 - 1;
/** A recording, a little different every time. */
const rec = (a: Ask, name: string, o: Play & { wander?: number } = {}) => { const { wander = 1, ...p } = o; return play(name, 0, { v: 0.9, n: a.n + (a.s % 7), bright: 1, ...p, rate: (p.rate ?? 1) * 2 ** ((vary(a, 1) * wander) / 12) }); };
/** Steps up a major pentatonic as a sound repeats, so that a run of them is a tune. */
const climb = (a: Ask, up = 0) => { const k = a.n % 8, q = [0, 2, 4, 7, 9]; return a.root + up + q[k % 5]! + 12 * Math.floor(k / 5); };
const wood = (a: Ask, rate = 1) => sum(0.3, [rec(a, "wood-click", { rate }), 0, 1], [thump(300 * rate, 140 * rate, 0.016), 0, 0.4]);
const foot = (a: Ask) => sum(0.24, [thump(118 + vary(a, 2) * 14, 56, 0.028), 0, 0.9], [filter("lp", noiseHit(0.16, 0.0015, 0.022, a.s), 1300 + vary(a, 3) * 300), 0, 0.5], [filter("bp", noiseHit(0.05, 0.001, 0.007, a.s + 1), 2700 + vary(a, 4) * 500, 1.4), 0.02 + 0.008 * vary(a, 5), 0.22]);
interface Def { /** loudness */ g: number; /** seconds from its start to the moment it is about */ lead?: number; make(a: Ask): Buf }
const d = (g: number, make: (a: Ask) => Buf, lead = 0): Def => ({ g, make, lead });

/** Recorded instruments and things being hit where there is a recording, synthesis for the rest. */
const TABLE = {
  tick: d(0.5, (a) => sum(0.2, [rec(a, "claves", { rate: 1.5, v: 0.8 }), 0, 1])),
  clack: d(0.6, (a) => wood(a, 0.92 + 0.22 * ((a.n % 5) / 5))),
  step: d(0.5, foot),
  thud: d(0.85, (a) => sum(0.9, [rec(a, "bass-drum-mute", { rate: 1.12 }), 0, 1], [filter("lp", noiseHit(0.3, 0.001, 0.04, a.s), 700), 0, 0.5], [thump(150, 50, 0.07), 0, 0.5])),
  stamp: d(0.95, (a) => sum(1, [rec(a, "bass-drum-mute", { rate: 1.3 }), 0, 0.9], [rec(a, "slapstick", { v: 0.6, rate: 0.8 }), 0, 0.55], [filter("lp", noiseHit(0.25, 0.0006, 0.03, a.s), 2200), 0, 0.5])),
  boom: d(1, (a) => sum(2.8, [rec(a, "bass-drum", { rate: 0.86 }), 0, 1], [thump(95, 31, 0.36), 0, 0.8])),
  sting: d(0.9, (a) => { const o = buf(2.8), r = a.root - 12; [0, 1, 6, 7, 13].forEach((k, i) => { add(o, play("violin-short", r + k + 12, { v: 1, n: a.s + i }), 0, 0.6); add(o, play("violin-trem", r + k + 12, { v: 0.95, len: 0.9, release: 0.9 }), 0, 0.5); }); add(o, play("cello-short", r - 12, { v: 1 }), 0, 0.8); add(o, play("cello-trem", r - 11, { v: 1, len: 0.8, release: 0.9 }), 0, 0.5); add(o, rec(a, "timpani", { v: 1 }), 0, 0.8); add(o, rec(a, "cymbal", { v: 0.8, len: 0.7, release: 1 }), 0, 0.4); return o; }),
  riser: d(0.55, (a) => { const L = a.len, o = shape(filter("bp", wn(L, a.s), (t) => 250 + 2300 * (t / L) ** 2, 1.8), (t, l) => 0.35 * (t / l) ** 2.4); add(o, play("cymbal", 0, { reverse: true, release: 0.004, rate: clamp(3 / L, 0.7, 2.2), skip: 0, v: 1 }).subarray(-Math.round(L * SR)), 0, 0.9); for (const k of [0, 1]) add(o, shape(sweep(L, (t) => 440 * 2 ** ((a.root + k - 69 + 12 * (t / L) ** 1.6) / 12), sq), (t, l) => (t / l) ** 2.2 * (0.7 + 0.3 * Math.sin(t * 50))), 0, 0.1); return shape(o, (t, l) => clamp((l - t) / 0.012) * clamp(t / 0.05)); }),
  swell: d(0.5, (a) => shape(play("cymbal", 0, { n: a.s + a.n, reverse: true, release: 0.004, rate: clamp(2.6 / a.len, 0.8, 2.2), v: 0.9 }).slice(-Math.round(a.len * SR)), (t, l) => clamp(t / 0.1) * clamp((l - t) / 0.01))),
  whoosh: d(0.45, (a) => { const L = 0.42 + 0.1 * vary(a, 2); return sum(L, [shape(filter("bp", wn(L, a.s), (t) => 260 + (1700 + 700 * vary(a, 3)) * Math.sin((Math.PI * t) / L), 1), (t, l) => Math.sin(Math.PI * (t / l) ** 0.8) ** 2), 0, 1], [filter("lp", shape(wn(L, a.s + 1), (t, l) => Math.sin((Math.PI * t) / l) ** 2), 240), 0, 0.8]); }, 0.17),
  zip: d(0.42, (a) => shape(filter("bp", wn(0.2, a.s), (t) => 700 + 15000 * t, 1.6), (t, l) => (t / l) * clamp((l - t) / 0.03)), 0.12),
  gust: d(0.4, (a) => shape(filter("bp", wn(3, a.s), (t) => 380 + 260 * noise(t * 1.4, a.s) + 200 * Math.sin(t), 2.4), (t, l) => Math.sin((Math.PI * t) / l))),
  creak: d(0.5, (a) => { const L = 0.95 + 0.25 * vary(a, 2), up = a.s % 2 ? 1 : -1; let p = 0; const o = gen(L, (t) => { const f = 62 + up * 26 * (t / L) + 24 * noise(t * 7, a.s); p += f / SR; if (p >= 1) { p -= 1; return 0.7 + 0.3 * noise(t * 31, a.s); } return 0; }); return shape(sum(L, [filter("bp", o, (t) => 560 + 170 * Math.sin(t * 2.6 + a.s), 9), 0, 1], [filter("bp", o, 1330 + 200 * vary(a, 3), 11), 0, 0.6], [filter("bp", o, 2450, 8), 0, 0.3]), (t, l) => edge(t, l, 0.06, 0.25)); }),
  door: d(0.85, (a) => sum(1.1, [rec(a, "big-drum", { rate: 1.05, len: 0.5 }), 0, 1], [filter("bp", noiseHit(0.2, 0.0005, 0.03, a.s), 700, 1), 0, 0.8], [rec(a, "metal", { rate: 1.6, v: 0.5, len: 0.12 }), 0.055, 0.35])),
  knock: d(0.75, (a) => { const k = (n: number) => sum(0.3, [rec({ ...a, n: a.n + n }, "wood-click", { rate: 0.52 }), 0, 1], [thump(230, 115, 0.03), 0, 0.9]); return sum(1, [k(0), 0, 1], [k(1), 0.25, 0.8], [k(2), 0.5, 1]); }),
  footsteps: d(0.5, (a) => sum(1.7, ...[0, 0.53, 1.05].map((t, i): [Buf, number, number] => [foot({ ...a, s: a.s + i * 7 }), t, i % 2 ? 0.8 : 1]))),
  heartbeat: d(0.95, (a) => sum(1.9, ...[0, 0.95].flatMap((t): [Buf, number, number][] => [[rec(a, "bass-drum-mute", { rate: 0.72, bright: 0.25, wander: 0.2 }), t, 1], [rec({ ...a, n: a.n + 1 }, "bass-drum-mute", { rate: 0.64, bright: 0.2, wander: 0.2 }), t + 0.25, 0.7], [thump(72, 42, 0.07), t, 0.8], [thump(64, 38, 0.06), t + 0.25, 0.5]]))),
  scrape: d(0.45, (a) => shape(a.s % 2 ? rec(a, "stone-scrape", { len: 0.8, release: 0.3, rate: 0.9 }) : rec(a, "cymbal-scrape", { len: 0.7, release: 0.4, rate: 0.7 }), (t) => clamp(t / 0.03))),
  whisper: d(0.32, (a) => { const n = wn(1.6, a.s), syl = (t: number) => clamp(noise(t * 6.5, a.s) * 1.6 + 0.25) * edge(t, 1.6, 0.1, 0.3); return shape(sum(1.6, [filter("bp", n, (t) => 1300 + 700 * noise(t * 5, a.s + 3), 5), 0, 1], [filter("bp", n, (t) => 3300 + 900 * noise(t * 6, a.s + 4), 6), 0, 0.8]), syl); }),
  breath: d(0.36, (a) => shape(filter("bp", wn(2.4, a.s), (t) => (t < 1.1 ? 1100 : 650) + 150 * noise(t * 3, a.s), 1.6), (t) => (t < 1.1 ? Math.sin((Math.PI * t) / 1.1) * 0.7 : Math.sin((Math.PI * (t - 1.1)) / 1.3)))),
  growl: d(0.75, (a) => { const o = shape(sweep(1.7, (t) => 52 + 6 * vary(a, 2) + 9 * noise(t * 13, a.s) - 8 * t, (p) => { const x = (p / TAU) % 1; return (1 - x) ** 3 * 2 - 0.5; }), (t, l) => edge(t, l, 0.12, 0.6) * (0.7 + 0.3 * noise(t * 28, a.s))); return sum(1.7, [filter("bp", o, (t) => 330 + 170 * Math.sin(t * 2.2), 1.5), 0, 1], [filter("lp", o, 150), 0, 0.8], [rec(a, "gong-scrape", { rate: 0.45, v: 0.8, len: 1.1, release: 0.4 }), 0, 0.5]); }),
  drip: d(0.42, (a) => shape(sweep(0.3, (t) => (700 + 150 * vary(a, 2)) + 1500 * Math.exp(-t * 60) + 500 * t), (t) => hit(t, 0.002, 0.04))),
  thunder: d(0.95, (a) => sum(3.8, [shape(filter("lp", wn(3.4, a.s), (t) => 90 + 700 * Math.exp(-t * 2.4), 0.9), (t, l) => (hit(t, 0.02, 0.8) + 0.35 * Math.max(0, noise(t * 5, a.s)) * Math.exp(-t * 0.7)) * edge(t, l, 0.004, 0.8)), 0, 1], [rec(a, "bass-drum-roll", { rate: 0.7, skip: 2.4, release: 1.2 }), 0, 0.7])),
  bell: d(0.6, (a) => sum(3.4, [rec(a, "gong", { rate: 1.9, v: 0.7, wander: 0.3, len: 1.8, release: 1.4 }), 0, 0.5], [play("glock", a.root + 12, { v: 0.8, rate: 0.25, len: 3, release: 1 }), 0, 1], [play("glock", a.root + 15, { v: 0.6, rate: 0.25, len: 3, release: 1 }), 0, 0.5])),
  gong: d(0.9, (a) => rec(a, "gong", { v: 1, wander: 0.5, len: 3, release: 1.8 })),
  crack: d(0.65, (a) => sum(0.5, [rec(a, "slapstick", { rate: 0.95, v: 1 }), 0, 1], [thump(210, 90, 0.02), 0, 0.5])),
  static: d(0.22, (a) => { const w = white(a.s); return gen(0.5, (t) => w() * (noise(t * 42, a.s) > -0.1 ? 0.8 : 0.15) * edge(t, 0.5, 0.005, 0.06)); }),
  glass: d(0.5, (a) => rec(a, "glass")),
  pop: d(0.5, (a) => { const f = 440 * 2 ** ((climb(a) - 69) / 12); return shape(sweep(0.14, (t) => f * (1 - 0.45 * Math.exp(-t * 55))), (t) => hit(t, 0.0012, 0.024)); }),
  click: d(0.4, (a) => rec(a, "claves", { rate: 2.1, v: 0.7, len: 0.05, release: 0.03 })),
  chalk: d(0.22, (a) => { const L = 0.36 + 0.12 * vary(a, 2), hz = 15 + 4 * vary(a, 3); return sum(L, [shape(filter("bp", wn(L, a.s), (t) => 3300 + 1300 * noise(t * 16, a.s), 1.6), (t, l) => edge(t, l, 0.006, 0.12) * clamp(0.5 + noise(t * hz * 1.4, a.s))), 0, 1], [filter("bp", noiseHit(0.05, 0.0004, 0.006, a.s + 2), 1900, 1.6), 0, 1.1]); }),
  tap: d(0.4, (a) => sum(0.16, [rec(a, "wood-click", { rate: 1.5, v: 0.6 }), 0, 1])),
  ding: d(0.42, (a) => sum(1.6, [play("glock", climb(a, 12), { v: 0.7, len: 0.9, release: 0.6 }), 0, 1], [rec(a, "triangle", { v: 0.4, len: 0.3, release: 0.5 }), 0, 0.25])),
  chime: d(0.45, (a) => rec(a, "wind-chimes", { n: 0, v: 0.8, wander: 0.4, len: 1.8, release: 0.7 })),
  success: d(0.55, (a) => sum(2.6, ...[[0, 4, 7, 12, 16], [0, 7, 12, 16, 19], [-5, 0, 4, 7, 12]][(a.s + a.n) % 3]!.flatMap((k, i): [Buf, number, number][] => [[play("marimba", a.root + k, { v: 0.9 }), i * 0.062, 0.8], [play("glock", a.root + 12 + k, { v: 0.6, len: 1.2, release: 0.6 }), i * 0.062, 0.5]]), [play("harp", a.root, { v: 0.9 }), 0.25, 0.6], [play("harp", a.root + 7, { v: 0.9 }), 0.25, 0.5])),
  wrong: d(0.5, (a) => sum(0.95, [play("bassoon", a.root - 17, { v: 0.9, n: a.s }), 0, 1], [play("bassoon", a.root - 18, { v: 0.95, n: a.s + 1 }), 0.19, 1], [play("tuba", a.root - 30, { v: 0.9, n: a.s }), 0.19, 0.8])),
  slide: d(0.24, (a) => { const L = 0.34 + 0.08 * vary(a, 2), up = a.n % 2 ? -1 : 1, lo = 480 + 90 * vary(a, 3); return sum(L, [shape(sweep(L, (t) => lo * (1 + 0.9 * (up > 0 ? t / L : 1 - t / L)) * (1 + 0.012 * Math.sin(t * 46))), (t, l) => edge(t, l, 0.03, 0.1)), 0, 1], [shape(filter("bp", wn(L, a.s), 1900, 1.2), (t, l) => edge(t, l, 0.05, 0.12)), 0, 0.35]); }),
  counter: d(0.4, (a) => rec(a, "ratchet", { len: 0.55, release: 0.1, rate: 1.15 })),
  ratchet: d(0.5, (a) => rec(a, "ratchet", { len: 0.8, release: 0.15 })),
  pencil: d(0.22, (a) => { const L = 0.42 + 0.12 * vary(a, 2), hz = 24 + 5 * vary(a, 3); return shape(filter("bp", wn(L, a.s), (t) => 2200 + 900 * Math.sin(t * hz) + 400 * noise(t * 12, a.s), 1), (t, l) => edge(t, l, 0.006, 0.08) * Math.abs(Math.sin(t * hz)) ** 0.6); }),
  scribble: d(0.26, (a) => { const L = 0.8, hz = 34 + 6 * vary(a, 3); return shape(filter("bp", wn(L, a.s), (t) => 2000 + 1100 * Math.sin(t * hz), 1), (t, l) => edge(t, l, 0.006, 0.08) * (0.25 + 0.75 * Math.abs(Math.sin(t * hz)))); }),
  paper: d(0.28, (a) => shape(filter("hp", wn(0.34, a.s), 1500 + 400 * vary(a, 2)), (t, l) => edge(t, l, 0.012, 0.2) * clamp(0.35 + noise(t * 38, a.s)))),
  boing: d(0.5, (a) => (a.n % 2 ? shape(sweep(0.75, (t) => (190 + 30 * vary(a, 2)) + 90 * Math.sin(t * 58) * Math.exp(-t * 3) + 110 * t, sq), (t, l) => hit(t, 0.004, 0.22) * edge(t, l, 0.002, 0.1)) : rec(a, "flexatone", { len: 0.7, release: 0.3 }))),
  twang: d(0.5, (a) => rec(a, "vibraslap", { len: 1.1, release: 0.4 })),
  "sad-horn": d(0.6, (a) => sum(2.6, ...(a.s % 2 ? [11, 10, 9] : [11, 9, 10]).map((k, i): [Buf, number, number] => [play("trumpet-mute", a.root - 12 + k, { v: 0.85, len: 0.3, release: 0.08, skip: 0.02 }), i * 0.4, 1]), [shape(play("trumpet-mute", a.root - 4, { v: 0.95, len: 1.1, release: 0.3 }), (t) => 0.75 + 0.25 * Math.sin(t * (34 + 6 * vary(a, 2)))), 1.2, 1.1])),
  fanfare: d(0.55, (a) => sum(1.9, ...([[7, 0, 0.14], [7, 0.16, 0.12], [7, 0.3, 0.12], [12, 0.46, 0.8]] as const).flatMap(([k, t, l]): [Buf, number, number][] => [[play("trumpet", a.root - 12 + k, { v: 0.95, n: a.s, len: l }), t, 0.8], [kazoo(a.root + k, l, a.s), t, 0.3], [play("tuba", a.root - 24 + (k === 12 ? 0 : 7), { v: 0.9 }), t, 0.6]]), [rec(a, "snare", { v: 0.8 }), 0.46, 0.5])),
  drumroll: d(0.5, (a) => { const o = buf(1.9); for (let i = 0; i < 27; i++) add(o, play("snare", 0, { v: 0.35 + 0.4 * (i / 27) + 0.06 * vary(a, i), n: i % 2, len: 0.12 }), i * 0.055 + 0.004 * vary(a, i + 40), 0.8); add(o, play("snare", 0, { v: 1, n: 2 }), 1.485, 1); add(o, rec(a, "cymbal", { v: 0.7, len: 0.15, release: 0.25 }), 1.485, 0.5); return o; }),
  honk: d(0.45, (a) => sum(0.6, [play("bassoon", a.root - 5 + (a.n % 3), { v: 1, n: a.s }), 0, 1], [play("clarinet", a.root - 4 + (a.n % 3), { v: 1, n: a.s }), 0, 0.8], [play("bassoon", a.root - 9, { v: 1, n: a.s + 1 }), 0.19 + 0.05 * vary(a, 2), 1])),
  squeak: d(0.2, (a) => shape(sweep(0.2, (t) => (1050 + 200 * vary(a, 2)) + 800 * Math.sin(t * 15)), (t, l) => edge(t, l, 0.01, 0.06))),
  splat: d(0.55, (a) => sum(0.6, [filter("lp", noiseHit(0.35, 0.001, 0.05, a.s), (t) => 2600 * Math.exp(-t * 14) + 200), 0, 1], [thump(180, 60, 0.04), 0, 0.6], [rec(a, "slapstick", { rate: 0.7, v: 0.5 }), 0, 0.4])),
  crowd: d(0.3, (a) => { const o = buf(2); for (let v = 0; v < 9; v++) { const f = 105 + (hash(a.s, v) % 120); add(o, shape(sweep(2, (t) => f * (1 + 0.12 * noise(t * 5, a.s + v)), sq), (t, l) => clamp(noise(t * 4.5, a.s + v * 3) + 0.4) * edge(t, l, 0.2, 0.5)), 0, 0.16); } return filter("bp", o, 620, 0.7); }),
  coin: d(0.4, (a) => sum(1, [rec(a, "finger-cymbal", { rate: 1.3, v: 0.8, len: 0.1 }), 0, 0.8], [rec(a, "triangle", { rate: 1.1, v: 0.9, len: 0.4, release: 0.4 }), 0.07, 1])),
  cannon: d(0.95, (a) => sum(2.2, [rec(a, "bass-drum", { rate: 0.95, v: 1 }), 0, 1], [filter("lp", noiseHit(1.5, 0.001, 0.22, a.s), (t) => 1800 * Math.exp(-t * 7) + 120), 0, 0.9], [thump(150, 36, 0.2), 0, 0.6])),
  pluck: d(0.5, (a) => play("violin-pizz", climb(a), { v: 0.9, n: a.s })),
  vanish: d(0.6, (a) => sum(1.1, [shape(play("cymbal", 0, { reverse: true, release: 0.004, rate: 2, v: 1 }).slice(-Math.round(0.3 * SR)), (t) => clamp(t / 0.06)), 0, 1], [rec(a, "bass-drum-soft", { rate: 0.8 }), 0.3, 0.8]), 0.3),
} satisfies Record<string, Def>;
export type SfxName = keyof typeof TABLE;
export const SFX = Object.keys(TABLE) as [SfxName, ...SfxName[]];
/** Needs the recordings loaded (`loadBank`). */
export const makeSfx = (id: string, seed: number, o: { n?: number; root?: number; len?: number } = {}): Buf => { const q = (TABLE as Record<string, Def>)[id]; if (!q) throw new Error(`unknown sound "${id}"`); return normalize(q.make({ s: seed || 1, n: o.n ?? 0, root: o.root ?? 60, len: o.len ?? 1.6 }), q.g); };
export const loudnessOf = (id: string) => (TABLE as Record<string, Def>)[id]?.g ?? 0;

export interface Cued { /** seconds into the video at which the sound starts */ start: number; /** and the moment it is about */ at: number; id: string; gain: number; n: number; len?: number }
const STRONG = ["sting", "boom", "cannon", "gong", "success", "stamp", "thud"];
/** Places the sounds of a whole video: key moments on the picture, repeats thinned and softened so that nothing rattles like a machine, and never more than three things at once. */
export const arrange = (events: Sfx[]): Cued[] => {
  const all = events.filter((e) => Number.isFinite(e.at) && (TABLE as Record<string, Def>)[e.id]).map((e) => ({ at: Math.max(0, e.at), id: e.id, gain: e.gain ?? 1 })).sort((a, b) => a.at - b.at || b.gain - a.gain), kept: Cued[] = [], times = new Map<string, number[]>();
  for (const e of all) {
    const own = times.get(e.id) ?? [], since = e.at - (own[own.length - 1] ?? -9), busy = own.filter((t) => e.at - t < 1.2).length, quick = e.id === "clack" || e.id === "step";
    if (since < (quick ? 0.045 : 0.11) || (!quick && busy >= 5)) continue;
    const near = kept.filter((k) => Math.abs(k.at - e.at) < 0.06), heavy = near.filter((k) => STRONG.includes(k.id)).length;
    if (near.length >= 3 || (heavy >= 2 && !STRONG.includes(e.id))) continue;
    const gain = e.gain * (quick ? 1 : since < 0.35 ? 0.72 : since < 0.9 ? 0.86 : 1) * (1 - 0.14 * near.length);
    const row: Cued = { start: e.at, at: e.at, id: e.id, gain, n: own.length };
    if (e.id === "riser" || e.id === "swell") { const into = all.find((q) => STRONG.includes(q.id) && q.at - e.at > 0.35 && q.at - e.at < 3.6); row.len = into ? into.at - e.at : 1.4; }
    row.start = Math.max(0, e.at - ((TABLE as Record<string, Def>)[e.id]!.lead ?? 0)); kept.push(row); times.set(e.id, [...own, e.at]);
  }
  return kept;
};
