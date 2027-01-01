import { z } from "zod";
import { canvas, saved, H, W, type Canvas } from "../../engine/canvas.ts";
import { alpha, clamp, ease, lerp, noise, ramp, rng, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import { at, list, named, one, optText } from "../../engine/schema.ts";
import type { SceneCtx, Sfx } from "../../engine/style.ts";
import { CreatureSchema, drawCreature, type Creature } from "./creature.ts";
import { isInside, type Place } from "./places.ts";
import { blob, boil, brush, tick, tone } from "./pen.ts";

export const SCARES = ["lunge", "behind", "grab", "closer", "chase", "swarm", "face", "arrive"] as const;
export type ScareKind = (typeof SCARES)[number];
export const ScareSchema = named("Scare", z.strictObject({ at, kind: one(SCARES), creature: CreatureSchema.optional(), target: optText(24) }));
export const scaresParam = list(ScareSchema, 4);
/** How long each one holds the picture, in seconds. */
export const SCARE_LENGTH: Record<ScareKind, number> = { lunge: 1.5, behind: 1.9, grab: 1.3, closer: 2.3, chase: 1.9, swarm: 1.7, face: 1.2, arrive: 1.5 };

/** What the stage is told while a scare is on: who, whom, and which step of it. */
export interface Live { kind: ScareKind; at: string; spec: any; target: number; actor: number; step: number }

export const scareSounds = (s: Live, t0: number): Sfx[] => {
  const e = (at: number, id: string, gain: number): Sfx => ({ at: t0 + at, id, gain });
  switch (s.kind) {
    case "lunge": return [e(-0.9, "riser", 0.5), e(0, "growl", 1), e(0.42, "sting", 0.9), e(0.45, "boom", 1)];
    case "behind": return [e(-0.8, "breath", 0.8), e(0, "sting", 0.9), e(0.12, "whisper", 0.9), e(1, "growl", 0.6)];
    case "grab": return [e(0, "whoosh", 1), e(0.2, "sting", 0.8), e(0.24, "thud", 1), e(0.55, "scrape", 1), e(0.62, "whoosh", 0.8)];
    case "closer": return [e(0, "click", 1), e(0, "breath", 0.7), e(0.5, "boom", 0.8), e(1.05, "click", 1), e(1.05, "heartbeat", 1), e(1.5, "sting", 1), e(1.5, "growl", 0.9)];
    case "chase": return [e(0, "footsteps", 0.9), e(0.3, "growl", 0.9), e(0.7, "footsteps", 0.9), e(1.2, "footsteps", 0.9), e(0.5, "heartbeat", 1)];
    case "swarm": return [e(-0.7, "riser", 0.5), e(0, "scrape", 0.9), e(0.15, "whisper", 1), e(0.4, "scrape", 0.9), e(0.9, "sting", 0.7)];
    case "face": return [e(0, "sting", 1), e(0, "boom", 0.9), e(0.08, "growl", 1)];
    case "arrive": return [e(-0.9, "riser", 0.5), e(0, "boom", 1), e(0.35, "footsteps", 0.8), e(0.7, "growl", 0.8)];
  }
};

const mood = (c: SceneCtx<any>, rage: number, off = 0) => ({ t: tick(c.t) * 1.4 + off, b: boil(c.t), rage, moving: true, theme: c.theme });
/** A creature at any size: drawn no larger than the screen needs and blown up, which reads as speed. */
const big = (c: SceneCtx<any>, cr: Creature, x: number, feet: number, h: number, rage: number, flip = 1, off = 0) => saved(c.g, () => {
  const real = Math.min(h, 1250); c.g.translate(x, feet); c.g.scale((flip * h) / real, h / real); drawCreature(c.g, cr, real, mood(c, rage, off), { side: flip, color: tone(c.theme, 0.95) });
});
const dark = (c: SceneCtx<any>, a: number) => { if (a <= 0.003) return; c.g.fillStyle = alpha(tone(c.theme, 0), a); c.g.fillRect(0, 0, W, H); };
interface Where { /** the target's feet and height on screen */ x: number; y: number; h: number; side: number }

/** How far in front of its feet a long creature carries its head, in heights. */
const AHEAD: Record<string, number> = { quadruped: 0.42, serpent: 0.25, centipede: 0.3, spider: 0.15 };
/** Behind the actors: what stands at someone's back. */
export const scareUnder = (c: SceneCtx<any>, s: Live, cr: Creature, w: Where, t: number) => {
  if (s.kind !== "behind" || t < 0) return;
  const ahead = AHEAD[cr.body as string] ?? 0; // its face comes over their shoulder, whatever its shape
  const { g, theme: th } = c, up = ease("back", ramp(t, 0.02, 0.16)), lean = ease("smooth", ramp(t, 0.3, 1.4)), h = w.h * ((ahead ? 1.02 : 1.3) + 0.2 * lean) / Math.max(0.75, Math.min(1.1, cr.height)), y = w.y + h * (0.1 + 0.25 * (1 - up)) - (cr.body === "spider" ? w.h * 0.62 : 0);
  const gr = g.createRadialGradient(w.x, w.y - w.h, 40, w.x, w.y - w.h, w.h * 0.8); gr.addColorStop(0, alpha(tone(th, 0.62), 0.75 * clamp(up))); gr.addColorStop(1, alpha(tone(th, 0.5), 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
  big(c, cr, w.x + w.side * (ahead ? w.h * 0.2 - (ahead + 0.15) * h : -w.h * 0.05) + noise(c.t * 9, 4) * 6, y, h, 0.35 + 0.65 * lean, w.side);
};
/** Over everything but the lettering. */
export const scareOver = (c: SceneCtx<any>, s: Live, cr: Creature, from: Where, w: Where, t: number) => {
  const { g, theme: th, seed } = c, b = boil(c.t); if (t < 0) return;
  if (s.kind === "lunge") { // from where it stands to the lens in under half a second, and it does not stop there
    const k = ramp(t, 0, 0.5) ** 2.2, ahead = AHEAD[cr.body as string] ?? 0.05, h = lerp(from.h, H * 1.9, k) * (1 + Math.max(0, t - 0.5) * 0.25), cx = lerp(from.x, W * 0.47, k), cy = lerp(from.y - from.h * 0.62, H * 0.4, k), q = k * 26; dark(c, 0.25 + 0.5 * k);
    const gr = g.createRadialGradient(cx, cy, 20, cx, cy, 300 + k * 700); gr.addColorStop(0, alpha(tone(th, 0.55), 0.7)); gr.addColorStop(1, alpha(tone(th, 0.4), 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H);
    big(c, cr, cx - from.side * ahead * h * k + noise(c.t * 28, 1) * q, cy + h * lerp(0.62, 0.78, k) + noise(c.t * 28, 2) * q, h, 0.5 + 0.5 * k, from.side); return;
  }
  if (s.kind === "grab" && t < 1.2) { // an arm out of the dark at the edge of the frame
    const inn = ease("out", ramp(t, 0, 0.2)), shut = ramp(t, 0.18, 0.1), side = w.x < W * 0.5 ? 1 : -1, edge = side > 0 ? W + 120 : -120, hx = lerp(edge, w.x + side * w.h * 0.03, inn), hy = lerp(w.y - w.h * 0.9, w.y - w.h * 0.6, inn) + noise(c.t * 20, 3) * 7, S = Math.max(430, w.h * 0.62);
    const arm = spline([[edge + side * 500, hy - S * 0.7], [lerp(edge, hx, 0.45) + side * S * 0.25, hy - S * 0.42], [hx + side * S * 0.16, hy]]); brush(g, arm.map(([x, y]): P => [x - 5, y - 12]), { w: S * 0.3, color: tone(th, 0.72), seed, b, from: 1.2, to: 0.7 }); brush(g, arm, { w: S * 0.285, color: tone(th, 0.02), seed, b, from: 1.2, to: 0.7 });
    for (let i = 0; i < 5; i++) { const a = lerp(-1.15, 1.2, i / 4), l = S * (i === 0 || i === 4 ? 0.42 : 0.6), cl = shut * 0.75, d = (r: number, q: number): P => [hx - side * Math.cos(a * (1 - cl * 0.45) + q) * l * r + side * S * 0.12, hy + Math.sin(a * (1 - cl * 0.45) + q) * l * r], f = spline([d(0, 0), d(0.55, (i < 2 ? -0.4 : 0.4) * (0.4 + cl)), d(0.98 - cl * 0.2, (i < 2 ? 0.5 : -0.5) * cl)]); brush(g, f, { w: S * 0.13, color: tone(th, 0.72), seed: i, b, from: 1.1, to: 0.12 }); brush(g, f, { w: S * 0.11, color: tone(th, 0.02), seed: i, b, from: 1.15, to: 0.06 }); }
    return;
  }
  if (s.kind === "swarm") {
    const sprites = c.memo("swarm", () => [0, 1, 2].map((i) => { const k = canvas(620, 560); saved(k.g, () => { k.g.translate(300, 480); drawCreature(k.g, cr, 360 / Math.max(0.8, cr.height), { t: i * 0.37, b: i, rage: 0.5 + i * 0.25, moving: true, theme: th }, { side: 1, color: tone(th, 0.92) }); }); return k.c; })) as Canvas[], r = rng("swarm", seed), n = 34; dark(c, 0.4 * ramp(t, 0, 0.6));
    for (let i = 0; i < n; i++) { const a = r() * 6.283, late = (i / n) * 0.9, k = ease("out", ramp(t, late, 0.75)), z = lerp(0.35, r.range(0.75, 1.7), k) * (0.8 + (i / n) * 0.7), rr = lerp(1500, r.range(0, 520) * (1 - 0.3 * ramp(t, 1, 0.8)), k), x = lerp(w.x, W * 0.48, 0.5) + Math.cos(a) * rr, y = H * 0.36 + Math.sin(a) * rr * 0.9 + noise(c.t * 7 + i, i) * 22; if (k <= 0) continue; saved(g, () => { g.translate(x, y); g.scale(Math.cos(a) > 0 ? -z : z, z); g.rotate(noise(c.t * 5 + i, 9) * 0.3); g.drawImage(sprites[(i + Math.floor(c.t * 9)) % 3]!, -300, -330); }); }
  }
};
/** The dark going out and coming back with it nearer. Returns how strong the lights are and how near it is, 0..1. */
export const blackouts = (t: number) => ({ light: 1 - Math.max(ease("smooth", ramp(t, 0, 0.16)) * (1 - ramp(t, 0.48, 0.1)), ease("smooth", ramp(t, 1.02, 0.14)) * (1 - ramp(t, 1.5, 0.08))), near: t < 0.45 ? 0 : t < 1.4 ? 0.5 : 1 });

// ------------------------------------------------------------------ small things that happen
export const STIRS = ["crows", "gust", "rat", "dust", "dim", "glimpse", "moths"] as const;
export type StirKind = (typeof STIRS)[number];
export interface Stir { at: string; kind: StirKind; side: number }
export const stirsFor = (place: Place, weather: string, haunted: boolean): StirKind[] => [...(isInside(place) ? (["rat", "dust", "dim", "moths"] as const) : place === "void" ? (["moths", "dim"] as const) : (["crows", "gust", "gust", weather === "rain" ? "dim" : "crows"] as const)), ...(haunted ? (["glimpse", "glimpse"] as const) : [])];
export const stirSounds = (k: StirKind, at: number): Sfx[] => ({ crows: [{ at, id: "whoosh", gain: 0.3 }], gust: [{ at, id: "gust", gain: 0.7 }], rat: [{ at, id: "scrape", gain: 0.25 }], dust: [{ at, id: "creak", gain: 0.5 }], dim: [{ at, id: "crack", gain: 0.25 }], glimpse: [{ at, id: "breath", gain: 0.6 }], moths: [] })[k];
/** Light lost for a moment: one soft dip. */
export const dimmed = (t: number) => (t < 0 || t > 0.9 ? 0 : Math.sin(Math.PI * clamp(t / 0.9)) * 0.45);
export const stirUnder = (c: SceneCtx<any>, k: Stir, t: number, cr: Creature | null) => {
  const { g, theme: th, seed } = c, d = k.side;
  if (k.kind === "glimpse" && cr && t > 0 && t < 1.1) { // something crosses the back of the picture
    const u = t / 1.1, h = H * 0.25 * cr.height, x = d > 0 ? lerp(-0.1, 1.1, u) * W : lerp(1.1, -0.1, u) * W; saved(g, () => { const gr = g.createRadialGradient(x, H * 0.47, 20, x, H * 0.47, 330); gr.addColorStop(0, alpha(tone(th, 0.55), 0.5)); gr.addColorStop(1, alpha(tone(th, 0.5), 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H); big(c, cr, x, H * 0.595, h, 0.4, d); });
  }
  if (k.kind === "crows" && t > 0 && t < 2) { const r = rng("crows", seed, k.at); for (let i = 0; i < 11; i++) { const s = r.range(0, 0.35), q = t - s, x = (d > 0 ? -60 : W + 60) + d * q * r.range(820, 1250), y = H * r.range(0.16, 0.42) - q * r.range(60, 260), z = r.range(38, 78), f = Math.sin(c.t * 24 + i * 2) * z * 0.55; if (q > 0) for (const e of [-1, 1]) brush(g, spline([[x, y], [x + e * z * 0.6, y - f * 0.8 - z * 0.1], [x + e * z * 1.15, y - f]]), { w: z * 0.34, color: tone(th, 0.02), seed: i, b: boil(c.t), from: 1.2, to: 0.1 }); } }
};
export const stirOver = (c: SceneCtx<any>, k: Stir, t: number) => {
  const { g, theme: th, seed } = c, d = k.side, r = rng("stir", seed, k.at); if (t <= 0 || t > 2.2) return;
  if (k.kind === "gust") for (let i = 0; i < 46; i++) { const s = r.range(0, 0.7), q = t - s, x = (d > 0 ? -80 : W + 80) + d * q * r.range(1100, 1900), y = r.range(0.05, 0.9) * H + Math.sin(q * 6 + i) * 60, z = r.range(7, 21); if (q > 0) saved(g, () => { g.translate(x, y); g.rotate(q * 9 + i); g.fillStyle = tone(th, i % 3 ? 0.05 : 0.5); g.beginPath(); g.ellipse(0, 0, z, z * 0.42, 0, 0, 6.283); g.fill(); }); }
  if (k.kind === "dust") { const x0 = W * r.range(0.25, 0.7); for (let i = 0; i < 60; i++) { const s = r.range(0, 0.8), q = t - s, x = x0 + r.range(-1, 1) * (30 + q * 70), y = q * q * 900 + q * 260; if (q > 0 && y < H) { g.fillStyle = alpha(tone(th, 0.8), 0.6 * (1 - q / 2.2)); g.beginPath(); g.arc(x, y, r.range(2, 7), 0, 6.283); g.fill(); } } }
  if (k.kind === "rat" && t < 1.3) { const u = t / 1.3, x = d > 0 ? lerp(-0.1, 1.1, u) * W : lerp(1.1, -0.1, u) * W, y = H * 0.63 + Math.abs(Math.sin(t * 26)) * -6; for (const [o, v] of [[-4, 0.55], [0, 0.02]] as const) { blob(g, ellipse(x, y - 20 + o, 54, 25, 18), { fill: tone(th, v), seed: 1, b: boil(c.t) }); blob(g, ellipse(x + d * 56, y - 20 + o, 24, 15, 14), { fill: tone(th, v), seed: 2, b: boil(c.t) }); } brush(g, spline([[x - d * 50, y - 16], [x - d * 110, y - 30 + Math.sin(t * 20) * 12], [x - d * 165, y - 10]]), { w: 9, color: tone(th, 0.02), seed: 3, from: 1, to: 0.2 }); }
  if (k.kind === "moths") for (let i = 0; i < 7; i++) { const s = r.range(0, 0.4), q = t - s, a = r() * 6.283, x = W * 0.48 + Math.cos(a) * q * 420 + noise(c.t * 4 + i, i) * 130, y = H * 0.36 + Math.sin(a) * q * 520 + noise(c.t * 4 + i, i + 20) * 130, z = r.range(18, 34), f = 0.3 + Math.abs(Math.sin(c.t * 22 + i)); if (q > 0) saved(g, () => { g.globalAlpha = clamp((2.2 - t) * 2); g.translate(x, y); g.rotate(noise(c.t * 3, i) * 2); for (const e of [-1, 1]) blob(g, spline([[0, 0], [e * z * f, -z * 0.8], [e * z * 1.1 * f, z * 0.2], [0, z * 0.4]], true), { fill: tone(th, 0.86), seed: i, rough: 0.6 }); }); }
};
