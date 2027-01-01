import { clamp, hash, rng, type Rng } from "../engine/math.ts";
import { kazoo, play, type Play } from "./bank.ts";
import { addPan, buf, edge, filter, gen, hall, midi, noiseHit, SR, thump, type Buf } from "./dsp.ts";
import type { Beat, Mood, Plan } from "./plan.ts";

/** A little tune as [step of the scale, beats]. Each style owns one, and every episode opens and closes on a version of it: that is how a channel is recognised with the eyes shut. */
export type Motif = [number, number][];
export const MOTIFS: Record<Palette, Motif> = {
  dark: [[4, 1], [5, 0.5], [4, 0.5], [0, 2]],
  comic: [[4, 0.5], [4, 0.25], [5, 0.25], [4, 0.5], [2, 0.5], [-3, 0.5], [0, 1]],
  bright: [[0, 0.5], [2, 0.5], [4, 0.5], [6, 1.5]],
};
export type Palette = "dark" | "comic" | "bright";
export const TEMPO: Record<Palette, [number, number]> = { dark: [84, 104], comic: [108, 132], bright: [96, 118] };
export const ROOT: Record<Palette, [number, number]> = { dark: [57, 62], comic: [60, 66], bright: [60, 66] };
export const METERS: Record<Palette, number[]> = { dark: [4, 4, 3], comic: [4], bright: [4, 4, 4, 3] };

/** The episode's own version of the tune: the same start, a different turn in the middle or at the end. */
export const variation = (m: Motif, r: Rng, kind = r.int(0, 5)): Motif => {
  const q = m.map((n) => [...n] as [number, number]), last = q.length - 1;
  if (kind === 1) { const mid = q[1]!; q.splice(1, 1, [mid[0], mid[1] / 2], [mid[0] + 1, mid[1] / 2]); } // an ornament
  if (kind === 2) q[last]![0] += 7; // leaps up at the end
  if (kind === 3) { q[0]![1] *= 1.5; q[1]![1] *= 0.5; } // leans on the first note
  if (kind === 4) q.splice(last, 0, [q[last]![0] + 1, 0.5]); // comes in from above
  if (kind === 5) q.push([q[last]![0] - 1, 0.5], [q[last]![0], 1]); // rocks on the last note
  return q;
};
const RANGE: Record<string, [number, number]> = { tuba: [32, 55], "bass-long": [28, 50], "bass-pizz": [28, 54], "cello-long": [35, 62], "cello-trem": [35, 66], "cello-short": [35, 67], "cello-pizz": [35, 62], "violin-long": [55, 84], "violin-trem": [55, 88], "violin-short": [55, 84], "violin-pizz": [55, 88], bassoon: [34, 64], clarinet: [50, 84], "clarinet-long": [50, 80], marimba: [41, 96], glock: [79, 105], xylophone: [67, 99], harp: [30, 90], piano: [26, 96], trumpet: [55, 80], "trumpet-mute": [55, 80], "trombone-fall": [41, 62] };
const fit = (name: string, n: number) => { const [lo, hi] = RANGE[name] ?? [0, 127]; while (n < lo) n += 12; while (n > hi) n -= 12; return n; };
/** k strokes spread as evenly as they go over n places, turned round by `shift`. */
const spread = (k: number, n: number, shift: number) => Array.from({ length: n }, (_, i) => (((i + shift) * k) % n) < k);
interface Opt extends Play { g?: number; pan?: number; wet?: number }

