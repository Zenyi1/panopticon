import { z } from "zod";
import { trace, saved, type G } from "../../engine/canvas.ts";
import { clamp, hash, lerp, noise, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import { list, named, one, optNum, optOne, optText, text } from "../../engine/schema.ts";
import type { Theme } from "../../engine/style.ts";
import { blob, brush, lit, tone } from "./pen.ts";

const BODIES = ["gaunt", "hulking", "quadruped", "serpent", "spider", "blob", "wraith", "rooted", "bird", "centipede"] as const;
export const HEADS = ["skull", "stag-skull", "bird-skull", "round", "long", "mask", "lantern", "bell", "moth", "melted", "none"] as const;
const EYES = ["hollow", "glow", "slit", "human", "buttons"] as const;
const MOUTHS = ["none", "grin", "maw", "stitched", "vertical", "needles", "lamprey"] as const;
const CROWNS = ["none", "antlers", "horns", "spikes", "branches", "halo", "candles", "fingers"] as const;
const SKINS = ["smooth", "fur", "ragged", "bone", "scales", "bark", "feathers", "wet"] as const;
const EXTRAS = ["wings", "tail", "veil", "tentacles", "long-hair", "ribs", "chains", "lure", "second-face", "heart"] as const;
const HANDS = ["claws", "fingers", "hooves", "stumps"] as const;
/** Whatever the writer leaves out is chosen from the creature's name, so a name always looks the same. */
export const CreatureSchema = named("Creature", z.strictObject({
  name: text(40), body: optOne(BODIES), height: optNum(0.3, 3), bulk: optNum(0, 1), limbs: optNum(0, 14), limbLength: optNum(0.3, 1.8),
  head: optOne(HEADS), headSize: optNum(0.4, 2.5), eyes: optNum(0, 14), eyeSize: optNum(0.3, 3), eyeStyle: optOne(EYES), mouth: optOne(MOUTHS), crown: optOne(CROWNS),
  skin: optOne(SKINS), hands: optOne(HANDS), extras: list(one(EXTRAS), 5), look: optText(20),
}));
export type CreatureSpec = z.output<typeof CreatureSchema>;
export interface Creature { body: (typeof BODIES)[number]; height: number; bulk: number; limbs: number; limbLength: number; head: (typeof HEADS)[number]; headSize: number; eyes: number; eyeSize: number; eyeStyle: (typeof EYES)[number]; mouth: (typeof MOUTHS)[number]; crown: (typeof CROWNS)[number]; skin: (typeof SKINS)[number]; hands: (typeof HANDS)[number]; extras: string[]; seed: number; name: string }

const known = new WeakMap<object, Creature>();
export const resolve = (s: CreatureSpec): Creature => {
  const had = known.get(s); if (had) return had;
  const r = rng("creature", s.name.toLowerCase(), s.look ?? ""), body = s.body ?? r.pick(BODIES);
  const limbs: Record<string, [number, number]> = { gaunt: [2, 2], hulking: [2, 4], quadruped: [4, 4], serpent: [0, 0], spider: [6, 8], blob: [0, 5], wraith: [2, 2], rooted: [3, 6], bird: [2, 2], centipede: [8, 12] };
  const pick = { height: r.range(0.9, 1.25), bulk: r(), limbs: r.int(...limbs[body]!), limbLength: r.range(0.8, 1.25), head: r.pick(HEADS), headSize: r.range(0.8, 1.4), eyes: r.pick([1, 2, 2, 2, 3, 4, 6, 9]), eyeSize: r.range(0.7, 1.4), eyeStyle: r.pick(EYES), mouth: r.pick(MOUTHS), crown: r.pick(CROWNS), skin: r.pick(SKINS), hands: r.pick(HANDS) };
  const extras = s.extras.length ? s.extras : r.chance(0.6) ? [r.pick(EXTRAS)] : [];
  const out = { ...pick, body, extras, name: s.name, seed: hash("look", s.name.toLowerCase(), s.look ?? "") % 100000 } as Creature;
  for (const k of Object.keys(pick) as (keyof typeof pick)[]) if (s[k] !== undefined) (out as any)[k] = s[k];
  out.limbs = Math.round(out.limbs); out.eyes = Math.round(out.eyes);
  known.set(s, out); return out;
};

interface Mood { /** seconds */ t: number; b: number; /** 0 calm .. 1 attacking */ rage: number; moving: boolean; theme: Theme }
interface Limb { a: P; k: P; e: P; w: number; hand: boolean }
interface Build { torso: { p: P[]; w: number[] }; limbs: Limb[]; head: P; headR: number; tilt: number }
const sway = (m: Mood, hz: number, ph: number) => Math.sin(m.t * hz * TAU + ph);

/** Skeleton in units of the creature's height: feet at y = 0, facing right. */
const build = (c: Creature, m: Mood): Build => {
  const r = rng("build", c.seed), breath = sway(m, 0.28, 0) * 0.008, bk = c.bulk, LL = c.limbLength, L: Limb[] = [], step = m.moving ? 1 : 0.12, hz = m.moving ? 1.1 : 0.2, hr = 0.085 * c.headSize, reach = m.rage;
  const leg = (a: P, x: number, w: number, ph: number, back = 1) => { const s = sway(m, hz, ph), lift = Math.max(0, Math.cos(m.t * hz * TAU + ph)) * 0.06 * step; const e: P = [x + s * 0.09 * step, -lift]; L.push({ a, k: [(a[0] + e[0]) / 2 + 0.07 * back * LL, (a[1] + e[1]) / 2], e, w, hand: false }); };
  const arm = (a: P, side: number, i: number, w: number) => { const s = sway(m, 0.3, i * 2), up = lerp(0, 0.5, reach); const e: P = [a[0] + side * (0.17 + 0.09 * LL) + reach * 0.16 + s * 0.015, a[1] + 0.52 * LL * (1 - up * 1.35) + s * 0.02]; L.push({ a, k: [a[0] + side * (0.19 + 0.07 * bk + reach * 0.08), a[1] + 0.2 * LL * (1 - up)], e, w, hand: true }); };
  switch (c.body) {
    case "gaunt": {
      const hunch = r.range(0.02, 0.14), hip: P = [-0.02, -0.46], sh: P = [hunch * 0.5, -0.8 + breath], w = 0.09 + bk * 0.07;
      leg([-0.03, -0.45], -0.09, 0.045 + bk * 0.02, 0); leg([0.02, -0.45], 0.07, 0.045 + bk * 0.02, Math.PI);
      for (let i = 0; i < Math.max(0, c.limbs); i++) arm([sh[0] + (i % 2 ? 0.05 : -0.05), sh[1] + 0.02 + Math.floor(i / 2) * 0.08], i % 2 ? 1 : -1, i, 0.036 + bk * 0.02);
      return { torso: { p: [hip, [-0.05, -0.62], sh], w: [w * 0.8, w * 0.72, w * 1.5] }, limbs: L, head: [sh[0] + hunch * 0.5, sh[1] - hr * 1.5], headR: hr, tilt: sway(m, 0.11, 1) * 0.12 };
    }
    case "hulking": {
      const sh: P = [0.02, -0.76 + breath]; leg([-0.12, -0.34], -0.17, 0.12, 0, 0.6); leg([0.1, -0.34], 0.15, 0.12, Math.PI, 0.6);
      for (let i = 0; i < c.limbs; i++) arm([(i % 2 ? 0.2 : -0.2) * (1 + bk * 0.3), sh[1] + 0.03 + Math.floor(i / 2) * 0.13], i % 2 ? 1 : -1, i, 0.09 + bk * 0.04);
      return { torso: { p: [[0, -0.3], [-0.03, -0.52], sh], w: [0.3 + bk * 0.1, 0.4 + bk * 0.16, 0.42 + bk * 0.2] }, limbs: L, head: [0.13, sh[1] - hr * 0.55], headR: hr, tilt: 0.14 };
    }
    case "quadruped": {
      const y = -0.56 * lerp(0.85, 1.12, LL - 0.3), n = Math.max(2, c.limbs), w = 0.13 + bk * 0.13;
      for (let i = 0; i < n; i++) { const u = i / Math.max(1, n - 1), x = lerp(-0.34, 0.3, u); leg([x, y + 0.03], x + r.range(-0.03, 0.05), 0.05 + bk * 0.025, i * 2.4, u > 0.5 ? -0.8 : 1); }
      const nod = sway(m, 0.23, 0) * 0.02 + reach * 0.05;
      return { torso: { p: [[-0.4, y], [-0.1, y - 0.03 + breath], [0.26, y - 0.05], [0.42, y - 0.17], [0.5, y - 0.27 + nod]], w: [w * 0.7, w * 0.85, w * 1.25, w * 0.7, w * 0.5] }, limbs: L, head: [0.56, y - 0.31 + nod], headR: hr, tilt: 0.25 + nod };
    }
    case "serpent": {
      const n = 13, w = 0.09 + bk * 0.09, p = Array.from({ length: n }, (_, i): P => { const u = i / (n - 1); return u < 0.55 ? [lerp(-0.46, 0.2, u / 0.55) , -w * 0.45 - Math.max(0, Math.sin(u * 17 + m.t * (m.moving ? 5 : 0.8))) * 0.05] : [0.2 + Math.sin((u - 0.55) * 7 + 0.4) * -0.24 + sway(m, 0.2, u * 3) * 0.03, -w * 0.45 - ((u - 0.55) / 0.45) ** 1.1 * 0.8]; });
      for (let i = 0; i < c.limbs; i++) { const q = p[Math.min(n - 1, 7 + (i % 5))]!; arm(q, i % 2 ? 1 : -1, i, 0.03); }
      const h = p[n - 1]!; return { torso: { p, w: p.map((_, i) => w * (0.25 + 0.9 * Math.sin((i / (n - 1)) * 2.4 + 0.15))) }, limbs: L, head: [h[0] + 0.03, h[1] - hr * 0.6], headR: hr, tilt: sway(m, 0.17, 0) * 0.15 };
    }
    case "spider": {
      const y = -0.4 - sway(m, 0.4, 0) * 0.012, n = Math.max(4, c.limbs), w = 0.22 + bk * 0.14;
      for (let i = 0; i < n; i++) { const side = i % 2 ? 1 : -1, u = Math.floor(i / 2) / Math.max(1, Math.ceil(n / 2) - 1), x = side * lerp(0.2, 0.62, u) * lerp(0.8, 1.1, LL - 0.4), s = sway(m, m.moving ? 1.6 : 0.3, i * 1.9), e: P = [x + s * 0.05 * step, -Math.max(0, s) * 0.08 * step - (reach > 0.4 && u > 0.7 ? reach * 0.55 : 0)]; L.push({ a: [side * w * 0.3, y], k: [x * 0.72, y - 0.32 * LL - u * 0.1], e, w: 0.036 + bk * 0.012, hand: false }); }
      return { torso: { p: [[-w * 0.65, y - 0.05], [-w * 0.2, y - 0.03], [w * 0.4, y + 0.02]], w: [w * 0.9, w * 1.05, w * 0.55] }, limbs: L, head: [w * 0.62, y + 0.01], headR: hr * 1.05, tilt: 0.1 };
    }
    case "blob": {
      const w = 0.62 + bk * 0.3; for (let i = 0; i < c.limbs; i++) { const u = (i + 0.5) / c.limbs; arm([lerp(-0.26, 0.26, u), -0.3 - Math.sin(u * Math.PI) * 0.22], u < 0.5 ? -1 : 1, i, 0.045); }
      return { torso: { p: [[0, -0.02], [-0.02, -0.2], [0.02, -0.44 + breath * 2], [0.04, -0.66 + breath * 3]], w: [w, w * 1.02, w * 0.8, w * 0.42] }, limbs: L, head: [0.05, -0.6 + breath * 3], headR: hr * 1.5, tilt: sway(m, 0.13, 0) * 0.08 };
    }
    case "wraith": {
      const f = -0.08 - sway(m, 0.17, 0) * 0.02; for (let i = 0; i < c.limbs; i++) arm([(i % 2 ? 0.07 : -0.07), -0.74 + f + Math.floor(i / 2) * 0.1], i % 2 ? 1 : -1, i, 0.034);
      return { torso: { p: [[sway(m, 0.2, 2) * 0.05 - 0.04, f], [-0.02, -0.34 + f], [0, -0.62 + f], [0.02, -0.82 + f]], w: [0.34 + bk * 0.16, 0.28 + bk * 0.12, 0.22 + bk * 0.1, 0.13] }, limbs: L, head: [0.03, -0.86 + f], headR: hr, tilt: sway(m, 0.1, 0) * 0.14 };
    }
    case "rooted": {
      const w = 0.12 + bk * 0.13; for (let i = 0; i < Math.max(2, c.limbs); i++) { const side = i % 2 ? 1 : -1, y = -0.42 - (i / c.limbs) * 0.36, s = sway(m, 0.16, i) * 0.02; L.push({ a: [side * w * 0.2, y], k: [side * (0.17 + r() * 0.08) * LL, y - 0.06 + r.range(-0.05, 0.08)], e: [side * (0.28 + r() * 0.14) * LL + s, y - 0.2 * LL + reach * 0.16 + s], w: 0.04, hand: true }); }
      for (const x of [-0.24, -0.1, 0.12, 0.26]) L.push({ a: [x * 0.2, -0.12], k: [x * 0.6, -0.06], e: [x, 0], w: 0.055, hand: false });
      return { torso: { p: [[0, 0], [0.02, -0.25], [-0.03, -0.52], [0.02, -0.8 + breath]], w: [w * 1.4, w, w * 0.95, w * 0.8] }, limbs: L, head: [0.02, -0.82 + breath], headR: hr, tilt: sway(m, 0.08, 0) * 0.1 };
    }
    case "bird": {
      const w = 0.26 + bk * 0.16; leg([-0.03, -0.42], -0.05, 0.026, 0, -1); leg([0.05, -0.42], 0.09, 0.026, Math.PI, -1);
      return { torso: { p: [[-0.22, -0.4], [-0.06, -0.5], [0.08, -0.66 + breath], [0.13, -0.84 + breath]], w: [w * 0.35, w, w * 0.95, w * 0.36] }, limbs: L, head: [0.17, -0.88 + breath], headR: hr, tilt: 0.1 + (Math.sin(m.t * 0.9) > 0.7 ? 0.35 : 0) };
    }
    case "centipede": {
      const n = 15, p = Array.from({ length: n }, (_, i): P => { const u = i / (n - 1); return [Math.sin(u * 5 + m.t * (m.moving ? 3 : 0.7)) * 0.12 * (0.4 + u) - 0.03 + (u < 0.18 ? (u - 0.18) * 1.5 : 0), -0.05 - Math.max(0, u - 0.1) * 0.9]; }), w = 0.09 + bk * 0.07;
      for (let i = 0; i < Math.max(6, c.limbs); i++) { const q = p[2 + Math.floor((i / Math.max(6, c.limbs)) * (n - 3))]!, side = i % 2 ? 1 : -1, s = sway(m, 0.8, i * 0.9) * 0.03; L.push({ a: q, k: [q[0] + side * 0.13 * LL, q[1] - 0.05 + s], e: [q[0] + side * 0.2 * LL, q[1] + 0.08 + s * 2], w: 0.022, hand: false }); }
      const h = p[n - 1]!; return { torso: { p, w: p.map((_, i) => w * (i % 2 ? 1.12 : 0.86) * (i < 3 ? 0.6 : 1)) }, limbs: L, head: [h[0], h[1] - hr * 0.5], headR: hr, tilt: sway(m, 0.2, 0) * 0.2 };
    }
  }
};

/** Outline of a spine with per-point widths. */
const hull = (p: P[], w: number[]): P[] => {
  const q = spline(p, false, 6), L: P[] = [], R: P[] = [], n = q.length;
  for (let i = 0; i < n; i++) {
    const u = (i / (n - 1)) * (w.length - 1), k = Math.min(w.length - 2, Math.floor(u)), ww = lerp(w[k]!, w[k + 1]!, u - k) / 2, a = q[Math.max(0, i - 1)]!, b = q[Math.min(n - 1, i + 1)]!, dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    L.push([q[i]![0] - (dy / l) * ww, q[i]![1] + (dx / l) * ww]); R.push([q[i]![0] + (dy / l) * ww, q[i]![1] - (dx / l) * ww]);
  }
  const cap = (a: P, b: P): P[] => { const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rr = Math.hypot(a[0] - b[0], a[1] - b[1]) / 2, s = Math.atan2(a[1] - cy, a[0] - cx); return Array.from({ length: 5 }, (_, i): P => [cx + Math.cos(s - ((i + 1) / 6) * Math.PI) * rr, cy + Math.sin(s - ((i + 1) / 6) * Math.PI) * rr]); };
  return [...L, ...cap(L[n - 1]!, R[n - 1]!), ...R.reverse(), ...cap(R[n - 1]!, L[0]!)];
};

/** Head alone, radius R pixels, centred on 0,0 facing right-ish. Also used on wheels and for close-ups. */
export const drawHead = (g: G, c: Creature, R: number, m: Mood, on: "shape" | "face" | "both" = "both") => {
  const th = m.theme, ink = tone(th, 0.02), bone = tone(th, 0.86), acc = th.accent!, r = rng("head", c.seed), b = m.b, S = c.seed;
  const pale = ["skull", "stag-skull", "bird-skull", "mask"].includes(c.head), base = pale ? bone : ink, open = clamp(0.25 + m.rage * 0.9);
  const shape: Record<Creature["head"], () => P[]> = {
    round: () => ellipse(0, 0, R, R * 1.08), none: () => [],
    skull: () => spline([[-R * 0.98, -R * 0.2], [-R * 0.6, -R * 0.98], [R * 0.3, -R * 1.08], [R * 0.98, -R * 0.35], [R * 0.72, R * 0.35], [R * 0.52, R * 1.02], [-R * 0.28, R * 1.05], [-R * 0.62, R * 0.42]], true),
    "stag-skull": () => spline([[-R * 0.72, -R * 0.62], [0, -R * 0.95], [R * 0.72, -R * 0.62], [R * 0.52, R * 0.2], [R * 0.3, R * 1.45], [0, R * 1.72], [-R * 0.3, R * 1.45], [-R * 0.52, R * 0.2]], true),
    "bird-skull": () => spline([[-R * 0.85, -R * 0.2], [-R * 0.3, -R * 0.9], [R * 0.5, -R * 0.72], [R * 0.95, -R * 0.15], [R * 2.3, R * 0.75], [R * 0.85, R * 0.55], [0, R * 0.72], [-R * 0.7, R * 0.45]], true),
    long: () => spline([[-R * 0.62, -R * 1.2], [0, -R * 1.5], [R * 0.62, -R * 1.2], [R * 0.6, R * 0.4], [R * 0.32, R * 1.4], [-R * 0.32, R * 1.4], [-R * 0.6, R * 0.4]], true),
    mask: () => spline([[-R * 0.8, -R * 0.8], [0, -R * 1.12], [R * 0.8, -R * 0.8], [R * 0.72, R * 0.4], [0, R * 1.25], [-R * 0.72, R * 0.4]], true),
    lantern: () => [[-R * 0.62, -R * 0.8], [R * 0.62, -R * 0.8], [R * 0.86, R * 0.9], [-R * 0.86, R * 0.9], [-R * 0.62, -R * 0.8]],
    bell: () => spline([[-R * 0.3, -R], [R * 0.3, -R], [R * 0.68, -R * 0.2], [R * 1.05, R * 0.95], [-R * 1.05, R * 0.95], [-R * 0.68, -R * 0.2]], true),
    moth: () => spline([[-R * 0.9, 0], [-R * 0.5, -R * 0.85], [R * 0.5, -R * 0.85], [R * 0.9, 0], [R * 0.4, R * 0.9], [-R * 0.4, R * 0.9]], true),
    melted: () => spline(Array.from({ length: 11 }, (_, i): P => { const a = (i / 11) * TAU; return [Math.cos(a) * R * r.range(0.7, 1.15), Math.sin(a) * R * (Math.sin(a) > 0 ? r.range(1, 1.9) : 1)]; }), true),
  };
  const pts = shape[c.head]();
  if (on !== "face") {
    const horn = (p: P[], w: number) => { brush(g, spline(p), { w: w * 1.35, color: ink, seed: S, b, from: 1, to: 0.1 }); brush(g, spline(p), { w: w * 0.6, color: tone(th, 0.62), seed: S, b, from: 1, to: 0.05 }); };
    for (const s of [-1, 1]) switch (c.crown) {
      case "antlers": { const k = r.range(0.85, 1.25), p: P[] = [[s * R * 0.4, -R * 0.75], [s * R * 1.1 * k, -R * 1.5], [s * R * 1.35 * k, -R * 2.5 * k], [s * R * 0.95 * k, -R * 3.2 * k]]; horn(p, R * 0.2); const q = spline(p); for (const u of [0.35, 0.55, 0.75]) { const o = q[Math.floor(u * (q.length - 1))]!; horn([o, [o[0] + s * R * 0.55, o[1] - R * 0.3], [o[0] + s * R * 0.75, o[1] - R * 0.8]], R * 0.12); } break; }
      case "horns": horn([[s * R * 0.55, -R * 0.6], [s * R * 1.35, -R * 1.05], [s * R * 1.5, -R * 1.9], [s * R * 0.95, -R * 2.35]], R * 0.36); break;
      case "spikes": for (let i = 0; i < 3; i++) horn([[s * R * (0.12 + i * 0.32), -R * (0.95 - i * 0.2)], [s * R * (0.2 + i * 0.55), -R * (2 - i * 0.35)]], R * 0.2); break;
      case "branches": for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + s * (0.18 + i * 0.36), l = R * r.range(1.4, 2.2), e: P = [Math.cos(a) * (R + l), Math.sin(a) * (R + l)], h: P = [Math.cos(a) * (R + l * 0.5), Math.sin(a) * (R + l * 0.5)]; brush(g, [[Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8], h, e], { w: R * 0.14, color: ink, seed: i, b, from: 1, to: 0.1 }); brush(g, [h, [h[0] + s * R * 0.5, h[1] - R * 0.4]], { w: R * 0.08, color: ink, seed: i + 5, b, to: 0.1 }); } break;
      case "fingers": for (let i = 0; i < 3; i++) { const a = -Math.PI / 2 + s * (0.16 + i * 0.32) + Math.sin(m.t * 2 + i + s) * 0.05, x = Math.cos(a), y = Math.sin(a); brush(g, spline([[x * R * 0.8, y * R * 0.8], [x * R * 1.6, y * R * 1.6], [x * R * 2 + s * R * 0.12, y * R * 2.05]]), { w: R * 0.26, color: ink, seed: i, b, from: 1, to: 0.6 }); } break;
      case "candles": if (s > 0) for (let i = -2; i <= 2; i++) { const x = i * R * 0.36, y = -R * (1 - Math.abs(i) * 0.13), h = R * r.range(0.45, 0.8), fl = noise(m.t * 9 + i, S) * R * 0.05; blob(g, [[x - R * 0.1, y], [x - R * 0.1, y - h], [x + R * 0.1, y - h], [x + R * 0.1, y]], { fill: tone(th, 0.75), seed: i + 9, b, rough: 0.5 }); blob(g, spline([[x, y - h], [x - R * 0.1, y - h - R * 0.15], [x + fl, y - h - R * 0.45], [x + R * 0.1, y - h - R * 0.15]], true), { fill: mix2(th), seed: i, b, rough: 0.5 }); } break;
      case "halo": if (s > 0) { g.strokeStyle = tone(th, 0.7); g.lineWidth = R * 0.07; for (const k of [1.55, 1.75]) { trace(g, ellipse(0, -R * 0.15, R * k, R * k)); g.stroke(); } for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU + m.t * 0.1; brush(g, [[Math.cos(a) * R * 1.8, -R * 0.15 + Math.sin(a) * R * 1.8], [Math.cos(a) * R * (i % 2 ? 2 : 2.3), -R * 0.15 + Math.sin(a) * R * (i % 2 ? 2 : 2.3)]], { w: R * 0.08, color: tone(th, 0.7), seed: i }); } } break;
    }
    if (c.head === "moth") for (const s of [-1, 1]) { const p = spline([[s * R * 0.2, -R * 0.8], [s * R * 0.7, -R * 1.6], [s * R * 1.4, -R * 1.9]]); brush(g, p, { w: R * 0.09, color: ink, seed: 3, b }); for (let i = 3; i < p.length; i += 2) brush(g, [p[i]!, [p[i]![0] + s * R * 0.14, p[i]![1] + R * 0.24]], { w: R * 0.05, color: ink, seed: i, b }); }
    if (c.extras.includes("long-hair")) for (let i = 0; i < 16; i++) { const u = i / 15, x = lerp(-0.95, 0.95, u) * R; if (Math.abs(u - 0.62) < 0.1) continue; brush(g, spline([[x * 0.7, -R * 0.9], [x * 1.2, R * 0.2], [x * 1.25 + noise(m.t * 0.8 + i, S) * R * 0.3, R * r.range(2, 3.6)]]), { w: R * 0.24, color: ink, seed: i, b, from: 0.8, to: 0.05 }); }
    if (pts.length) blob(g, pts, { fill: base, seed: S, b, rough: Math.min(1.6, R / 40) });
    if (c.head === "lantern") { blob(g, [[-R * 0.5, -R * 0.55], [R * 0.5, -R * 0.55], [R * 0.68, R * 0.66], [-R * 0.68, R * 0.66]], { fill: mix2(th), seed: 1, b }); for (const x of [-0.22, 0.22]) brush(g, [[x * R, -R * 0.6], [x * R * 1.3, R * 0.7]], { w: R * 0.09, color: ink, seed: 2, b, from: 1, to: 1 }); blob(g, [[-R * 0.75, -R * 0.8], [0, -R * 1.45], [R * 0.75, -R * 0.8]], { fill: ink, seed: 4, b }); }
    if (c.skin === "fur" && pts.length && !pale) for (let i = 0; i < pts.length; i += 2) { const [x, y] = pts[i]!, l = 1.22 + r() * 0.16; brush(g, [[x * 0.92, y * 0.92], [x * l, y * l + R * 0.1]], { w: R * 0.13, color: ink, seed: i, b, from: 1, to: 0.05 }); }
  }
  if (on === "shape") return;
  // ---- face
  const feat = pale || c.head === "lantern" ? ink : bone, ey0 = c.head === "stag-skull" ? -R * 0.38 : c.head === "bird-skull" ? -R * 0.2 : c.head === "long" ? -R * 0.55 : -R * 0.18;
  const n = c.eyes, spread = c.head === "none" || c.body === "blob" ? 1.25 : 0.62, er = R * 0.2 * c.eyeSize * (n > 4 ? 0.62 : 1) * (1 + m.rage * 0.2);
  const spots: P[] = n === 1 ? [[0, ey0]] : n === 2 ? [[-R * 0.4, ey0], [R * 0.4, ey0]] : Array.from({ length: n }, (_, i): P => { const a = i * 2.39996, q = Math.sqrt((i + 0.4) / n) * R * spread * 1.05; return [Math.cos(a) * q, ey0 + Math.sin(a) * q * 0.8]; });
  const blink = (i: number) => (noise(m.t * 0.9 + i * 3.3, S) > 0.82 ? 0.12 : 1);
  spots.forEach(([x, y], i) => {
    const e = er * (n > 3 ? 0.7 + ((i * 37) % 10) / 14 : 1), sq = blink(i), look = noise(m.t * 0.6, S + 5) * e * 0.3;
    if (c.eyeStyle === "hollow") { blob(g, ellipse(x, y, e * 1.15, e * 1.3, 18), { fill: pale || c.head === "lantern" ? ink : bone, seed: i, b, rough: 0.8 }); g.fillStyle = acc; g.beginPath(); g.arc(x + look, y, e * 0.26, 0, TAU); g.fill(); }
    else if (c.eyeStyle === "glow") { const col = pale ? acc : mix2(th); if (pale) blob(g, ellipse(x, y, e * 1.25, e * 1.3, 18), { fill: ink, seed: i, b, rough: 0.8 }); saved(g, () => { const gr = g.createRadialGradient(x, y, 0, x, y, e * 3); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); g.globalAlpha *= 0.5; g.fillStyle = gr; g.fillRect(x - e * 3, y - e * 3, e * 6, e * 6); }); blob(g, ellipse(x, y, e * 0.72, e * 0.72 * sq, 14), { fill: tone(th, 1), seed: i, b, rough: 0.6 }); }
    else if (c.eyeStyle === "slit") { blob(g, spline([[x - e * 1.4, y + e * 0.2], [x, y - e * 0.75 * sq], [x + e * 1.4, y - e * 0.1], [x, y + e * 0.6 * sq]], true), { fill: pale ? ink : mix2(th), seed: i, b, rough: 0.6 }); blob(g, ellipse(x + look, y, e * 0.17, e * 0.56 * sq, 10), { fill: pale ? acc : ink, seed: i, b, rough: 0.3 }); }
    else if (c.eyeStyle === "human") { blob(g, spline([[x - e * 1.3, y], [x, y - e * 0.9 * sq], [x + e * 1.3, y], [x, y + e * 0.75 * sq]], true), { fill: tone(th, 1), seed: i, b, rough: 0.6 }); if (sq > 0.5) { blob(g, ellipse(x + look, y, e * 0.52, e * 0.52, 14), { fill: tone(th, 0.3), seed: i, b, rough: 0.3 }); g.fillStyle = "#000"; g.beginPath(); g.arc(x + look, y, e * 0.24, 0, TAU); g.fill(); } brush(g, spline([[x - e * 1.4, y], [x, y - e * 0.95 * sq], [x + e * 1.4, y]]), { w: e * 0.22, color: pale ? ink : tone(th, 0.45), seed: i, b }); }
    else { blob(g, ellipse(x, y, e, e, 16), { fill: tone(th, 0.72), seed: i, b, rough: 0.5 }); g.strokeStyle = ink; g.lineWidth = e * 0.16; g.beginPath(); g.moveTo(x - e * 0.45, y - e * 0.45); g.lineTo(x + e * 0.45, y + e * 0.45); g.moveTo(x + e * 0.45, y - e * 0.45); g.lineTo(x - e * 0.45, y + e * 0.45); g.stroke(); }
  });
  if (c.head === "skull" || c.head === "mask") { const y = R * 0.2; brush(g, [[-R * 0.05, y - R * 0.12], [-R * 0.12, y + R * 0.12]], { w: R * 0.1, color: ink, seed: 8, b }); brush(g, [[R * 0.07, y - R * 0.12], [R * 0.13, y + R * 0.12]], { w: R * 0.1, color: ink, seed: 9, b }); }
  if (c.head === "stag-skull") for (const s of [-1, 1]) { brush(g, [[s * R * 0.1, R * 1.05], [s * R * 0.16, R * 1.45]], { w: R * 0.13, color: ink, seed: 8, b }); brush(g, [[s * R * 0.06, -R * 0.1], [s * R * 0.12, R * 0.8]], { w: R * 0.04, color: ink, seed: 9, b }); }
  if (c.head === "bird-skull") brush(g, spline([[R * 0.55, R * 0.36], [R * 1.3, R * 0.42 + open * R * 0.05], [R * 2.15, R * 0.72]]), { w: R * 0.07, color: ink, seed: 3, b });
  const my = c.head === "stag-skull" ? R * 0.9 : c.head === "long" ? R * 0.65 : R * 0.55, mw = R * 0.62;
  if (c.head === "bird-skull") return;
  switch (c.mouth) {
    case "grin": { const up = spline([[-mw, my - R * 0.22], [0, my + R * 0.05], [mw, my - R * 0.22]]), lo = spline([[mw, my - R * 0.22], [0, my + R * (0.25 + open * 0.35)], [-mw, my - R * 0.22]]); blob(g, [...up, ...lo], { fill: feat, seed: 4, b, rough: 0.6 }); const inv = feat === ink ? bone : ink; for (let i = 1; i < 9; i++) { const x = lerp(-mw, mw, i / 9), d = 1 - (x / mw) ** 2; brush(g, [[x, my - R * 0.2 + d * R * 0.24], [x, my - R * 0.18 + d * R * (0.4 + open * 0.34)]], { w: R * 0.05, color: inv, seed: i, b, from: 1, to: 1, rough: 0.4 }); } break; }
    case "maw": { const h = R * (0.22 + open * 0.55), hole = ellipse(0, my + h * 0.3, mw * 0.9, h, 24); blob(g, hole, { fill: feat === ink ? ink : acc, seed: 4, b }); const tooth = feat === ink ? bone : tone(th, 0.95); for (let i = 0; i < 7; i++) { const u = (i + 0.5) / 7, x = lerp(-mw * 0.78, mw * 0.78, u), e = Math.sqrt(Math.max(0, 1 - (x / (mw * 0.9)) ** 2)) * h; g.fillStyle = tooth; for (const s of [-1, 1]) { trace(g, [[x - R * 0.075, my + h * 0.3 + s * e], [x + R * 0.075, my + h * 0.3 + s * e], [x, my + h * 0.3 + s * e * 0.35]], true); g.fill(); } } break; }
    case "stitched": { const p = spline([[-mw, my - R * 0.05], [-mw * 0.3, my + R * 0.06], [mw * 0.4, my - R * 0.02], [mw, my - R * 0.12]]); brush(g, p, { w: R * 0.08, color: feat, seed: 4, b, from: 0.6, to: 0.6 }); for (let i = 0; i < 6; i++) { const q = p[Math.floor(((i + 0.5) / 6) * p.length)]!; brush(g, [[q[0] - R * 0.03, q[1] - R * 0.15], [q[0] + R * 0.03, q[1] + R * 0.15]], { w: R * 0.05, color: feat, seed: i, b, from: 1, to: 1 }); } break; }
    case "vertical": { const h = R * 0.75, w = R * (0.1 + open * 0.3), cy = R * 0.35; blob(g, spline([[0, cy - h], [w, cy], [0, cy + h], [-w, cy]], true), { fill: acc, seed: 4, b }); for (let i = 0; i < 6; i++) { const y = lerp(cy - h * 0.7, cy + h * 0.7, i / 5), ww = w * (1 - ((y - cy) / h) ** 2); g.fillStyle = tone(th, 0.95); for (const s of [-1, 1]) { trace(g, [[s * ww * 1.15, y - R * 0.05], [s * ww * 1.15, y + R * 0.05], [s * ww * 0.3, y]], true); g.fill(); } } break; }
    case "needles": for (let i = 0; i < 13; i++) { const x = lerp(-mw, mw, i / 12), d = 1 - (x / mw) ** 2; brush(g, [[x, my - R * 0.16 * (1 - d)], [x + noise(i, S) * R * 0.05, my + d * R * (0.45 + open * 0.4)]], { w: R * 0.055, color: feat, seed: i, b, from: 1, to: 0 }); } break;
    case "lamprey": { const q = R * (0.4 + open * 0.22); blob(g, ellipse(0, my, q, q, 26), { fill: feat === ink ? ink : acc, seed: 4, b }); for (const k of [0.95, 0.62, 0.34]) for (let i = 0; i < 11 * k + 3; i++) { const a = (i / (11 * k + 3)) * TAU + k * 3, x = Math.cos(a), y = Math.sin(a); g.fillStyle = tone(th, 0.92); trace(g, [[(x - y * 0.12) * q * k, my + (y + x * 0.12) * q * k], [(x + y * 0.12) * q * k, my + (y - x * 0.12) * q * k], [x * q * (k - 0.22), my + y * q * (k - 0.22)]], true); g.fill(); } break; }
  }
};
const mix2 = (th: Theme) => th.lamp!;

