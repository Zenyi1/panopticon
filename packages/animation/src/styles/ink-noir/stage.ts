import { z } from "zod";
import { framing } from "../../engine/direct.ts";
import { actAt, actionTimes, cameraParams, checkStage, FEELS, itemBase, keepReadable, lens, project, type Frame, type ItemState, type Readable } from "../../engine/acting.ts";
import { canvas, fit, saved, X, Y, H, W, type G } from "../../engine/canvas.ts";
import { clamp, ease, hash, lerp, noise, ramp, TAU, type P } from "../../engine/math.ts";
import { ellipse, parseSvgPath, spline } from "../../engine/paths.ts";
import { POSES } from "../../engine/rig.ts";
import { PROPS, propOf } from "../../engine/props.ts";
import { at, flag, list, named, num, one, optAt, optText, svgPath, text } from "../../engine/schema.ts";
import type { SceneCtx, Sfx, SoundCtx, Theme } from "../../engine/style.ts";
import { CreatureSchema, drawCreature, resolve } from "./creature.ts";
import { blob, boil, brush, tick, tone } from "./pen.ts";
import { drawPerson, personLook } from "./person.ts";
import { blackouts, dimmed, scareOver, scareSounds, scaresParam, scareUnder, stirOver, stirSounds, stirUnder, type Live, type Stir } from "./scares.ts";
import { drawForeground } from "./foreground.ts";
import { drawLight, drawPlace, drawWeather, LIGHTS, PLACES, TIMES, WEATHER } from "./places.ts";
import { drawProp, drawSketch } from "./props.ts";

const COLORS = ["none", "ink", "shadow", "mid", "pale", "paper", "accent", "lamp"] as const;
export const inkColor = (th: Theme, c: (typeof COLORS)[number]) => ({ none: null, ink: tone(th, 0.02), shadow: tone(th, 0.16), mid: tone(th, 0.4), pale: tone(th, 0.7), paper: tone(th, 0.96), accent: th.accent!, lamp: th.lamp! })[c];
export const PersonSchema = named("Person", z.strictObject({ kind: z.literal("person"), ...itemBase(62), pose: one(POSES, "stand"), feel: one(FEELS, "blank"), ...personLook }));
const Actor = named("Actor", z.discriminatedUnion("kind", [
  PersonSchema,
  z.strictObject({ kind: z.literal("creature"), ...itemBase(62), creature: CreatureSchema, rage: num(0, 1, 0.1) }),
  z.strictObject({ kind: z.literal("eyes"), ...itemBase(40), pairs: num(1, 14, 1), spread: num(0, 60, 24) }),
]));
const Prop = named("Prop", z.strictObject({ prop: one(PROPS), label: optText(40), ...itemBase(62) }));
export const SketchSchema = named("Sketch", z.strictObject({ strokes: list(z.strictObject({ d: svgPath, fill: one(COLORS, "none"), line: one(COLORS, "ink"), width: num(0, 14, 3) }), 14, 1), size: num(3, 160, 40), drawOn: flag(false), ...itemBase(62) }));
export const WordsSchema = named("Words", z.strictObject({ text: text(70), at: at.default(0), until: optAt, x: num(5, 95, 47), y: num(6, 62, 16), size: num(2, 14, 6), style: one(["scrawl", "title", "whisper"], "scrawl") }));
export const LightSchema = named("Light", z.strictObject({ kind: one(LIGHTS, "moon"), x: num(-10, 110, 50), y: num(-10, 100, 38), on: optText(24), radius: num(0.2, 3, 1), strength: num(0, 1.1, 1) }));