class Band {
  L: Buf; R: Buf; private wL: Buf; private wR: Buf; private turn = new Map<string, number>();
  p: Plan; r: Rng; tune: Motif; answer: Motif;
  constructor(p: Plan, motif: Motif) { this.p = p; this.L = buf(p.dur); this.R = buf(p.dur); this.wL = buf(p.dur); this.wR = buf(p.dur); this.r = rng("band", p.seed); this.tune = variation(motif, this.r); this.answer = variation(motif.map(([d, l]) => [d, l]), this.r); }
  put(x: Buf, t: number, g: number, pan = 0, wet = 0.25) { if (g <= 0.0005) return; addPan(this.L, this.R, x, t, g, pan); addPan(this.wL, this.wR, x, t, g * wet, pan * 0.6); }
  /** A played note, with a hand's small unevenness. */
  note(name: string, n: number, t: number, o: Opt = {}) {
    const k = this.turn.get(name) ?? 0; this.turn.set(name, k + 1); const h = hash(this.p.seed, name, k), loose = (((h % 1000) / 1000) * 2 - 1) * 0.005;
    this.put(play(name, n > 0 ? fit(name, n) : 0, { n: k, ...o, v: clamp((o.v ?? 0.65) * (0.94 + ((h >> 10) % 100) / 830)) }), Math.max(0, t + (o.g !== undefined && o.len === undefined ? loose : loose * 0.5)), o.g ?? 0.4, o.pan ?? 0, o.wet ?? 0.25);
  }
  /** A piano with bolts and felt among its strings. */
  prepared(n: number, t: number, g: number, o: Opt = {}) { this.note("piano", n, t, { v: 0.8, len: 1.1, release: 0.8, g, wet: 0.5, bright: 0.45, ...o }); this.note("piano", n, t, { v: 0.6, len: 0.35, rate: 1.011, g: g * 0.55, wet: 0.5, ...o }); this.note("metal", 0, t, { v: 0.5, rate: 2 ** (((n - 60) % 12) / 12) * 1.4, len: 0.05, release: 0.12, g: g * 0.16, wet: 0.7, pan: o.pan ?? 0 }); }
  /** seconds at a place counted in beats from beat k */
  when(k: number, off: number) { const b = this.p.beats, i = Math.min(b.length - 1, k + Math.floor(off + 1e-6)), q = b[i]!; return q.t + (k + off - i) * q.d; }
  step(m: Mood, deg: number) { const s = this.p.scale(m), n = s.length; return this.p.root + s[((deg % n) + n) % n]! + 12 * Math.floor(deg / n); }
  /** Plays a tune from beat k on, and says where it ends. */
  sing(k: number, tune: Motif, m: Mood, speed: number, voice: (n: number, t: number, len: number, i: number) => void) { let off = 0; tune.forEach(([deg, l], i) => { const t = this.when(k, off), e = this.when(k, off + l * speed); if (this.open(t)) voice(this.step(m, deg), t, e - t, i); off += l * speed; }); return off; }
  /** Whether anything may start at t. */
  open(t: number) { const p = this.p; return t < p.finish && !(t >= p.hush - 0.03 && t < p.climax - 0.02); }
  /** notes of a chord near `centre`, lowest first */
  near(b: Beat, centre: number, count = 3) { return b.chord.notes.slice(0, Math.max(3, count)).map((k) => { let n = this.p.root + k; while (n > centre + 6) n -= 12; while (n < centre - 6) n += 12; return n; }).sort((x, y) => x - y).slice(0, count); }
  bass(b: Beat, k = 0) { return this.p.root + b.chord.root + k - 24; }
  finish(): [Buf, Buf] {
    const { dur, hush, climax, beats, hits } = this.p, gate = (L: Buf, R: Buf) => {
      const cut = (a: number, z: number, fall: number) => { for (let i = Math.max(0, Math.floor(a * SR)); i < Math.min(L.length, z * SR); i++) { const t = i / SR, g = Math.max(clamp(1 - (t - a) / fall), clamp(1 - (z - t) / 0.006)); L[i]! *= g; R[i]! *= g; } };
      cut(hush, climax, 0.07); let last = -9; for (const h of hits) if (h.w >= 0.75 && h.at !== climax && h.at > 1.5 && h.at - last > 6 && (last = h.at)) cut(h.at - 0.24, h.at, 0.05);
      beats.forEach((b, i) => { if (b.mood === "none" && beats[i - 1] && beats[i - 1]!.mood !== "none") { const z = beats.slice(i).find((q) => q.mood !== "none")?.t ?? dur; cut(b.t, z, 0.4); } });
    };
    gate(this.L, this.R); gate(this.wL, this.wR); const [a, b] = hall(this.wL, this.wR, 2.3); for (let i = 0; i < this.L.length; i++) { this.L[i]! += a[i]!; this.R[i]! += b[i]!; } return [this.L, this.R];
  }
}
const eighths = [0, 0.5];
const heavy: Mood[] = ["chase", "driving", "triumph"];