/** Left, right, top and bottom of each kind of head, in head radii. */
const SPAN: Record<Creature["head"], [number, number, number, number]> = { none: [1.3, 1.3, 1.25, 1.1], round: [1.06, 1.06, 1.12, 1.12], skull: [1.02, 1.02, 1.12, 1.1], "stag-skull": [0.78, 0.78, 1, 1.75], "bird-skull": [0.9, 2.3, 0.95, 0.85], long: [0.68, 0.68, 1.5, 1.45], mask: [0.86, 0.86, 1.15, 1.28], lantern: [0.9, 0.9, 1.48, 0.95], bell: [1.1, 1.1, 1.02, 1], moth: [0.92, 0.92, 0.95, 0.95], melted: [1.15, 1.15, 1.15, 1.9] };
/** Where the face is, as parts of the creature's height from its feet, facing right. */
export const creatureFace = (c: Creature, m: { t: number; rage: number; moving: boolean }) => {
  const k = build(c, m as Mood), R = k.headR, s = SPAN[c.head], wide = c.body === "blob" ? 1.3 : 0, [l, r, u, d] = [Math.max(s[0], wide), Math.max(s[1], wide), s[2], s[3]];
  return { x: k.head[0] + ((r - l) / 2) * R, y: k.head[1] + ((d - u) / 2) * R, w: (l + r) * R, h: (u + d) * R };
};
/** Whole creature, feet at 0,0, `H` pixels tall. */
export const drawCreature = (g: G, c: Creature, H: number, m: Mood, rim: { side: number; color: string }) => {
  const k = build(c, m), th = m.theme, ink = tone(th, 0.02), S = c.seed, b = m.b, U = (p: P): P => [p[0] * H, p[1] * H], r = rng("skin", S), has = (x: string) => c.extras.includes(x);
  const torso = hull(k.torso.p.map(U), k.torso.w.map((w) => w * H)).map(([x, y]): P => [x, Math.min(y, 3)]);
  const head = U(k.head), R = k.headR * H, pad = H * 0.4 + R * 3.4;
  const headed = (q: G, on: "shape" | "face") => saved(q, () => { q.translate(...head); q.rotate(k.tilt); drawHead(q, c, R, m, on); });
  lit(g, { x: -H * 0.8 - 40, y: -H * 1.02 - pad * 0.75, w: H * 1.6 + 80, h: H * 1.06 + pad * 0.75 + 30 }, { rim: rim.color, side: rim.side, width: Math.max(2.5, H * 0.0045) }, (q) => {
    if (has("wings")) for (const s of [-1, 1]) { const o = U(k.torso.p[k.torso.p.length - 1]!), f = sway(m, m.moving ? 1.6 : 0.3, 0) * 0.08, tip: P[] = [0, 1, 2, 3].map((i) => [o[0] + s * H * (0.24 + i * 0.13), o[1] - H * (0.2 - i * 0.16 + f * (1 + i * 0.3))]); for (let i = 0; i < 4; i++) brush(q, spline([o, [(o[0] + tip[i]![0]) / 2, Math.min(o[1], tip[i]![1]) - H * 0.05], tip[i]!]), { w: H * 0.02, color: ink, seed: i, b, from: 1, to: 0.2 }); blob(q, [o, ...tip.flatMap((p, i): P[] => (i < 3 ? [p, [(p[0] + tip[i + 1]![0]) / 2 - s * H * 0.05, (p[1] + tip[i + 1]![1]) / 2 + H * 0.02]] : [p])), [o[0], o[1] + H * 0.3]], { fill: tone(th, 0.07), seed: 3, b }); }
    if (has("tail")) { const o = U(k.torso.p[0]!); brush(q, spline([[o[0], o[1]], [o[0] - H * 0.22, o[1] + H * 0.08], [o[0] - H * 0.36, o[1] - H * 0.1 + sway(m, 0.4, 0) * H * 0.04], [o[0] - H * 0.5, o[1] - H * 0.02]]), { w: H * 0.05, color: ink, seed: 5, b, from: 1, to: 0.08 }); }
    if (has("tentacles")) for (let i = 0; i < 7; i++) { const o = U(k.torso.p[0]!), x = lerp(-0.34, 0.34, i / 6) * H, s = sway(m, 0.3, i * 1.3) * H * 0.05; brush(q, spline([[o[0] + x * 0.4, o[1] - H * 0.05], [x * 0.8 + s, o[1] * 0.5 - H * 0.03], [x + s, -H * 0.02], [x * 1.4 - s, -H * 0.05]]), { w: H * 0.05, color: ink, seed: i, b, from: 1, to: 0.1 }); }
    for (const l of k.limbs) {
      const p = spline([l.a, l.k, l.e].map(U), false, 7), e = U(l.e), kk = U(l.k), w = l.w * H; brush(q, p, { w: w * 1.15, color: ink, seed: S + l.w * 99, b, from: 1.1, to: 0.55 });
      const dx = e[0] - kk[0], dy = e[1] - kk[1], dl = Math.hypot(dx, dy) || 1, fx = dx / dl, fy = dy / dl, n = c.hands === "claws" ? 4 : c.hands === "fingers" ? 5 : 0;
      if (l.hand && n) for (let i = 0; i < n; i++) { const a = (i / (n - 1) - 0.5) * 1.5 + sway(m, 0.5, i) * 0.06, cx = Math.cos(a), sx = Math.sin(a), vx = fx * cx - fy * sx, vy = fx * sx + fy * cx, len = H * (c.hands === "fingers" ? 0.11 : 0.075); brush(q, spline([e, [e[0] + vx * len * 0.6 + vy * len * 0.12, e[1] + vy * len * 0.6 - vx * len * 0.12], [e[0] + vx * len, e[1] + vy * len]]), { w: w * 0.5, color: ink, seed: i, b, from: 1, to: 0.05 }); }
      else if (!l.hand && ["quadruped", "gaunt", "hulking", "bird"].includes(c.body)) for (const i of [-0.4, 0.3, 1]) brush(q, [[e[0], e[1] - w * 0.2], [e[0] + i * H * 0.055, e[1] + 2]], { w: w * 0.6, color: ink, seed: i * 9, b, from: 1, to: 0.1 });
    }
    if (c.body === "wraith" || c.skin === "ragged") { const o = k.torso.p[0]!, w = k.torso.w[0]! * H, y0 = o[1] * H - H * 0.12; for (let i = 0; i < 11; i++) { const x = o[0] * H + lerp(-0.5, 0.5, i / 10) * w; brush(q, spline([[x * 0.92, y0], [x + noise(m.t * 0.8 + i, S) * H * 0.03, y0 + H * 0.12], [x * 1.12 + noise(m.t * 0.7 + i, S + 1) * H * 0.05, Math.min(-2, y0 + H * r.range(0.16, 0.27))]]), { w: w * 0.17, color: ink, seed: i, b, from: 1, to: 0.05 }); } }
    blob(q, torso, { fill: ink, seed: S, b, rough: 1.4 });
    const spiky = { fur: [0.05, 0.03], feathers: [0.07, 0.06], bark: [0.025, 0.02], ragged: [0.045, 0.05] }[c.skin as string];
    if (spiky) for (let i = 0; i < torso.length; i++) { const [x, y] = torso[i]!, a = torso[(i + 1) % torso.length]!, dx = a[0] - x, dy = a[1] - y, l = Math.hypot(dx, dy) || 1, len = H * spiky[0]! * r.range(0.5, 1.3); brush(q, [[x, y], [x + (dy / l) * len * 0.8 + (dx / l) * 2, y - (dx / l) * len * 0.8 + len * 0.55]], { w: H * spiky[1]!, color: ink, seed: i, b, from: 1, to: 0.04 }); }
    if (c.head !== "none") { const nk = U(k.torso.p[k.torso.p.length - 1]!); brush(q, [nk, head], { w: Math.max(R * 0.75, H * 0.04), color: ink, seed: 2, b, from: 1.2, to: 0.9 }); }
    headed(q, "shape");
  }, (q) => {
    saved(q, () => { trace(q, torso, true); q.clip(); const dim = tone(th, 0.2);
      if (has("ribs") || c.skin === "bone") { const sp = spline(k.torso.p.map(U), false, 6); for (let i = 0; i < 8; i++) { const o = sp[Math.floor(lerp(0.3, 0.92, i / 7) * (sp.length - 1))]!, w = Math.max(...k.torso.w) * H * 0.4; for (const s of [-1, 1]) brush(q, spline([[o[0], o[1]], [o[0] + s * w * 0.6, o[1] - w * 0.12], [o[0] + s * w * 0.85, o[1] + w * 0.22]]), { w: H * 0.013, color: tone(th, 0.68), seed: i, b, from: 1, to: 0.2 }); } }
      if (c.skin === "scales" || c.skin === "wet" || c.skin === "bark") for (let i = 0; i < 46; i++) { const o = torso[r.int(0, torso.length - 1)]!, q0 = k.torso.p[r.int(0, k.torso.p.length - 1)]!, x = lerp(o[0], q0[0] * H, r()), y = lerp(o[1], q0[1] * H, r()), s = H * 0.02; if (c.skin === "scales") { q.strokeStyle = dim; q.lineWidth = 2.4; q.beginPath(); q.arc(x, y, s, 0.2, Math.PI - 0.2); q.stroke(); } else brush(q, c.skin === "wet" ? [[x, y], [x + 2, y + s * 2.4]] : [[x, y - s * 2], [x + s * 0.4, y + s * 2]], { w: 5, color: c.skin === "wet" ? tone(th, 0.5) : dim, seed: i, b }); }
      if (has("heart")) { const o = U(k.torso.p[Math.max(0, k.torso.p.length - 2)]!), beat = 1 + Math.max(0, sway(m, 1.1, 0)) ** 6 * 0.25, h = H * 0.035 * beat; const gr = q.createRadialGradient(o[0], o[1], 0, o[0], o[1], h * 4); gr.addColorStop(0, th.accent!); gr.addColorStop(1, "rgba(0,0,0,0)"); q.fillStyle = gr; q.fillRect(o[0] - h * 4, o[1] - h * 4, h * 8, h * 8); blob(q, spline([[o[0], o[1] + h], [o[0] - h, o[1] - h * 0.2], [o[0] - h * 0.5, o[1] - h], [o[0], o[1] - h * 0.4], [o[0] + h * 0.5, o[1] - h], [o[0] + h, o[1] - h * 0.2]], true), { fill: th.accent!, seed: 1, b }); }
    });
    if (has("second-face")) saved(q, () => { const o = U(k.torso.p[Math.floor(k.torso.p.length / 2)]!); q.translate(...o); q.rotate(0.3); q.globalAlpha *= 0.85; drawHead(q, { ...c, head: "mask", crown: "none", eyes: 2, eyeSize: 0.9, eyeStyle: "hollow", mouth: "maw", extras: [] }, Math.max(...k.torso.w) * H * 0.26, m); });
    if (has("chains")) for (const s of [-1, 1]) { const o = U(k.torso.p[k.torso.p.length - 1]!); for (let i = 0; i < 12; i++) { q.strokeStyle = tone(th, 0.55); q.lineWidth = H * 0.006; const y = o[1] + H * (0.05 + i * 0.035), x = o[0] + s * H * (0.07 + Math.sin(i * 0.3) * 0.05) + sway(m, 0.4, 0) * i * 1.4; q.beginPath(); q.ellipse(x, y, H * (i % 2 ? 0.006 : 0.012), H * 0.02, 0, 0, TAU); q.stroke(); } }
    if (has("lure")) { const s = sway(m, 0.3, 0) * R * 0.3, e: P = [head[0] + R * 2.1 + s, head[1] - R * 0.5]; brush(q, spline([[head[0], head[1] - R * 0.8], [head[0] + R * 1.1, head[1] - R * 2.4], e]), { w: R * 0.13, color: ink, seed: 4, b, from: 1, to: 0.4 }); const gr = q.createRadialGradient(...e, 0, ...e, R * 1.6); gr.addColorStop(0, mix2(th)); gr.addColorStop(1, "rgba(0,0,0,0)"); q.fillStyle = gr; q.fillRect(e[0] - R * 1.6, e[1] - R * 1.6, R * 3.2, R * 3.2); blob(q, ellipse(...e, R * 0.26, R * 0.3, 16), { fill: tone(th, 1), seed: 1, b }); }
    headed(q, "face");
    if (has("veil")) saved(q, () => { q.globalAlpha *= 0.55; q.translate(...head); blob(q, spline([[-R * 1.1, -R * 0.6], [0, -R * 1.35], [R * 1.1, -R * 0.6], [R * 1.5, R * 2.2], [R * 0.4, R * 2.7], [-R * 0.5, R * 2.4], [-R * 1.5, R * 2.8]], true), { fill: tone(th, 0.32), seed: 6, b, rough: 1.5 }); });
  });
};
