import { z } from "zod";
import { W, H, X, Y } from "./canvas.ts";
import type { At } from "./cues.ts";
import { clamp, ease, lerp, noise, ramp, type EaseName } from "./math.ts";
import { POSES, type PoseName } from "./rig.ts";
import { at, easeOf, list, named, num, one, optNum, optOne, reqNum, text, optText } from "./schema.ts";

export const FEELS = ["blank", "happy", "sad", "angry", "scared", "smug", "shocked", "tired", "suspicious", "dead"] as const;
export type Feel = (typeof FEELS)[number];
const HOW = ["fade", "pop", "rise", "drop", "left", "right", "cut"] as const;
const act = <S extends z.ZodRawShape>(name: string, shape: S) => z.strictObject({ at, do: z.literal(name), ...shape } as { at: typeof at; do: z.ZodLiteral<string> } & S);

/** What any actor, prop or sketch on a stage can be told to do. */
export const ActionSchema = named("Action", z.discriminatedUnion("do", [
  act("move", { x: optNum(-40, 140), y: optNum(-20, 130), dur: num(0.05, 30, 1.2), gait: one(["auto", "walk", "run", "sneak", "crawl", "glide"], "auto"), ease: easeOf("smooth") }),
  act("pose", { pose: one(POSES), dur: num(0, 5, 0.3) }),
  act("face", { dir: one(["left", "right", "viewer", "away"]) }),
  act("appear", { how: one(HOW, "fade"), dur: num(0, 10, 0.5) }),
  act("vanish", { how: one(HOW, "fade"), dur: num(0, 10, 0.5) }),
  act("scale", { to: reqNum(0.05, 6), dur: num(0, 30, 0.8), ease: easeOf("smooth") }),
  act("rotate", { to: reqNum(-1080, 1080), dur: num(0, 30, 0.6), ease: easeOf("smooth") }),
  act("shake", { amount: num(0, 5, 1), dur: num(0.05, 30, 0.6) }),
  act("jump", { height: num(0, 60, 8), dur: num(0.1, 5, 0.5) }),
  act("topple", { dir: one(["left", "right"], "right"), dur: num(0.1, 5, 0.6) }),
  act("say", { text: text(90), dur: num(0.3, 30, 2.5) }),
  act("feel", { feel: one(FEELS) }),
  act("set", { to: reqNum(0, 1), dur: num(0, 20, 0.5) }),
]));
export type Action = z.output<typeof ActionSchema>;

export const itemBase = (y: number) => ({
  id: optText(24),
  x: num(-40, 140, 50), y: num(-20, 130, y), scale: num(0.05, 6, 1), rotate: num(-360, 360, 0),
  facing: one(["left", "right", "viewer", "away"], "right"),
  layer: one(["back", "mid", "front"], "mid"),
  actions: list(ActionSchema, 16),
});
export type Dir = "left" | "right" | "viewer" | "away";
export interface ItemState {
  x: number; y: number; scale: number; rot: number; alpha: number; clip: number;
  flip: 1 | -1; dir: Dir; from: PoseName; pose: PoseName; mix: number; feel: Feel; set: number; say: { text: string; p: number; left: number } | null; moving: boolean;
}
interface Item { x: number; y: number; scale: number; rotate: number; facing: Dir; actions: Action[]; pose?: PoseName; feel?: Feel; set?: number }
const GAITS = ["walk", "run", "sneak", "crawl"];