// ------------------------------------------------------------------ low strings, a prepared piano, a heart
const dark = (b: Beat, k: number, B: Band) => {
  const { p, r } = B, m = b.mood, e = b.e, t = b.t, low = B.bass(b), tense = ["dread", "tension", "chase", "sneaky"].includes(m), q = (s: string) => hash(p.seed, s);
  if (b.fresh && b.hold > 0.3) { // the floor
    const len = Math.min(b.hold, 5.6), soft = m === "sad" || m === "curious" || m === "wonder";
    B.note("bass-long", low, t, { v: 0.6 + 0.3 * e, len, release: 0.7, attack: 0.06, g: 0.3 + 0.18 * e, wet: 0.2 }); B.note("cello-long", low + 12 + (m === "dread" ? 0 : 7), t, { v: 0.5 + 0.35 * e, len, release: 0.7, attack: 0.12, g: 0.22 + 0.16 * e, pan: 0.25, wet: 0.35 });
    if (soft) B.near(b, 66).forEach((n, i) => B.note("violin-long", n, t, { v: 0.55, len: Math.min(len, 4), release: 0.9, attack: 0.25, g: 0.15 + 0.08 * e, pan: -0.5 + i * 0.25, wet: 0.6 }));
    else if (e > 0.3) { const high = p.root + 12 + [1, 6, 8][k % 3]!; B.note("violin-trem", high + (b.build > 0.5 ? 12 : 0), t, { v: 0.5 + 0.4 * e, len: Math.min(len, 3.7), release: 0.6, attack: 0.5, g: 0.05 + 0.13 * e, pan: -0.45, wet: 0.7 }); B.note("cello-trem", low + 13, t, { v: 0.5 + 0.4 * e, len: Math.min(len, 3.7), release: 0.6, attack: 0.4, g: 0.05 + 0.14 * e, pan: 0.5, wet: 0.5 }); }
  }
  if (m === "dread" || (m === "tension" && e > 0.55)) { if (b.i % 2 === 0) { B.note("bass-drum-mute", 0, t, { v: 0.95, rate: 0.7, bright: 0.3, g: 0.34 + 0.4 * e, wet: 0.1 }); B.note("bass-drum-mute", 0, t + b.d * 0.36, { v: 0.8, rate: 0.63, bright: 0.25, g: 0.22 + 0.28 * e, wet: 0.1 }); } }
  if (m === "tension" || m === "sneaky") { // a clock, and a figure that will not sit still
    const figure = spread(3 + (q("fig") % 3), 8, q("turn") % 8), shape = [0, 0, 1, 2, 1, 0, 2, 1], place = (b.bar * b.meter + b.i) % 4; B.note(q("clock") % 2 ? "claves" : "wood-click", 0, t, { v: 0.5, rate: b.i % 2 ? 1.25 : 1.5, g: 0.07 + 0.05 * e, pan: 0.6, wet: 0.5 });
    for (const [j, f] of eighths.entries()) if (figure[place * 2 + j]) { const n = B.near(b, p.root - 12)[shape[(place * 2 + j + q("shape")) % 8]!]!; if (m === "sneaky") B.note("bass-pizz", n - 12, t + f * b.d, { v: 0.75, g: 0.42, wet: 0.25 }); else { B.note("cello-short", n, t + f * b.d, { v: 0.5 + 0.45 * e, g: 0.16 + 0.24 * e, pan: 0.3, wet: 0.2 }); if (e > 0.72) B.note("violin-short", n + 12, t + f * b.d, { v: 0.7, g: 0.14 * e, pan: -0.3, wet: 0.25 }); } }
  }
  if (m === "chase" || heavy.includes(m)) {
    const push = q("push") % 2 ? [1, 0, 0, 1, 0, 0, 1, 0] : [1, 0, 1, 0, 0, 1, 0, 0], at = (b.i % 2) * 4, ns = B.near(b, p.root - 12); for (let j = 0; j < 4; j++) { const hit = push[at + j]!, n = hit ? ns[0]! : ns[(j + b.bar) % 3]!; B.note("cello-short", n, t + (j / 4) * b.d, { v: hit ? 1 : 0.6, g: (hit ? 0.42 : 0.2) * (0.6 + 0.5 * e), pan: 0.3, wet: 0.15 }); if (hit) { B.note("big-drum", 0, t + (j / 4) * b.d, { v: 0.85, rate: j ? 1.12 : 0.95, g: 0.4 * e, wet: 0.3 }); B.note("violin-short", n + 24 + (b.build > 0.6 ? 1 : 0), t + (j / 4) * b.d, { v: 0.9, g: 0.22 * e, pan: -0.35, wet: 0.3 }); } }
    if (b.i === 0) B.note("bass-pizz", low, t, { v: 1, g: 0.5, wet: 0.1 });
  }
  if ((m === "sad" || m === "curious" || m === "wonder" || m === "playful") && k % 1 === 0) { const ns = B.near(b, p.root, 3), up = q("arp") % 2 ? [0, 1, 2, 1] : [0, 2, 1, 2]; for (const [j, f] of eighths.entries()) B.note(m === "sad" ? "piano" : "harp", ns[up[(b.i * 2 + j) % 4]!]!, t + f * b.d, { v: 0.5 + 0.1 * (j ? 0 : 1), len: 1.2, release: 0.8, g: 0.2 + 0.1 * e, pan: -0.15, wet: 0.45 }); }
  // the tune, on the bolted piano, in the first bar of a section and now and then after
  if (b.i === 0 && (b.bar === 0 || (b.bar % (tense ? 3 : 2) === 0 && r.chance(0.75))) && m !== "chase") B.sing(k, b.bar % 4 === 2 ? B.answer : B.tune, m, e > 0.6 ? 0.5 : 1, (n, at, len, i) => { B.prepared(n + (b.bar % 4 === 2 ? 0 : 0), at, 0.34 + 0.1 * e, { pan: -0.2 }); if (m === "sad" || m === "wonder") B.note("cello-long", n - 12, at, { v: 0.7, len, release: 0.3, attack: 0.05, g: 0.26, pan: 0.15, wet: 0.5 }); else if (i === 0) B.prepared(n - 24, at, 0.3); });
};
// ------------------------------------------------------------------ a small tired band
const comic = (b: Beat, k: number, B: Band) => {
  const { p } = B, m = b.mood, e = b.e, t = b.t, q = (s: string) => hash(p.seed, s), low = B.bass(b), swing = 0.5 + 0.02 * (q("swing") % 8), off = t + b.d * swing, place = b.i % 4;
  const tail = b.bar % 4 === 3 && b.i >= b.meter - 2 && !heavy.includes(m) && m !== "dread"; // it stops to let the joke land
  if (tail) { if (b.i === b.meter - 1) { B.note("bassoon", low + 12, t, { v: 0.85, g: 0.36 }); B.note("tuba", low, t, { v: 0.8, g: 0.4, len: 0.3 }); } return; }
  const oom = () => { if (place % 2 === 0) { const n = place ? low + 7 - (b.chord.root > 5 ? 12 : 0) : low; B.note("tuba", n, t, { v: 0.7 + 0.25 * e, len: b.d * 0.8, g: 0.52, wet: 0.14 }); B.note("bass-pizz", n, t, { v: 0.7, g: 0.24, wet: 0.1 }); } else B.near(b, p.root + 3).forEach((n, i) => B.note("violin-pizz", n, t + i * 0.006, { v: 0.75, g: 0.3, pan: 0.35, wet: 0.22 })); };
  const clop = (x = 1) => { B.note("wood-click", 0, t, { v: 0.6, rate: place % 2 ? 1.3 : 0.95, g: 0.13 * x, pan: -0.45, wet: 0.25 }); if (e > 0.42) B.note("maraca", 0, off, { v: 0.7, g: 0.1 * x, pan: 0.5, wet: 0.15 }); };
  const lead = (names: string[], lift: number, tune: typeof B.tune, speed = 1) => B.sing(k, tune, m, speed, (n, at, len, i) => names.forEach((name) => (name === "kazoo" ? B.put(kazoo(n + lift, Math.max(0.12, len * 0.86), p.seed + i), at, 0.24, -0.12, 0.18) : B.note(name, n + lift, at, { v: 0.85, len: name === "clarinet-long" ? len : Math.min(len, 0.45), g: name === "xylophone" ? 0.2 : 0.34, pan: -0.2, wet: 0.25 }))));
  const team = [["kazoo", "bassoon"], ["clarinet"], ["bassoon", "xylophone"], ["kazoo"]], who = team[(q("team") + (b.bar >> 1)) % 4]!;
  if (m === "playful" || m === "curious" || m === "wonder") { oom(); clop(); if (e > 0.5) for (const [j, x] of [0, 1, 2, 1].entries()) if (j % 2 || q("run") % 2) B.note("cello-pizz", B.near(b, p.root - 7)[x]!, t + (j / 4) * b.d + (j % 2 ? (swing - 0.5) * 0.5 * b.d : 0), { v: 0.6, g: 0.13, pan: 0.15, wet: 0.15 }); if (b.i === 0 && b.bar % 2 === 0) lead(who, who[0] === "bassoon" ? -12 : 0, b.bar % 4 === 2 ? B.answer : B.tune); }
  else if (m === "driving" || m === "chase") { oom(); const roll = q("roll") % 2 ? [1, 0.5, 0.7, 0.5] : [1, 0, 0.6, 0.6]; roll.forEach((v, j) => v && B.note("snare", 0, t + (j / 4) * b.d, { v: 0.35 + 0.35 * v * (place === 1 || place === 3 ? 1 : 0.7), n: j % 2, g: 0.2 + 0.12 * e, pan: 0.1, wet: 0.14 })); const run = [0, 1, 2, 3, 4, 3, 2, 1], up = b.bar % 2 ? 1 : -1; for (let j = 0; j < 2; j++) B.note("xylophone", B.step(m, (b.chord.root % 7) + run[((b.i * 2 + j) * up + 16) % 8]!) + 12, t + (j / 2) * b.d, { v: 0.7, g: 0.17, pan: -0.4, wet: 0.22 }); if (b.i === 0 && b.bar % 2 === 1) lead(["bassoon", "clarinet"], 0, B.tune, 0.5 + 0.5 * (q("sp") % 2)); if (place % 2 === 0) B.note("bass-drum-mute", 0, t, { v: 0.9, g: 0.3, wet: 0.08 }); }
  else if (m === "triumph") { oom(); const dot = [0, 0.75]; if (place === 0 || place === 2) for (const f of dot) B.near(b, p.root + 7, 2).forEach((n) => B.note("trumpet", n, t + f * b.d, { v: f ? 0.7 : 0.95, len: 0.28, g: 0.3, pan: 0.15, wet: 0.35 })); B.note("snare", 0, t, { v: 0.6, g: 0.22, wet: 0.15 }); for (const f of [0.5, 0.75]) B.note("snare", 0, t + f * b.d, { v: 0.4, n: 1, g: 0.16, wet: 0.15 }); if (place === 0) { B.note("bass-drum-mute", 0, t, { v: 1, g: 0.42, wet: 0.15 }); if (b.bar % 2 === 0) B.note("cymbal", 0, t, { v: 0.6, len: 0.5, release: 0.8, g: 0.16, pan: 0.4, wet: 0.3 }); } if (b.i === 0 && b.bar % 2 === 0) lead(["kazoo", "trumpet"], 0, B.tune); }
  else if (m === "sneaky" || m === "tension") { const walk = [0, 3, 7, 6][place]!; B.note("bass-pizz", low + walk, t, { v: 0.85, g: 0.5, wet: 0.25 }); if (place % 2) B.note("violin-pizz", B.near(b, p.root + 5)[place >> 1]!, off, { v: 0.55, g: 0.2, pan: 0.4, wet: 0.35 }); B.note("triangle", 0, t, { v: place ? 0.25 : 0.5, len: 0.08, release: 0.15, g: 0.08, pan: -0.5, wet: 0.4 }); if (b.i === 0 && b.bar % 2 === 0) lead(["clarinet"], -12, b.bar % 4 ? B.answer : B.tune); }
  else if (m === "dread") { if (b.fresh) { B.note("tuba", low, t, { v: 1, g: 0.6, wet: 0.3 }); B.note("timpani", low + 12, t, { v: 0.95, g: 0.5, wet: 0.3 }); B.note("trumpet-mute", p.root + b.chord.root, t, { v: 0.9, len: Math.min(1.3, b.hold * 0.5), g: 0.24, wet: 0.5 }); B.near(b, p.root).forEach((n, i) => B.note("violin-trem", n, t, { v: 0.8, len: Math.min(3.6, b.hold), release: 0.4, attack: 0.1, g: 0.15, pan: i * 0.4 - 0.4, wet: 0.5 })); B.note("cello-trem", low + 12, t, { v: 0.9, len: Math.min(3.6, b.hold), release: 0.4, attack: 0.1, g: 0.28, wet: 0.35 }); } else if (place % 2 === 0) B.note("timpani", low + 12, t, { v: 0.6, g: 0.28, wet: 0.3 }); }
  else if (m === "sad") { if (place === 0) B.note("cello-pizz", low + 12, t, { v: 0.7, g: 0.36, wet: 0.4 }); else B.near(b, p.root).slice(1).forEach((n) => B.note("violin-pizz", n, t, { v: 0.45, g: 0.18, pan: 0.3, wet: 0.4 })); if (b.i === 0 && b.bar % 2 === 0) lead(["clarinet-long"], 0, B.tune, 1); }
};
// ------------------------------------------------------------------ marimbas that fit together as the argument does
const bright = (b: Beat, k: number, B: Band) => {
  const { p } = B, m = b.mood, e = b.e, t = b.t, q = (s: string) => hash(p.seed, s), low = B.bass(b), grow = clamp(b.bar / 4) * 0.35 + e, open = m === "wonder" || m === "triumph", unsure = m === "sneaky" || m === "tension" || m === "dread", calm = m === "curious" && e < 0.32;
  const steps = b.meter * 4, one = spread(5 + (q("one") % 3), steps, q("a") % steps), two = spread(5 + (q("two") % 4), steps, q("b") % steps), ns = B.near(b, p.root + 5, 3), high = ns.map((n) => n + 12);
  if (b.fresh && b.hold > 0.3) { const len = Math.min(b.hold, 4.2); B.note("harp", low + 12, t, { v: 0.8, g: 0.36, wet: 0.4 }); B.note("bass-long", low, t, { v: 0.55, len: Math.min(b.hold, 5.5), release: 0.5, attack: 0.05, g: 0.16 + 0.16 * e, wet: 0.15 }); (unsure ? ns.slice(0, 2) : ns).forEach((n, i) => B.note(unsure ? "cello-long" : "violin-long", unsure ? n - 12 : n, t, { v: 0.5 + 0.35 * e, len, release: 0.7, attack: 0.22, g: (open ? 0.2 : 0.1) + 0.06 * e, pan: i * 0.45 - 0.45, wet: 0.55 })); }
  const pulse = (v: number) => { for (const f of eighths) { const at = t + f * b.d, up = f ? 1 : 0.75; for (const [i, n] of [low + 12, ns[0]! - 12 + (ns[0]! - 12 > low + 14 ? 0 : 12)].entries()) { const hz = midi(n), len = b.d * 0.5; B.put(filter("lp", gen(len, (x) => { let s = 0; for (let h = 1; h <= 7; h++) s += Math.sin(6.2832 * hz * h * x + h) / h; return s * 0.3 * edge(x, len, 0.012, len * 0.55); }), 260 + 1500 * grow * grow, 0.8), at, v * up * (i ? 0.7 : 1), i ? 0.3 : -0.2, 0.12); } } };
  if (unsure) { if (b.i % 2 === 0) { B.note("marimba", ns[0]! - 12, t, { v: 0.6, g: 0.3, pan: -0.2, wet: 0.35 }); B.note("marimba", ns[1]! - 12 + (b.i ? 1 : 0), t + b.d * 0.5, { v: 0.5, g: 0.22, pan: 0.25, wet: 0.35 }); } B.note("wood-click", 0, t + b.d * (b.i % 2 ? 0.5 : 0), { v: 0.4, rate: 1.3, g: 0.07, pan: 0.5, wet: 0.4 }); if (b.i === 0) B.note("bass-pizz", low, t, { v: 0.8, g: 0.42, wet: 0.2 }); if (b.i === 0 && b.bar % 2 === 0) B.sing(k, B.tune.slice(0, 3), m, 1, (n, at, len) => B.note("clarinet-long", n, at, { v: 0.6, len, g: 0.22, wet: 0.45, pan: -0.15 })); if (e > 0.5) pulse(0.1); return; }
  for (let j = 0; j < 4; j++) { const s = (b.i * 4 + j) % steps, at = t + (j / 4) * b.d; if ((j % 2 === 0 || e > 0.42) && one[s] && !(calm && j)) B.note("marimba", ns[(s * 2 + q("walk")) % 3]!, at, { v: 0.55 + 0.2 * (j ? 0 : 1), g: 0.3 + 0.06 * e, pan: -0.4, wet: 0.25 }); if (grow > 0.55 && two[s]) B.note("marimba", high[(s + q("hand")) % 3]!, at, { v: 0.5, g: 0.2, pan: 0.45, wet: 0.3 }); if (grow > 0.75 && j % 2 === 1) B.note("cabasa", 0, at, { v: 0.5, g: 0.1, pan: 0.55, wet: 0.12 }); }
  if (calm) { if (b.i === 0 && b.bar % 2 === 0) B.sing(k, B.tune, m, 1, (n, at, len) => B.note("clarinet-long", n, at, { v: 0.55, len, g: 0.2, wet: 0.5 })); return; }
  if (grow > 0.42) pulse(0.09 + 0.1 * e); if (grow > 0.5) { if (b.i % 2 === 0) B.note("bass-pizz", low + (b.i === 2 ? 7 : 0), t, { v: 0.85, g: 0.4, wet: 0.12 }); B.note("cello-short", ns[b.i % 3]! - 12, t + b.d * 0.5, { v: 0.6, g: 0.13 * e + 0.05, pan: 0.2, wet: 0.2 }); }
  if (grow > 0.68 || open) { B.put(thump(125, 48, 0.085), t, 0.4 + 0.15 * e, 0, 0.03); if (b.i % 2 === 1) B.note("conga", 0, t, { v: 0.6, rate: 1.1, g: 0.2, pan: -0.15, wet: 0.2 }); B.put(filter("hp", noiseHit(0.05, 0.0004, 0.014, k + 3), 7000), t + b.d * 0.5, 0.1, 0.3, 0.1); }
  if (b.i === 0 && (b.bar === 0 || b.bar % 2 === 0)) B.sing(k, b.bar % 4 === 2 ? B.answer : B.tune, m, open ? 1 : 0.5 + 0.5 * (q("sp") % 2), (n, at) => { B.note("glock", n + 12, at, { v: 0.6, len: 1.1, release: 0.6, g: open ? 0.2 : 0.13, pan: 0.15, wet: 0.5 }); B.note("marimba", n, at, { v: 0.8, g: 0.34, wet: 0.3 }); });
  if (open && b.i === 0 && b.bar % 4 === 0) for (let j = 0; j < 9; j++) B.note("harp", B.step(m, j * 2 - 7) , t + j * 0.035, { v: 0.6, g: 0.17, pan: -0.6 + j * 0.15, wet: 0.5 });
};