export const stageSchema = {
  place: one(PLACES, "void"), time: one(TIMES, "night"), weather: one(WEATHER, "none"), amount: num(0.1, 2, 0.6),
  light: LightSchema.default({ kind: "moon", x: 50, y: 38, on: undefined, radius: 1, strength: 1 }), lightning: list(at, 5),
  actors: list(Actor, 10), props: list(Prop, 14), sketches: list(SketchSchema, 8), words: list(WordsSchema, 6), ...cameraParams, scares: scaresParam,
};
const Stage = z.object(stageSchema);
/** What the director adds to a described stage; none of it can be written in a script. */
interface Directions { /** frame this item */ onItem?: number; /** look at a part of the set */ spot?: number; settle?: number; shaken?: boolean; turned?: boolean; scare?: Live; stirs?: Stir[] }
type StageParams = z.output<typeof Stage> & Directions;
type Any = StageParams["actors"][number] | StageParams["props"][number] | StageParams["sketches"][number];

/** Height of a standing person at scale 1. */
export const PERSON = H * 0.34;
export const placed = (g: G, st: ItemState, height: number, draw: () => void) => {
  if (st.alpha <= 0.003) return;
  saved(g, () => {
    g.globalAlpha *= st.alpha; g.translate(X(st.x), Y(st.y));
    if (st.clip > 0) { g.beginPath(); g.rect(-W, -H * 1.5, W * 2, H * 1.5 + 8); g.clip(); g.translate(0, st.clip * height * 1.12); }
    if (st.rot) { g.translate(0, -height * 0.1); g.rotate((st.rot * Math.PI) / 180); g.translate(0, height * 0.1); }
    g.scale(st.flip, 1); draw();
  });
};
const wordFont = (w: z.output<typeof WordsSchema>) => (w.style === "whisper" ? "GrenzeM" : w.style === "title" ? "GotischX" : "Gotisch");
const fitWord = (g: any, w: z.output<typeof WordsSchema>) => { const half = Math.min(X(w.x) - 40, W - 100 - X(w.x)); return fit(g, wordFont(w), w.text, Math.max(260, half * 2), H * 0.3, Y(w.size)); };
/** Where each piece of lettering is, and when. */
const wordBoxes = (c: { params: any; dur: number; cue(a: any): number }, list: z.output<typeof WordsSchema>[]) => {
  const g = canvas(4, 4).g; return list.map((w) => { const f = fitWord(g, w); g.font = `${f.size}px ${wordFont(w)}`; const hw = Math.max(...f.lines.map((l) => g.measureText(l).width)) / 2, hh = (f.lines.length * f.lh) / 2; return { w, from: c.cue(w.at), to: w.until === undefined ? c.dur + 9 : c.cue(w.until), x0: X(w.x) - hw, x1: X(w.x) + hw, y0: Y(w.y) - hh, y1: Y(w.y) + hh }; });
};
/** Pairs of lettering on screen together in the same spot. */
const wordClashes = (c: Parameters<typeof wordBoxes>[0], list: z.output<typeof WordsSchema>[]) => { const b = wordBoxes(c, list), out: string[] = []; b.forEach((p, i) => b.slice(i + 1).forEach((q) => { const ox = Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0), oy = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0); if (Math.min(p.to, q.to) - Math.max(p.from, q.from) > 0.4 && ox > 20 && oy > Math.min(p.y1 - p.y0, q.y1 - q.y0) * 0.25) out.push(`words "${p.w.text}" and "${q.w.text}" are written on top of each other; give one a y at least ${Math.ceil(((p.y1 - p.y0 + q.y1 - q.y0) / 2 / H) * 100) + 1} away from the other, or end the first with \`until\``); })); return out; };
export const inkWords = (c: SceneCtx<any>, list: z.output<typeof WordsSchema>[]) => {
  const { g, t, theme: th } = c;
  for (const [i, w] of list.entries()) {
    const s = c.cue(w.at), e = w.until === undefined ? c.dur + 9 : c.cue(w.until); if (t < s || t > e) continue;
    const p = ramp(t, s, 0.35), a = p * (1 - ramp(t, e - 0.3, 0.3)), name = w.style === "whisper" ? "GrenzeM" : w.style === "title" ? "GotischX" : "Gotisch";
    saved(g, () => {
      const f = fitWord(g, w), b = boil(t);
      g.translate(X(w.x), Y(w.y)); g.textAlign = "center"; g.lineJoin = "round";
      if (w.style !== "title") g.rotate(noise(i * 3.3, c.seed) * 0.05);
      f.lines.forEach((l, k) => { const y = (k - (f.lines.length - 1) / 2) * f.lh + f.size * 0.33, x = w.style === "whisper" ? noise(t * 2 + k, 3) * 7 : (b % 2) * 1.2; g.globalAlpha = a * (w.style === "whisper" ? 0.82 : 1); g.strokeStyle = tone(th, 0.02); g.lineWidth = f.size * 0.2; g.strokeText(l, x, y + (1 - p) * 14); g.fillStyle = w.style === "title" ? tone(th, 1) : w.style === "scrawl" ? th.accent! : tone(th, 0.85); if (w.style === "scrawl") g.fillStyle = tone(th, 0.98); g.fillText(l, x, y + (1 - p) * 14); });
    });
  }
};
const speech = (c: SceneCtx<any>, g: G, st: ItemState, [sx, sy]: [number, number], th: Theme) => {
  if (!st.say) return;
  saved(g, () => {
    const close = sy - 40 < 330, x = clamp(close ? sx + (sx < W / 2 ? 400 : -400) : sx, 280, W - 330), f = fit(g, "Gotisch", st.say!.text, 460, 260, 64, 34), tall = f.lines.length * f.lh; let y = clamp(sy - 40, 330, H * 0.6);
    if (c.params.words?.length) for (const q of wordBoxes(c, c.params.words)) if (c.t > q.from - 0.1 && c.t < q.to && q.x1 > x - 250 && q.x0 < x + 250 && q.y1 > y - tall && q.y0 < y + 30) y = q.y1 + tall + 20 < H * 0.62 ? q.y1 + tall + 20 : Math.max(330, q.y0 - 40); // speech makes room for lettering
    g.globalAlpha = st.say!.p * clamp(st.say!.left / 0.25); g.translate(x, y - (f.lines.length - 1) * f.lh); g.textAlign = "center"; g.lineJoin = "round";
    f.lines.forEach((l, i) => { g.strokeStyle = tone(th, 0.02); g.lineWidth = f.size * 0.24; g.strokeText(l, 0, i * f.lh); g.fillStyle = tone(th, 0.98); g.fillText(l, 0, i * f.lh); });
    brush(g, [[0, (f.lines.length - 1) * f.lh + 18], [clamp(sx - x, -60, 60) * (close ? 1.4 : 0.6), (f.lines.length - 1) * f.lh + 58]], { w: 7, color: tone(th, 0.95), seed: 2, from: 0.3, to: 1 });
  });
};