/** State of an item at time t: a pure function of the action list. */
export const actAt = (it: Item, t: number, cue: (a: At) => number, seed: number): ItemState => {
  const rest = it.pose ?? "stand";
  const st: ItemState = { x: it.x, y: it.y, scale: it.scale, rot: it.rotate, alpha: 1, clip: 0, flip: it.facing === "left" ? -1 : 1, dir: it.facing, from: rest, pose: rest, mix: 1, feel: it.feel ?? "blank", set: it.set ?? 0, say: null, moving: false };
  const acts = it.actions.map((a) => ({ a: a as any, s: cue(a.at) })).sort((p, q) => p.s - q.s);
  if (acts.find(({ a }) => a.do === "appear" || a.do === "vanish")?.a.do === "appear") st.alpha = 0;
  let still = rest;
  const enter = (how: string, p: number) => { // p: 0 hidden .. 1 fully there
    const e = ease("smooth", p);
    if (how === "cut") st.alpha = p > 0 ? 1 : 0;
    else if (how === "fade") st.alpha = e;
    else if (how === "pop") { st.alpha = p > 0 ? 1 : 0; st.scale *= Math.max(0.01, ease("back", p)); }
    else if (how === "rise") { st.alpha = p > 0 ? 1 : 0; st.clip = 1 - e; }
    else { st.alpha = p > 0 ? 1 : 0; const o = 1 - ease(how === "drop" ? "bounce" : "out", p); if (how === "drop") st.y -= o * 90; else st.x += (how === "left" ? -1 : 1) * o * 95; }
  };
  for (const { a, s } of acts) {
    if (t < s) continue;
    const p = ramp(t, s, a.dur ?? 0);
    switch (a.do) {
      case "move": {
        const e = ease(a.ease as EaseName, p), dx = (a.x ?? st.x) - st.x, dy = (a.y ?? st.y) - st.y;
        if (Math.abs(dx) > 1 && st.dir !== "viewer" && st.dir !== "away") { st.flip = dx < 0 ? -1 : 1; st.dir = dx < 0 ? "left" : "right"; }
        const speed = Math.hypot(dx, dy) / a.dur;
        const gait = a.gait === "auto" ? (speed > 42 ? "run" : "walk") : a.gait;
        if (GAITS.includes(gait)) { if (p < 1) { st.from = still; st.pose = gait as PoseName; st.mix = clamp((t - s) / 0.15); } else { st.from = gait as PoseName; st.pose = still; st.mix = ramp(t, s + a.dur, 0.18); } }
        st.moving = p < 1; st.x += dx * e; st.y += dy * e;
        break;
      }
      case "pose": st.from = st.mix >= 1 ? st.pose : st.from; if (st.from === a.pose) st.from = still; st.pose = a.pose; st.mix = ease("out", p); still = a.pose; break;
      case "face": st.dir = a.dir; if (a.dir === "left") st.flip = -1; if (a.dir === "right") st.flip = 1; break;
      case "appear": enter(a.how, a.dur ? p : 1); break;
      case "vanish": enter(a.how, a.dur ? 1 - p : 0); break;
      case "scale": st.scale = lerp(st.scale, a.to, ease(a.ease, p)); break;
      case "rotate": st.rot = lerp(st.rot, a.to, ease(a.ease, p)); break;
      case "shake": if (p < 1) { const k = a.amount * (1 - p * 0.6); st.x += noise(t * 26, seed) * k * 1.1; st.y += noise(t * 26, seed + 9) * k * 0.6; } break;
      case "jump": st.y -= Math.sin(Math.PI * p) * a.height; break;
      case "topple": st.rot += (a.dir === "left" ? -1 : 1) * 90 * ease("bounce", p); break;
      case "say": if (t < s + a.dur) st.say = { text: a.text, p: ramp(t, s, 0.22), left: s + a.dur - t }; break;
      case "feel": st.feel = a.feel; break;
      case "set": st.set = lerp(st.set, a.to, ease("smooth", p)); break;
    }
  }
  return st;
};
/** When actions deserve a sound: [seconds, action]. */
export const actionTimes = (items: { actions: Action[] }[], cue: (a: At) => number) => items.flatMap((i) => i.actions.map((a) => ({ t: cue(a.at), a: a as any })));

export const CameraSchema = named("CameraMove", z.strictObject({
  at, x: optNum(0, 100), y: optNum(0, 100), zoom: optNum(1, 3.5), tilt: optNum(-20, 20), shake: optNum(0, 5), dur: num(0, 30, 1.5), ease: easeOf("smooth"), follow: optText(24),
}));
export type CameraMove = z.output<typeof CameraSchema>;
export interface Cam { x: number; y: number; zoom: number; tilt: number; shake: number }
export const cameraParams = { camera: list(CameraSchema, 10), drift: optOne(["in", "out", "left", "right", "none"]) };
export const camAt = (moves: CameraMove[], drift: string | undefined, t: number, dur: number, cue: (a: At) => number, seed: number, where: (id: string) => { x: number; y: number } | null): Cam => {
  const c: Cam = { x: 50, y: 45, zoom: 1.02, tilt: 0, shake: 0 };
  const d = drift ?? (moves.length ? "none" : (["in", "out", "left", "right"] as const)[seed % 4]!), k = t / Math.max(1, dur);
  for (const m of [...moves].map((m) => ({ m, s: cue(m.at) })).sort((a, b) => a.s - b.s)) {
    if (t < m.s) break;
    const e = ease(m.m.ease, ramp(t, m.s, m.m.dur)), f = m.m.follow ? where(m.m.follow) : null;
    c.x = lerp(c.x, f ? f.x : (m.m.x ?? c.x), e); c.y = lerp(c.y, f ? f.y - 14 : (m.m.y ?? c.y), e);
    c.zoom = lerp(c.zoom, m.m.zoom ?? c.zoom, e); c.tilt = lerp(c.tilt, m.m.tilt ?? c.tilt, e); c.shake = m.m.shake ?? 0;
  }
  if (d === "in") c.zoom += 0.1 * k; else if (d === "out") c.zoom += 0.1 * (1 - k); else if (d === "left") { c.x += 2.5 - 5 * k; c.zoom += 0.06; } else if (d === "right") { c.x -= 2.5 - 5 * k; c.zoom += 0.06; }
  return c;
};
export const MARGIN = 0.14; // backgrounds are painted this much wider than the frame on each side
/** Apply the camera for a layer. depth 1 = the actors' plane, 0 = infinitely far, >1 = foreground. */
export const lens = (g: any, c: Cam, depth: number, t: number, seed: number) => {
  const z = Math.max(1, 1 + (c.zoom - 1) * (0.35 + 0.65 * depth));
  const lim = (v: number, half: number) => clamp(v, -half, half);
  const room = (span: number) => (span * MARGIN * z + (span * (z - 1)) / 2) * 0.96;
  const ox = lim((X(c.x) - W / 2) * z * depth, room(W)), oy = lim((Y(c.y) - Y(45)) * z * depth, room(H) * 0.8);
  g.translate(W / 2 - ox + noise(t * 14, seed) * c.shake * 9 * depth, H / 2 - oy + noise(t * 14, seed + 5) * c.shake * 9 * depth);
  g.rotate((c.tilt * Math.PI) / 180); g.scale(z, z); g.translate(-W / 2, -H / 2);
};
