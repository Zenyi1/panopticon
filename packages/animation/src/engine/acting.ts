import { z } from "zod";
import { W, H, X, Y } from "./canvas.ts";
import type { At } from "./cues.ts";
import { clamp, ease, lerp, noise, ramp, type EaseName } from "./math.ts";
import { SEATS } from "./props.ts";
import { POSES, type PoseName, STRIDES } from "./rig.ts";
import { at, easeOf, FRAMES, list, named, num, one, optNum, optOne, reqNum, text, optText } from "./schema.ts";

export const FEELS = ["blank", "happy", "sad", "angry", "scared", "smug", "shocked", "tired", "suspicious", "dead"] as const;
export type Feel = (typeof FEELS)[number];
const HOW = ["fade", "pop", "rise", "drop", "left", "right", "cut"] as const;
const act = <S extends z.ZodRawShape>(name: string, shape: S) => z.strictObject({ at, do: z.literal(name), ...shape } as { at: typeof at; do: z.ZodLiteral<string> } & S);

/** What any actor, prop or sketch on a stage can be told to do. */
export const ActionSchema = named("Action", z.discriminatedUnion("do", [
  act("move", { x: optNum(-40, 140), y: optNum(-20, 130), dur: num(0.05, 30, 0.9), gait: one(["auto", "walk", "run", "sneak", "crawl", "glide"], "auto"), ease: easeOf("smooth") }),
  act("pose", { pose: one(POSES), dur: num(0, 5, 0.3) }),
  act("face", { dir: one(["left", "right", "viewer", "away"]) }),
  act("appear", { how: one(HOW, "fade"), dur: num(0, 10, 0.35) }),
  act("vanish", { how: one(HOW, "fade"), dur: num(0, 10, 0.35) }),
  act("scale", { to: reqNum(0.05, 6), dur: num(0, 30, 0.5), ease: easeOf("smooth") }),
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
  rides: optText(24), actions: list(ActionSchema, 16),
});
export type Dir = "left" | "right" | "viewer" | "away";
export interface ItemState {
  x: number; y: number; scale: number; /** scale without popping in or out, for the camera */ size: number; rot: number; alpha: number; clip: number;
  flip: 1 | -1; dir: Dir; from: PoseName; pose: PoseName; mix: number; feel: Feel; set: number; say: { text: string; p: number; left: number } | null; moving: boolean;
}
interface Item { /** never walks: something carries it */ carried?: boolean; x: number; y: number; scale: number; rotate: number; facing: Dir; actions: Action[]; pose?: PoseName; feel?: Feel; set?: number }
const GAITS = ["walk", "run", "sneak", "crawl"], LIMP = ["fall", "hang", "float", "lie"];
/** A move through the air, rather than over the ground or up a stair: nobody walks it. */
const aloft = (x0: number, y0: number, x1: number, y1: number) => (y0 < 50 && y1 < 50) || (y1 < y0 - 4 && (y0 - y1) * H > Math.abs(x1 - x0) * W * 1.2);
/** Who is carried by what: an item that `rides` another, or a person given the same flight as the plane, boat or sack they are in. -1 for everybody on their own feet. */
export const carriers = (items: any[]): number[] => items.map((it, i) => {
  if (it.rides) { const j = items.findIndex((q, k) => k !== i && q.id === it.rides); return j >= 0 && items[j].rides ? -1 : j; }
  if (!it.kind) return -1; const mine = it.actions.filter((a: any) => a.do === "move" && a.gait === "auto"); if (!mine.length) return -1;
  return items.findIndex((q) => !q.kind && Math.abs(q.x - it.x) <= 16 && Math.abs(q.y - it.y) <= 16 && mine.every((a: any) => q.actions.some((b: any) => b.do === "move" && b.at === a.at && Math.abs((b.x ?? q.x) - (a.x ?? it.x)) <= 14 && Math.abs((b.y ?? q.y) - (a.y ?? it.y)) <= 14 && aloft(q.x, q.y, b.x ?? q.x, b.y ?? q.y))));
});
/** Whether riders sit in this, behind its side, or only move along with it. */
export const seated = (it: any) => SEATS[it?.prop] !== undefined;
/** Puts riders where their carrier takes them. */
export const ride = (items: any[], st: ItemState[], lead: number[], height: (it: any, s: ItemState) => number) => lead.forEach((j, i) => {
  if (j < 0) return; const s = st[i]!, L = st[j]!, a = items[i], b = items[j], own = a.actions.some((x: any) => x.do === "scale"), k = L.scale / b.scale, free = a.rides ? [s.x - a.x, s.y - a.y] : [0, 0];
  s.x = L.x + (a.x - b.x) * k + free[0]!; s.y = L.y + (a.y - b.y) * k + free[1]!; if (!own) { s.scale *= k; s.size *= k; } s.alpha *= L.alpha; s.moving = false;
  const seat = SEATS[b.prop]; if (seat !== undefined && a.kind) { const h = height(b, L); s.x = L.x + clamp(s.x - L.x, (-h * 12) / W, (h * 12) / W); s.y = L.y - (seat * h * 100) / H; if (s.dir !== "viewer" && s.dir !== "away") { s.flip = L.flip; s.dir = L.dir; } }
});

/** State of an item at time t: a pure function of the action list. */
export const actAt = (it: Item, t: number, cue: (a: At) => number, seed: number): ItemState => {
  const rest = it.pose ?? "stand";
  const st: ItemState = { x: it.x, y: it.y, scale: it.scale, size: it.scale, rot: it.rotate, alpha: 1, clip: 0, flip: it.facing === "left" ? -1 : 1, dir: it.facing, from: rest, pose: rest, mix: 1, feel: it.feel ?? "blank", set: it.set ?? 0, say: null, moving: false };
  const acts = it.actions.map((a) => ({ a: a as any, s: cue(a.at) })).sort((p, q) => p.s - q.s);
  if (acts.find(({ a }) => a.do === "appear" || a.do === "vanish")?.a.do === "appear") st.alpha = 0;
  let still = rest, pop = 1;
  const enter = (how: string, p: number) => { // p: 0 hidden .. 1 fully there
    const e = ease("smooth", p);
    if (how === "cut") st.alpha = p > 0 ? 1 : 0;
    else if (how === "fade") st.alpha = e;
    else if (how === "pop") { st.alpha = p > 0 ? 1 : 0; const k = Math.max(0.01, ease("back", p)); st.scale *= k; pop *= k; }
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
        const gait = a.gait === "auto" ? (it.carried || LIMP.includes(still) || aloft(st.x, st.y, st.x + dx, st.y + dy) ? "glide" : speed > 42 ? "run" : "walk") : a.gait;
        if (GAITS.includes(gait)) { if (p < 1) { st.from = still; st.pose = gait as PoseName; st.mix = clamp((t - s) / 0.15); } else { st.from = gait as PoseName; st.pose = still; st.mix = ramp(t, s + a.dur, 0.18); } }
        st.moving = p < 1; st.x += dx * e; st.y += dy * e;
        break;
      }
      case "pose": st.from = st.mix >= 1 ? st.pose : st.from; if (st.from === a.pose) st.from = still; st.pose = a.pose; st.mix = ease("out", p); still = a.pose; break;
      case "face": st.dir = a.dir; if (a.dir === "left") st.flip = -1; if (a.dir === "right") st.flip = 1; break;
      case "appear": enter(a.how, a.dur ? p : 1); break;
      case "vanish": if (a.how === "pop" && a.dur) { st.alpha *= p < 1 ? 1 : 0; const k = Math.max(0.01, 1 - p * p); st.scale *= k; pop *= k; } else enter(a.how, a.dur ? 1 - p : 0); break;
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
  st.size = st.scale / pop; return st;
};
/** When the feet of someone walking touch the ground. `phase` is what the style adds to the clock of this figure, `fps` how often it is redrawn. */
export const footfalls = (it: Item & { actions: Action[] }, cue: (a: At) => number, dur: number, phase: number, fps: number): { t: number; gait: string }[] => {
  const out: { t: number; gait: string }[] = [];
  for (const { t, a } of actionTimes([it], cue)) { if (a.do !== "move" || a.gait === "glide" || t > dur) continue; const gait = actAt(it, t + Math.min(0.2, a.dur * 0.5), cue, 1).pose as string, hz = STRIDES[gait]; if (!hz) continue;
    for (let n = Math.ceil((Math.max(t, 0) + 0.06 + phase) * hz * 2 - 0.5); ; n++) { const at = (n + 0.5) / (2 * hz) - phase; if (at > Math.min(dur, t + a.dur)) break; out.push({ t: Math.ceil(at * fps - 1e-6) / fps, gait }); } }
  return out;
};
/** When actions deserve a sound: [seconds, action]. */
export const actionTimes = (items: { actions: Action[] }[], cue: (a: At) => number) => items.flatMap((i) => i.actions.map((a) => ({ t: cue(a.at), a: a as any })));

export const CameraSchema = named("CameraMove", z.strictObject({
  at, x: optNum(0, 100), y: optNum(0, 100), zoom: optNum(1, 3.5), tilt: optNum(-20, 20), shake: optNum(0, 5), dur: num(0, 30, 0.9), ease: easeOf("smooth"), follow: optText(24),
}));
export type CameraMove = z.output<typeof CameraSchema>;
export interface Cam { x: number; y: number; zoom: number; tilt: number; shake: number }
export const cameraParams = { camera: list(CameraSchema, 10), drift: optOne(["in", "out", "left", "right", "none"]), frame: optOne(FRAMES), on: optText(24) };
export type Frame = (typeof FRAMES)[number];
/** A camera that puts a figure on screen the way an editor would name it. `y` is its feet, `h` its height in pixels. `low` keeps its head clear of lettering at the top. */
export const frameCam = (f: Frame, s: { x: number; y: number; h: number; depth: number; /** part of the height to look at */ look?: number }, t: number, o: { low?: boolean; side?: number; /** fixes the zoom */ zoom?: number; /** where it sits, as a fraction of the height */ ty?: number } = {}): Cam => {
  const fill = o.zoom ? 0 : { wide: 0.38, medium: 0.68, close: 1.08, extreme: 1.5, low: 0.62, high: 0.5 }[f], ty = o.ty ?? { wide: 0.3, medium: 0.26, close: 0.3, extreme: 0.32, low: 0.17, high: 0.36 }[f] + (o.low ? 0.12 : 0), look = s.look ?? 0.88;
  const z = o.zoom ? o.zoom * (1 + Math.min(0.14, t * 0.045)) : Math.min(f === "extreme" ? 4.4 : 3.5, Math.max(1.04, (fill * H) / s.h)) * (1 + Math.min(0.14, t * 0.045)), zoom = 1 + (z - 1) / (0.35 + 0.65 * s.depth), tx = W * (0.47 + (o.side ?? 0) * 0.1);
  return { x: 50 + ((W / 2 + (s.x - W / 2) * z - tx) / (z * s.depth) / W) * 100, y: 45 + ((H / 2 + (s.y - s.h * look - H / 2) * z - H * ty) / (z * s.depth) / H) * 100, zoom, tilt: f === "low" ? 5 : f === "high" ? -5 : 0, shake: 0 };
};
export const camAt = (moves: CameraMove[], drift: string | undefined, t: number, dur: number, cue: (a: At) => number, seed: number, where: (id: string) => { x: number; y: number } | null, from?: Cam): Cam => {
  const c: Cam = from ? { ...from } : { x: 50, y: 45, zoom: 1.02, tilt: 0, shake: 0 };
  const d = from ? "none" : drift ?? (moves.length ? "none" : (["in", "out", "left", "right"] as const)[seed % 4]!), k = t / Math.max(1, dur), far = Math.min(0.22, 0.05 + dur * 0.045);
  for (const m of [...moves].map((m) => ({ m, s: cue(m.at) })).sort((a, b) => a.s - b.s)) {
    if (t < m.s) break;
    const e = ease(m.m.ease, ramp(t, m.s, m.m.dur)), f = m.m.follow ? where(m.m.follow) : null;
    c.x = lerp(c.x, f ? f.x : (m.m.x ?? c.x), e); c.y = lerp(c.y, f ? f.y - 14 : (m.m.y ?? c.y), e);
    c.zoom = lerp(c.zoom, m.m.zoom ?? c.zoom, e); c.tilt = lerp(c.tilt, m.m.tilt ?? c.tilt, e); c.shake = m.m.shake ?? 0;
  }
  if (d === "in") c.zoom += far * k; else if (d === "out") c.zoom += far * (1 - k); else if (d === "left") { c.x += 4 - 8 * k; c.zoom += 0.09; } else if (d === "right") { c.x -= 4 - 8 * k; c.zoom += 0.09; }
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

/** Where the lens puts a point of a layer, without hand-held shake. */
export const project = (c: Cam, depth: number, x: number, y: number): [number, number] => {
  const z = Math.max(1, 1 + (c.zoom - 1) * (0.35 + 0.65 * depth)), room = (span: number) => (span * MARGIN * z + (span * (z - 1)) / 2) * 0.96, lim = (v: number, h: number) => clamp(v, -h, h);
  const a = (c.tilt * Math.PI) / 180, px = (x - W / 2) * z, py = (y - H / 2) * z;
  return [W / 2 - lim((X(c.x) - W / 2) * z * depth, room(W)) + px * Math.cos(a) - py * Math.sin(a), H / 2 - lim((Y(c.y) - Y(45)) * z * depth, room(H) * 0.8) + px * Math.sin(a) + py * Math.cos(a)];
};
/** Something the viewer has to read (a sign, a labelled prop) in the world: its middle, width and height in pixels, and how visible it is. */
export interface Readable { x: number; y: number; w: number; h: number; depth: number; alpha: number; name: string }
export const SAFE = { x0: W * 0.045, x1: W * 0.925, y0: H * 0.035, y1: H * 0.645 };
export const onScreen = (c: Cam, r: Readable) => { const z = Math.max(1, 1 + (c.zoom - 1) * (0.35 + 0.65 * r.depth)), [x, y] = project(c, r.depth, r.x, r.y); return { x0: x - (r.w * z) / 2, x1: x + (r.w * z) / 2, y0: y - (r.h * z) / 2, y1: y + (r.h * z) / 2, z }; };
/** Eases the camera out and across so that lettering it would cut in half stays whole. Lettering wholly out of the picture is left there. */
export const keepReadable = (cam: Cam, list: Readable[]): Cam => {
  const c = { ...cam };
  for (const r of list) {
    if (r.alpha <= 0.02) continue; const b = onScreen(c, r); if (b.x1 < -r.w * b.z * 0.4 || b.x0 > W + r.w * b.z * 0.4) continue;
    let zoom = c.zoom; const wide = (SAFE.x1 - SAFE.x0) / r.w; if (b.z > wide) zoom = Math.max(1, 1 + (wide - 1) / (0.35 + 0.65 * r.depth)); c.zoom = lerp(c.zoom, zoom, clamp(r.alpha));
    for (let k = 0; k < 2; k++) { const q = onScreen(c, r), dx = q.x0 < SAFE.x0 ? SAFE.x0 - q.x0 : q.x1 > SAFE.x1 ? SAFE.x1 - q.x1 : 0, dy = q.y0 < SAFE.y0 ? SAFE.y0 - q.y0 : 0; c.x -= ((dx / (q.z * r.depth)) / W) * 100 * clamp(r.alpha); c.y -= ((dy / (q.z * r.depth)) / H) * 100 * clamp(r.alpha); }
  }
  return c;
};
/** Shared layout check for the two staged styles. */
export const checkStage = (at: (t: number) => { cam: Cam; readable: Readable[]; actors: Readable[] }, dur: number, /** the picture is aimed at one thing on purpose, so others may be out of it */ aimed = false): string[] => {
  const out: string[] = [], n = 8, seen = new Map<string, { life: number; cut: number; gone: number; low: number; hid: number; by: string; kind: string }>();
  for (let k = 1; k <= n; k++) { const { cam, readable, actors } = at((k / n) * dur * 0.999); for (const [kind, l] of [["text", readable], ["actor", actors]] as const) for (const r of l) {
    if (r.alpha < 0.3) continue; const e = seen.get(kind + r.name) ?? { life: 0, cut: 0, gone: 0, low: 0, hid: 0, by: "", kind }, b = onScreen(cam, r), vx = (Math.min(W, b.x1) - Math.max(0, b.x0)) / Math.max(1, b.x1 - b.x0), vy = (Math.min(H * 0.655, b.y1) - Math.max(0, b.y0)) / Math.max(1, b.y1 - b.y0); e.life++; if (vx <= 0.05 || (b.y1 < 0 || b.y0 > H)) e.gone++; else if (vx < 0.8) e.cut++; if (vx > 0.05 && vy < 0.35) e.low++;
    if (kind === "text") for (const a of actors) { if (a.alpha < 0.6 || a.depth < r.depth) continue; const q = onScreen(cam, a), ov = Math.max(0, Math.min(b.x1, q.x1) - Math.max(b.x0, q.x0)) * Math.max(0, Math.min(b.y1, q.y1) - Math.max(b.y0, q.y0)); if (ov > 0.45 * (b.x1 - b.x0) * (b.y1 - b.y0)) { e.hid++; e.by = a.name; break; } }
    seen.set(kind + r.name, e); } }
  for (const [key, e] of seen) { const name = key.slice(e.kind.length); if (e.life < 2 || (aimed && e.kind === "actor")) continue;
    if (e.gone === e.life) out.push(`${name} is never in the picture; bring its x into 10..85 or point the camera at it`);
    else if (e.kind === "text" && (e.cut + e.gone) / e.life > 0.4) out.push(`${name} is cut off by the edge of the frame; use a smaller scale or camera zoom, or move it nearer the middle (x 30..65)`);
    else if (e.kind === "text" && e.hid / e.life > 0.6) out.push(`${name} is hidden behind ${e.by}; move one of them at least 20 in x`);
    else if (e.kind === "text" && e.low / e.life > 0.5) out.push(`${name} is under the captions; raise it so its writing sits above y 62`);
    else if (e.kind === "actor" && e.low / e.life > 0.8) out.push(`${name} is mostly behind the captions; stand it at y 60..64 (y is where its feet are)`); }
  return out;
};