const PLAYERS = { dark, comic, bright };
/** What is heard before anyone speaks: loud enough to make a thumb stop, and over in half a second. */
const opener = (B: Band, pal: Palette) => {
  const r = B.p.root, t = 0.015, m = B.p.beats[0]?.mood ?? "tension"; if (B.p.dur < 2) return;
  if (pal === "dark") { B.prepared(r - 24, t, 0.75); B.prepared(r - 23, t, 0.5); B.note("bass-drum", 0, t, { v: 0.95, rate: 0.9, g: 0.6, wet: 0.4 }); B.note("violin-short", r + 13, t, { v: 1, g: 0.4, wet: 0.6 }); B.note("gong-scrape", 0, t, { v: 0.7, len: 0.5, release: 0.8, g: 0.24, wet: 0.5 }); }
  if (pal === "comic") { B.note("slapstick", 0, t, { v: 0.9, g: 0.45, wet: 0.2 }); [0, 4, 7].forEach((k) => B.note("violin-pizz", r + k, t, { v: 1, g: 0.36, wet: 0.2 })); B.note("tuba", r - 24, t, { v: 1, g: 0.55 }); B.put(kazoo(r + 7, 0.16, 2), t + 0.16, 0.26, 0, 0.2); B.put(kazoo(r + 12, 0.24, 1), t + 0.32, 0.28, 0, 0.2); }
  if (pal === "bright") { [0, 2, 4, 7, 9].forEach((d, i) => { B.note("marimba", B.step(m, d), t + i * 0.055, { v: 0.85, g: 0.42, pan: -0.5 + i * 0.25, wet: 0.3 }); B.note("glock", B.step(m, d) + 12, t + i * 0.055, { v: 0.6, g: 0.2, wet: 0.5, len: 1 }); }); B.put(thump(120, 46, 0.1), t, 0.5); B.note("harp", r - 24, t, { v: 0.9, g: 0.4, wet: 0.4 }); }
};
/** The moments the picture lands. */
const land = (B: Band, pal: Palette, t: number, w: number, top: boolean) => {
  const { root: r } = B.p, g = 0.5 + 0.5 * w, b = B.p.beats.findLast((q) => q.t <= t + 0.02) ?? B.p.beats[0]!, low = B.bass(b); if (w < 0.55) return;
  if (pal === "dark") { [0, 1, 6, top ? 13 : 7].forEach((k, i) => { B.note("cello-short", low + 12 + k, t, { v: 1, g: 0.34 * g, pan: i * 0.3 - 0.4, wet: 0.5 }); if (top) { B.note("violin-trem", r + 12 + k, t, { v: 1, len: 1.1, release: 1.4, g: 0.24 * g, pan: 0.4 - i * 0.3, wet: 0.7 }); B.note("trumpet-mute", r - 12 + k, t, { v: 1, len: 0.5, release: 0.5, g: 0.14 * g, wet: 0.5 }); } }); B.note("bass-drum", 0, t, { v: 1, rate: 0.85, g: 0.8 * g, wet: 0.35 }); B.prepared(low, t, 0.5 * g); if (top) B.note("gong", 0, t, { v: 0.9, rate: 0.8, len: 2, release: 1.5, g: 0.3, wet: 0.4, n: 1 }); }
  if (pal === "comic") { B.near(b, r + 2).forEach((n) => { B.note("violin-pizz", n, t, { v: 1, g: 0.34 * g, wet: 0.25 }); if (top) B.note("trumpet", n, t, { v: 1, len: 0.4, g: 0.28, wet: 0.35 }); }); B.note("tuba", low, t, { v: 1, g: 0.6 * g }); B.note("bass-drum-mute", 0, t, { v: 1, g: 0.5 * g, wet: 0.2 }); if (top) { B.note("cymbal", 0, t, { v: 0.9, len: 0.9, release: 1, g: 0.3, wet: 0.3 }); B.note("timpani", low + 12, t, { v: 1, g: 0.5, wet: 0.3 }); } }
  if (pal === "bright") { const ns = B.near(b, r + 2); ns.forEach((n, i) => { B.note("marimba", n, t, { v: 0.95, g: 0.38 * g, pan: i * 0.4 - 0.4, wet: 0.3 }); B.note("glock", n + 12, t, { v: 0.8, g: 0.22 * g, len: 1.6, wet: 0.5 }); if (top) B.note("violin-long", n + 12, t, { v: 0.8, len: 2.2, release: 1, attack: 0.03, g: 0.26, pan: 0.4 - i * 0.4, wet: 0.6 }); }); B.put(thump(125, 42, 0.14), t, 0.7 * g, 0, 0.05); B.note("harp", low + 12, t, { v: 1, g: 0.5 * g, wet: 0.4 }); if (top) { B.note("bell-tree", 0, t, { v: 0.6, g: 0.2, wet: 0.5, len: 1.6, release: 0.8 }); B.note("cymbal", 0, t, { v: 0.6, len: 1, release: 1.4, g: 0.18, wet: 0.4 }); } }
};
/** The last thing heard: the channel's tune, cut to its bones. */
const button = (B: Band, pal: Palette) => {
  const { finish, root: r, climax, beats, dur } = B.p, t = Math.max(finish, climax + 0.35), m = beats[beats.length - 1]?.mood ?? "tension"; if (t > dur - 0.25 || dur < 2) return;
  if (pal === "dark") { B.prepared(r - 5, t, 0.42); B.prepared(r - 24, t + 0.32, 0.6); B.note("bass-long", r - 24, t + 0.32, { v: 0.9, g: 0.4, release: 0.6, wet: 0.4 }); B.note("bass-drum-soft", 0, t + 0.32, { v: 0.9, rate: 0.8, g: 0.5, wet: 0.4 }); }
  if (pal === "comic") { const a = r - 17 + 0, pom = (n: number, at: number, g: number) => { B.note("tuba", n - 12, at, { v: 0.95, g: 0.6 * g }); B.note("bassoon", n, at, { v: 0.95, g: 0.42 * g }); [0, 4, 7].forEach((k) => B.note("violin-pizz", r + (n === a ? 7 : 0) + k, at, { v: 0.9, g: 0.24 * g })); }; pom(a, t, 0.9); pom(r - 24 + 0, t + 0.3, 1); }
  if (pal === "bright") { const ok = m !== "sad"; [0, 4, 7, 12].forEach((k, i) => { const n = r + (k === 4 && !ok ? 3 : k); B.note("marimba", n, t + i * 0.05, { v: 0.85, g: 0.4, pan: i * 0.3 - 0.45, wet: 0.35 }); B.note("glock", n + 12, t + i * 0.05, { v: 0.7, g: 0.2, len: 1.2, wet: 0.5 }); }); B.note("harp", r - 24, t, { v: 0.9, g: 0.5, wet: 0.4 }); B.put(thump(110, 46, 0.1), t, 0.45); }
};