export const heightOf = (it: Any, s: ItemState) => ("kind" in it ? (it.kind === "creature" ? resolve(it.creature).height : it.kind === "eyes" ? 0.1 : 1) * PERSON : "prop" in it ? propOf(it.prop).size * PERSON : (it.size / 100) * W) * s.scale;
const depth = { back: 0.82, mid: 1, front: 1.18 };
/** Where everything stands at a moment, and a camera that keeps lettering whole. */
export const blocking = (c: Pick<SceneCtx<StageParams & Record<string, unknown>>, "params" | "dur" | "seed" | "cue">, t: number) => {
  const p = c.params, cue = (a: any) => c.cue(a), items: Any[] = [...p.sketches, ...p.props, ...p.actors];
  const st = items.map((it, i) => actAt({ ...it, pose: "pose" in it ? it.pose : undefined, feel: "feel" in it ? it.feel : undefined, set: "rage" in it ? it.rage : 0 }, t, cue, hash(c.seed, i)));
  const sc = p.scare, prey = sc && sc.target >= 0 ? st[sc.target] : undefined;
  if (p.turned || p.shaken) { const i = sc ? sc.target : p.onItem ?? -1, q = st[i]; if (q && "kind" in items[i]! && (items[i] as any).kind === "person") { if (p.turned) q.dir = "viewer"; if (p.shaken) { q.feel = t < 0.9 ? "shocked" : "scared"; q.x += noise(t * 22, 3) * 0.5; } } }
  if (sc) { // a scare takes over: the creature is placed by it, not by its own actions
    const u = t - cue(sc.at), side = (prey?.x ?? 50) > 52 ? -1 : 1, cr: Any = { kind: "creature", creature: sc.spec, id: undefined, x: 50, y: 61, scale: 1, rotate: 0, facing: "right", layer: "mid", actions: [], rage: 0.3 } as Any, own = sc.actor >= 0 ? st[sc.actor]! : null;
    const q: ItemState = { ...(own ?? actAt({ x: 47 + side * (prey ? 24 : 4), y: 60, scale: 0.8, rotate: 0, facing: side > 0 ? "left" : "right", actions: [] }, 0, cue, 1)), alpha: 1, clip: 0 }; if (own) own.alpha = 0;
    if (prey && u > 0.15 && sc.kind !== "behind") { prey.feel = "shocked"; if (sc.kind !== "chase") prey.y -= Math.sin(Math.PI * clamp((u - 0.15) / 0.28)) * 2.4; }
    if (sc.kind === "arrive") { const k = ease("out", ramp(u, 0, 0.45)), on = ramp(u, 0.3, 1.4); q.scale = Math.min(1.5, 1.35 / resolve(sc.spec).height) * (0.82 + 0.18 * k + 0.16 * on); q.clip = (1 - k) * 0.5; q.y = 62; q.x = lerp(q.x, prey ? 47 + side * 19 : 47, on); q.set = 0.15 + 0.85 * ramp(u, 0.55, 0.45); q.moving = u > 0.3; }
    else if (sc.kind === "closer") { const n = blackouts(u).near; q.x = lerp(47 + side * 26, 48 + side * 6, n); q.y = lerp(60, 66, n); q.scale = [0.7, 1.2, 2][n * 2]!; q.set = n; }
    else if (sc.kind === "chase") { const k = u / 1.9; if (prey) { prey.x = lerp(38, 74, k); prey.pose = prey.from = "run"; prey.mix = 1; prey.moving = true; prey.flip = 1; prey.dir = "right"; } const long = ["quadruped", "serpent", "spider", "centipede"].includes(resolve(sc.spec).body); q.x = lerp(-22, long ? 32 : 50, k ** 0.8); q.scale = long ? 1 : 1.25; q.flip = 1; q.set = 0.9; q.moving = true; }
    else if (sc.kind === "grab" && prey) { const k = ramp(u, 0.5, 0.42) ** 2; prey.x += side * k * 120; prey.rot += side * k * 40; if (u > 0.2) { prey.pose = "fall"; prey.y += noise(t * 24, 4) * 0.5; } q.alpha = 0; }
    else q.alpha = 0;
    if (sc.kind === "lunge") { q.alpha = u < 0 ? 1 : 0; (q as any).origin = true; }
    items.push(cr); st.push(q);
  }
  const find = (id: string) => { const i = items.findIndex((x) => x.id === id); return i < 0 ? null : st[i]!; }, readable: Readable[] = [], actors: Readable[] = [];
  items.forEach((it, i) => { const q = st[i]!, h = heightOf(it, q), base = { x: X(q.x), depth: depth[it.layer], alpha: q.alpha * (1 - q.clip) }; if ("prop" in it && it.label) { const k = h / 100; readable.push({ ...base, y: Y(q.y) - k * (it.prop === "sign" ? 73 : it.prop === "gravestone" ? 58 : 45), w: Math.min(76 * k, it.label.length * 17 * k, 800), h: 32 * k, name: `the label "${it.label}" on ${it.prop}` }); } else if ("kind" in it && it.kind !== "eyes") actors.push({ ...base, y: Y(q.y) - h / 2, w: h * 0.34, h, name: `${it.kind} "${it.id ?? (it.kind === "creature" ? it.creature.name : i + 1)}"` }); });
  const arrival = sc?.kind === "arrive", look = { frame: arrival ? (sc!.step ? "medium" : "wide") as Frame : p.frame, i: arrival ? items.length - 1 : undefined };
  const { cam, near } = framing(c as any, items, st, t, find, { ...look, height: heightOf as any, letters: p.words, broad: (it) => it.kind === "creature" && ["quadruped", "spider", "serpent", "hulking", "centipede"].includes(resolve(it.creature).body) });
  if (sc && sc.kind !== "behind") cam.shake = Math.max(cam.shake, Math.exp(-Math.max(0, t) * 2) * 1.6);
  return { items, st, find, readable, actors, cam: near || sc ? cam : keepReadable(cam, readable) };
};
export const checkInk = (c: SceneCtx<StageParams & Record<string, unknown>>): string[] => [...checkStage((t) => blocking(c, t), c.dur), ...wordClashes(c as any, c.params.words)];
export const drawStage = (c: SceneCtx<StageParams & Record<string, unknown>>) => {
  const { g, t, params: p, theme: th, seed } = c, tt = tick(t), b = boil(t), { items, st, find, cam } = blocking(c, t), sc = p.scare, su = sc ? t - c.cue(sc.at) : 0, hunter = sc ? c.memo(`sc${sc.spec.name}`, () => resolve(sc.spec)) : null;
  const where = (i: number) => { const s = st[i], it = items[i]; if (!s || !it) return { x: W * 0.48, y: H * 0.62, h: PERSON, side: 1 }; const d = depth[it.layer], h = heightOf(it, s), a = project(cam, d, X(s.x), Y(s.y)), b2 = project(cam, d, X(s.x), Y(s.y) - h); return { x: a[0], y: a[1], h: a[1] - b2[1], side: s.flip }; }, prey = sc ? where(sc.target) : null, stirs = (p.stirs ?? []).map((k) => ({ k, u: t - c.cue(k.at) })), cast = (c as any).cast;
  const side = X(p.light.x) >= W / 2 ? 1 : -1, rimBase = p.light.kind === "candle" || p.light.kind === "fire" || p.light.kind === "lamp" ? th.lamp! : tone(th, 0.92);
  drawPlace(c, cam, p.place, p.time, hash(p.place, seed), "behind");
  for (const { k, u } of stirs) stirUnder(c, k, u, cast ? c.memo("cast", () => resolve(cast)) : null);
  const order = items.map((_, i) => i).sort((a, q) => { const L = { back: 0, mid: 1, front: 2 }; return L[items[a]!.layer] - L[items[q]!.layer] || st[a]!.y - st[q]!.y; });
  const glow = (i: number) => { const w = where(i), gr = g.createRadialGradient(w.x, w.y - w.h * 0.6, 20, w.x, w.y - w.h * 0.6, w.h * 0.9); gr.addColorStop(0, `${tone(th, 0.6)}`); gr.addColorStop(1, "rgba(0,0,0,0)"); saved(g, () => { g.globalAlpha = 0.5; g.fillStyle = gr; g.fillRect(0, 0, W, H); }); };
  const paint = (i: number) => {
    const it = items[i]!, s = st[i]!, h = heightOf(it, s), sd = hash(seed, i) % 9999, rim = { rim: rimBase, side: side * s.flip };
    saved(g, () => {
      lens(g, cam, depth[it.layer], t, seed);
      if ("kind" in it && it.kind === "eyes") { eyes(g, it, s, t, th, sd); return; }
      // contact shadow
      if (!("strokes" in it) && s.alpha > 0.5 && s.clip === 0) { g.save(); g.globalAlpha = 0.3 * s.alpha; g.fillStyle = "#000"; g.beginPath(); g.ellipse(X(s.x), Y(it.y === s.y ? s.y : Math.max(s.y, it.y - 2)) + 4, h * 0.22, h * 0.022, 0, 0, TAU); g.fill(); g.restore(); }
      placed(g, s, h, () => {
        if ("prop" in it) drawProp(g, it.prop, PERSON * s.scale, { b, th, ...rim, seed: sd, set: s.set, label: it.label });
        else if ("strokes" in it) drawSketch(g, c.memo(`sk${i}`, () => it.strokes.map((k) => ({ lines: parseSvgPath(k.d), fill: inkColor(th, k.fill), line: inkColor(th, k.line), width: k.width }))), X(it.size) * s.scale, { b, seed: sd, reveal: it.drawOn ? ramp(t, 0.1, Math.min(2.2, c.dur * 0.6)) : 1 });
        else if (it.kind === "creature") drawCreature(g, c.memo(`cr${i}`, () => resolve(it.creature)), h, { t: tt + (sd % 7), b, rage: s.set, moving: s.moving, theme: th }, { side: rim.side, color: rim.rim });
        else if (it.kind === "person") drawPerson(g, it, s, h, { t: tt, b, th, seed: sd, ...rim, talk: s.say ? Math.abs(noise(tt * 7, sd)) : 0 });
      });
    });
  };
  if (sc && hunter && (sc.kind === "arrive" || sc.kind === "chase")) glow(items.length - 1);
  for (const i of order) { if (sc?.kind === "behind" && hunter && i === sc.target) scareUnder(c, sc, hunter, prey!, su); if (!("kind" in items[i]! && (items[i] as any).kind === "eyes")) paint(i); }
  if (sc?.kind === "behind" && sc.target < 0 && hunter) scareUnder(c, sc, hunter, prey!, su);
  drawPlace(c, cam, p.place, p.time, hash(p.place, seed), "front");
  if (p.weather !== "none") drawWeather(c, p.weather, p.amount);
  for (const { k, u } of stirs) stirOver(c, k, u);
  // light
  const holder = p.light.on ? find(p.light.on) : null, hi = p.light.on ? items.findIndex((x) => x.id === p.light.on) : -1;
  let lx = X(p.light.x), ly = Y(p.light.y), aim = -0.1;
  if (holder) { const h = heightOf(items[hi]!, holder), prop = "prop" in items[hi]!; lx = X(holder.x) + (prop ? 0 : holder.flip * h * 0.17); ly = Y(holder.y) - h * (prop ? 0.6 : 0.52); aim = holder.flip > 0 ? 0 : Math.PI; }
  g.save(); lens(g, cam, 1, t, seed); const m = g.getTransform(); g.restore();
  const dim = stirs.reduce((m, { k, u }) => (k.kind === "dim" ? Math.max(m, dimmed(u)) : m), 0); drawLight(c, { ...p.light, radius: p.light.radius * (1 - dim), strength: p.light.strength * (sc && sc.kind !== "closer" ? 0.82 : 1) }, m.a * lx + m.c * ly + m.e, m.b * lx + m.d * ly + m.f, aim, cam.zoom, p.lightning.map((a) => c.cue(a)));
  if (p.place === "void") drawForeground(c);
  if (sc?.kind === "closer") { const w = where(items.length - 1), d = 1 - blackouts(su).light; g.fillStyle = tone(th, 0); saved(g, () => { g.globalAlpha = 0.95 * d; g.fillRect(0, 0, W, H); }); if (d > 0.3) eyes(g, { pairs: 1, spread: 0 }, { ...st[items.length - 1]!, x: (w.x / W) * 100, y: ((w.y - w.h * 0.86) / H) * 100, scale: Math.max(1, w.h / 700), alpha: 1 }, 0.1, th, 5); }
  else if (sc && hunter) scareOver(c, sc, hunter, where(items.length - 1), prey!, su);
  for (const i of order) if ("kind" in items[i]! && (items[i] as any).kind === "eyes") paint(i);
  for (const i of order) speech(c as any, g, st[i]!, project(cam, 1, X(st[i]!.x), Y(st[i]!.y) - heightOf(items[i]!, st[i]!) * 1.08), th);
  inkWords(c, p.words);
};
const eyes = (g: G, it: { pairs: number; spread: number }, s: ItemState, t: number, th: Theme, sd: number) => {
  if (s.alpha <= 0) return;
  for (let k = 0; k < Math.round(it.pairs); k++) {
    const a = k * 2.4, q = k ? Math.sqrt(k / it.pairs) * it.spread : 0, x = X(s.x + Math.cos(a) * q), y = Y(s.y + Math.sin(a) * q * 0.4), z = 17 * s.scale * (1 - (k % 4) * 0.13), shut = noise(t * 1.3 + k * 5, sd) > 0.72 || (s.alpha < 1 && (k + 1) / it.pairs > s.alpha + 0.01), look = noise(t * 0.5 + k, sd + 1) * z * 0.4;
    if (shut) continue;
    for (const e of [-1, 1]) saved(g, () => { g.translate(x + e * z * 1.9, y); g.rotate(e * 0.2); const gr = g.createRadialGradient(0, 0, 0, 0, 0, z * 3.4); gr.addColorStop(0, th.lamp!); gr.addColorStop(1, "rgba(0,0,0,0)"); g.save(); g.globalAlpha = 0.3; g.fillStyle = gr; g.fillRect(-z * 3.4, -z * 3.4, z * 6.8, z * 6.8); g.restore(); blob(g, spline([[-z * 1.2, 0], [0, -z * 0.8], [z * 1.2, 0], [0, z * 0.7]], true), { fill: tone(th, 1), seed: k, b: boil(t), rough: 0.6 }); blob(g, ellipse(look, 0, z * 0.2, z * 0.6, 12), { fill: "#000000", seed: k, rough: 0.3 }); });
  }
};
export const stageSounds = (c: SoundCtx<StageParams & Record<string, unknown>>): Sfx[] => {
  const p = c.params, out: Sfx[] = p.lightning.map((a) => ({ at: c.cue(a) + 0.15, id: "thunder", gain: 0.9 }));
  if (p.weather === "rain") out.push({ at: 0, id: "gust", gain: 0.5 });
  for (const it of [...p.actors, ...p.props]) for (const { t, a } of actionTimes([it], (x) => c.cue(x))) {
    if (a.do === "move" && "kind" in it && it.kind === "person" && a.gait !== "glide") out.push({ at: t, id: "footsteps", gain: 0.55 });
    if (a.do === "move" && "kind" in it && it.kind === "creature") out.push({ at: t, id: "scrape", gain: 0.6 });
    if (a.do === "topple") out.push({ at: t + a.dur * 0.36, id: "thud" });
    if (a.do === "appear" && a.how === "drop") out.push({ at: t + a.dur * 0.36, id: "thud" });
    if (a.do === "appear" && "kind" in it && it.kind === "creature" && a.how !== "fade") out.push({ at: t, id: "sting", gain: 0.6 });
    if (a.do === "set" && "prop" in it && it.prop === "door") out.push({ at: t, id: "creak" });
    if (a.do === "set" && "kind" in it && it.kind === "creature" && a.to > 0.6) out.push({ at: t, id: "growl", gain: 0.8 });
  }
  if (p.scare) out.push(...scareSounds(p.scare, c.cue(p.scare.at)));
  for (const s of p.stirs ?? []) out.push(...stirSounds(s.kind, c.cue(s.at)));
  return out;
};
export { ease, type P };