/** Writes and plays the whole piece. Needs the recordings loaded. */
export const perform = (p: Plan, pal: Palette): [Buf, Buf] => {
  const B = new Band(p, MOTIFS[pal]), player = PLAYERS[pal];
  p.beats.forEach((b, k) => { if (b.mood !== "none" && B.open(b.t) && !(k === 0 && b.d > 2)) player(b, k, B); });
  opener(B, pal);
  // a climb into the biggest moment, then nothing at all, then the moment
  const len = Math.min(3.4, p.hush - 1); if (len > 1) {
    B.put(play("cymbal", 0, { reverse: true, release: 0.004, rate: clamp(3 / len, 0.7, 2.2), v: 1 }).slice(-Math.round(len * SR)), p.hush - len, 0.34, 0.2, 0.3); const beat = 60 / p.tempo;
    for (let t = p.hush - len, i = 0; t < p.hush - 0.05; i++) { const u = 1 - (p.hush - t) / len; if (pal === "bright") B.note("marimba", B.step("wonder", i % 15) , t, { v: 0.35 + 0.5 * u, g: 0.12 + 0.22 * u, pan: Math.sin(i) * 0.5, wet: 0.25 }); else B.note(pal === "dark" ? "timpani" : "snare", p.root - 19, t, { v: 0.25 + 0.6 * u, n: i % 2, g: 0.1 + 0.3 * u, len: 0.3, wet: 0.2 }); t += beat / (pal === "bright" ? 4 : u > 0.5 ? 8 : 4); }
    if (pal === "dark") for (const k of [0, 1]) B.note("violin-trem", p.root + 12 + k, p.hush - Math.min(len, 3), { v: 0.95, len: 3, release: 0.05, attack: 1.6, g: 0.22, pan: k - 0.5, wet: 0.5 });
  }
  for (const h of p.hits) if (p.beats.findLast((b) => b.t <= h.at + 0.02)?.mood !== "none" || h.at === p.climax) land(B, pal, h.at, h.w, h.at === p.climax);
  if (!p.hits.some((h) => h.at === p.climax) && p.climax < p.finish - 0.2) land(B, pal, p.climax, 0.8, true);
  button(B, pal);
  return B.finish();
};
