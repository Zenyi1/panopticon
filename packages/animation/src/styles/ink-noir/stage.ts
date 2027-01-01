import { z } from "zod";
import { framing } from "../../engine/direct.ts";
import { faceIn, faceLost, freePlace, holdSigns, keepFace, moments, roomFor, TOO_MUCH, upTogether, type Box, type Face, type Setting } from "../../engine/faces.ts";
import { actAt, actionTimes, footfalls, cameraParams, carriers, seated, ride, checkStage, FEELS, itemBase, keepReadable, lens, onScreen, project, type Frame, type ItemState, type Readable } from "../../engine/acting.ts";
import { canvas, fit, font, saved, X, Y, H, W, type G } from "../../engine/canvas.ts";
import { clamp, ease, hash, lerp, noise, ramp, TAU, type P } from "../../engine/math.ts";
import { ellipse, parseSvgPath, spline } from "../../engine/paths.ts";
import { POSES } from "../../engine/rig.ts";
import { PROPS, propOf } from "../../engine/props.ts";
import { at, flag, list, named, num, one, optAt, optText, svgPath, text } from "../../engine/schema.ts";
import type { SceneCtx, Sfx, SoundCtx, Theme } from "../../engine/style.ts";
import { CreatureSchema, creatureFace, drawCreature, resolve } from "./creature.ts";
import { blob, boil, brush, tick, tone } from "./pen.ts";
import { drawPerson, personFace, personLook } from "./person.ts";
import { blackouts, dimmed, scareOver, scareSounds, scaresParam, scareUnder, stirOver, stirSounds, stirUnder, type Live, type Stir } from "./scares.ts";
import { drawForeground } from "./foreground.ts";
import { drawLight, drawPlace, drawWeather, LIGHTS, PLACES, TIMES, WEATHER } from "./places.ts";
import { drawProp, drawSketch, signBox } from "./props.ts";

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
type Word = z.output<typeof WordsSchema>;
const fitWord = (g: any, w: Word, k = 1, max = 2000) => { const half = Math.min(X(w.x) - 40, W - 100 - X(w.x)); return fit(g, wordFont(w), w.text, Math.min(max, Math.max(260, half * 2)), H * 0.3, Y(w.size) * k); };
/** Lettering that labels a drawing behind it. */
export const labels = (w: Word, sketches: { x: number; y: number; size: number }[]) => sketches.some((s) => w.x > s.x - s.size / 2 && w.x < s.x + s.size / 2 && w.y < s.y + 3 && w.y > s.y - s.size * 0.62);
type Stager = Pick<SceneCtx<any>, "params" | "dur" | "seed" | "cue" | "memo">;
interface Laid { from: number; to: number; x: number; y: number; w: number; h: number; lines: string[]; size: number; lh: number; /** how much of it still covers a face or other lettering */ hit: number; text: string }
const boxOf = (l: Laid): Box => ({ x0: l.x - l.w / 2, x1: l.x + l.w / 2, y0: l.y - l.h / 2, y1: l.y + l.h / 2 });
/** Places all lettering and speech of one picture. Everything keeps the place it was given unless a face passes there while it is up, wherever the camera goes; then it moves, or shrinks, and then stays put. */
export const layText = (c: Stager): { words: Laid[]; says: Map<string, Laid> } => c.memo(`text${c.params.frame ?? ""}${c.params.onItem ?? ""}${c.params.spot ?? ""}${c.params.settle ?? ""}${c.params.scare?.step ?? ""}:${c.cue("@0").toFixed(2)}`, () => {
  const p = c.params as StageParams, g = canvas(4, 4).g, words: Laid[] = [], says = new Map<string, Laid>(), talk = [...p.sketches, ...p.props, ...p.actors].flatMap((it, i) => it.actions.filter((a: any) => a.do === "say").map((a: any) => ({ i, a, from: c.cue(a.at), to: c.cue(a.at) + a.dur }))).filter((q) => q.to > 0 && q.from < c.dur);
  if (!p.words.length && !talk.length) return { words, says };
  const views = moments(0, c.dur).map((t) => { const v = blocking(c as any, t), pad = v.cam.shake * 9; return { t, v, boxes: v.faces.filter((f) => f.alpha > 0.1).map((f) => { const b = onScreen(v.cam, f); return { x0: b.x0 - pad, x1: b.x1 + pad, y0: b.y0 - pad, y1: b.y1 + pad }; }) }; });
  for (const k of p.stirs ?? []) if (k.kind === "glimpse") views.push({ t: c.cue(k.at) + 0.5, v: views[0]!.v, boxes: [{ x0: 0, x1: W, y0: H * 0.3, y1: H * 0.44 }] });
  const faces = (a: number, b: number) => views.filter((q) => q.t > a - 0.21 && q.t < b + 0.21).flatMap((q) => q.boxes), others = (a: number, b: number) => [...words, ...says.values()].filter((q) => Math.min(q.to, b) - Math.max(q.from, a) > 0.05).map(boxOf);
  const edges = (a: number, b: number): Box[] => views.filter((q, k) => q.t >= a && q.t <= b && k % 4 === 0).flatMap(({ v }) => v.items.flatMap((it, i) => { const s = v.st[i]!; if ("kind" in it || s.alpha * (1 - s.clip) < 0.4) return []; const h = heightOf(it, s), q = onScreen(v.cam, { x: X(s.x), y: Y(s.y) - h / 2, w: h * 0.78, h: h * 0.84, depth: depth[it.layer], alpha: 1, name: "" }); return q.x1 - q.x0 > W * 0.25 ? [q] : []; }));
  const measure = (f: ReturnType<typeof fit>, name: string) => { g.font = font(name, f.size); return { w: Math.max(...f.lines.map((l) => g.measureText(l).width)), h: f.lines.length * f.lh }; };
  for (const w of p.words) {
    const from = c.cue(w.at), to = w.until === undefined ? c.dur + 9 : c.cue(w.until), fits: ReturnType<typeof fit>[] = [], ways: Setting[] = [];
    for (const k of [1, 0.82, 0.66, 0.52]) for (const max of w.text.length > 12 && w.text.includes(" ") ? [2000, 560, 400] : [2000]) { const f = fitWord(g, w, k, max); if (k < 1 && f.size < 42) continue; if (fits.some((q) => q.size === f.size && q.lines.length === f.lines.length)) continue; fits.push(f); ways.push({ ...measure(f, wordFont(w)), cost: (1 - k) * 700 + (max < 2000 ? 120 : 0) }); }
    const seen = to > 0 && from < c.dur, at = seen ? freePlace(X(w.x), Y(w.y), ways, [...faces(Math.max(0, from), to), ...others(from, to)], { stay: labels(w, p.sketches), edges: edges(Math.max(0, from), to) }) : { x: X(w.x), y: Y(w.y), k: 0, hit: 0 }, f = fits[at.k]!;
    words.push({ from, to, x: at.x, y: at.y, w: ways[at.k]!.w, h: ways[at.k]!.h, lines: f.lines, size: f.size, lh: f.lh, hit: at.hit, text: w.text });
  }
  for (const { i, a, from, to } of talk) {
    const mid = views.reduce((m, q) => (Math.abs(q.t - Math.min((Math.max(0, from) + Math.min(c.dur, to)) / 2, Math.max(0, from) + 0.6)) < Math.abs(m.t - Math.min((Math.max(0, from) + Math.min(c.dur, to)) / 2, Math.max(0, from) + 0.6)) ? q : m)).v, s = mid.st[i]!, [sx, sy] = project(mid.cam, 1, X(s.x), Y(s.y) - heightOf(mid.items[i]!, s) * 1.08);
    const fits = [64, 54, 44].map((z) => fit(g, "Gotisch", a.text, 460, 260, z, 34)), ways = fits.map((f, k) => ({ ...measure(f, "Gotisch"), cost: k * 90 })), tall = ways[0]!.h, close = sy - 40 < 330, x = clamp(close ? sx + (sx < W / 2 ? 400 : -400) : sx, 280, W - 330), y = clamp(sy - 40, 330, H * 0.6) - tall / 2 + fits[0]!.lh * 0.33;
    const at = freePlace(x, y, ways.map((q) => ({ ...q, h: q.h + 40 })), [...faces(Math.max(0, from), to), ...others(from, to)]), f = fits[at.k]!; says.set(`${i}:${a.text}`, { from, to, x: at.x, y: at.y, w: ways[at.k]!.w, h: ways[at.k]!.h, lines: f.lines, size: f.size, lh: f.lh, hit: at.hit, text: a.text });
  }
  return { words, says };
});
const crowded = (c: Stager) => { const { words, says } = layText(c); return [...words, ...says.values()].filter((q) => q.hit > TOO_MUCH && q.to > 0 && q.from < c.dur).map((q) => `there is no room for "${q.text}" without covering a face or other lettering; shorten it, show it at another moment, end the other lettering with \`until\`, or use a wider frame`); };
const inkWords = (c: SceneCtx<any>) => {
  const { g, t, theme: th } = c, laid = layText(c).words;
  for (const [i, w] of (c.params.words as Word[]).entries()) {
    const q = laid[i]!, { from: s, to: e } = q; if (t < s || t > e || q.hit > TOO_MUCH) continue;
    const p = ramp(t, s, 0.35), a = p * (1 - ramp(t, e - 0.3, 0.3));
    saved(g, () => {
      const b = boil(t); g.translate(q.x, q.y); g.textAlign = "center"; g.lineJoin = "round"; g.font = font(wordFont(w), q.size);
      if (w.style !== "title") g.rotate(noise(i * 3.3, c.seed) * 0.05);
      q.lines.forEach((l, k) => { const y = (k - (q.lines.length - 1) / 2) * q.lh + q.size * 0.33, x = w.style === "whisper" ? noise(t * 2 + k, 3) * 7 : (b % 2) * 1.2; g.globalAlpha = a * (w.style === "whisper" ? 0.82 : 1); g.strokeStyle = tone(th, 0.02); g.lineWidth = q.size * 0.2; g.strokeText(l, x, y + (1 - p) * 14); g.fillStyle = w.style === "title" ? tone(th, 1) : w.style === "scrawl" ? tone(th, 0.98) : tone(th, 0.85); g.fillText(l, x, y + (1 - p) * 14); });
    });
  }
};
const speech = (c: SceneCtx<any>, g: G, i: number, st: ItemState, [sx, sy]: [number, number], th: Theme) => {
  const q = st.say && layText(c).says.get(`${i}:${st.say.text}`); if (!st.say || !q || q.hit > TOO_MUCH) return;
  saved(g, () => {
    const last = (q.lines.length - 1) / 2; g.globalAlpha = st.say!.p * clamp(st.say!.left / 0.25); g.translate(q.x, q.y); g.textAlign = "center"; g.lineJoin = "round"; g.font = font("Gotisch", q.size);
    q.lines.forEach((l, k) => { const y = (k - last) * q.lh + q.size * 0.33; g.strokeStyle = tone(th, 0.02); g.lineWidth = q.size * 0.24; g.strokeText(l, 0, y); g.fillStyle = tone(th, 0.98); g.fillText(l, 0, y); });
    const under = sy > q.y, y0 = under ? q.h / 2 + 8 : -q.h / 2 - 8; brush(g, [[0, y0], [clamp(sx - q.x, -60, 60), y0 + (under ? 40 : -40)]], { w: 7, color: tone(th, 0.95), seed: 2, from: 0.3, to: 1 });
  });
};

export const heightOf = (it: Any, s: ItemState) => ("kind" in it ? (it.kind === "creature" ? resolve(it.creature).height : it.kind === "eyes" ? 0.1 : 1) * PERSON : "prop" in it ? propOf(it.prop).size * PERSON : (it.size / 100) * W) * s.scale;
const depth = { back: 0.82, mid: 1, front: 1.18 };
const signs = new Map<string, ReturnType<typeof signBox>>();
/** Measured once per sign at full size. */
const boxes = (prop: string, label: string, scale: number) => { const key = `${prop}|${label}|${scale.toFixed(2)}`; let b = signs.get(key); if (!b) { if (signs.size > 300) signs.clear(); b = signBox(prop, label, PERSON * +scale.toFixed(2)); signs.set(key, b); } return b; };
/** Where everything stands at a moment, and a camera that keeps lettering whole. */
export const blocking = (c: Pick<SceneCtx<StageParams & Record<string, unknown>>, "params" | "dur" | "seed" | "cue">, t: number) => { const v = holdSigns(c.params, c.dur, (u) => stand(c, u), t); return v.hidden.size && c.params.frame ? { ...v, readable: v.readable.filter((_, k) => !v.hidden.has(k)), bare: bare(v) } : { ...v, bare: bare(v) }; };
/** Labelled things shown without their lettering. */
const bare = (v: { items: Any[]; hidden: Set<number> }) => new Set(v.items.flatMap((it, i) => ("prop" in it && it.label ? [i] : [])).filter((_, k) => v.hidden.has(k)));
const stand = (c: Pick<SceneCtx<StageParams & Record<string, unknown>>, "params" | "dur" | "seed" | "cue">, t: number) => {
  const p = c.params, cue = (a: any) => c.cue(a), given: Any[] = [...p.sketches, ...p.props, ...p.actors], lead = carriers(given), items: Any[] = lead.some((j) => j >= 0) ? given.map((it, i) => (lead[i]! >= 0 ? { ...it, layer: given[lead[i]!]!.layer, over: it.layer === "front" && !seated(given[lead[i]!]) ? 1 : seated(given[lead[i]!]) ? -1 : 0 } : it)) : given;
  const st = items.map((it, i) => actAt({ ...it, carried: lead[i]! >= 0, pose: "pose" in it ? it.pose : undefined, feel: "feel" in it ? it.feel : undefined, set: "rage" in it ? it.rage : 0 }, t, cue, hash(c.seed, i)));
  ride(items, st, lead, heightOf as any); const sc = p.scare, prey = sc && sc.target >= 0 ? st[sc.target] : undefined;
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
    q.size = q.scale; items.push(cr); st.push(q);
  }
  const find = (id: string) => { const i = items.findIndex((x) => x.id === id); return i < 0 ? null : st[i]!; }, readable: Readable[] = [], actors: Readable[] = [];
  items.forEach((it, i) => { const q = st[i]!, h = heightOf(it, q), base = { x: X(q.x), depth: depth[it.layer], alpha: q.alpha * (1 - q.clip) }; if ("prop" in it && it.label) { const k = Math.max(1e-3, q.size ?? q.scale), b = boxes(it.prop, it.label, k); void h; readable.push({ ...base, y: Y(q.y) - b.up, w: b.w, h: b.h, name: `the label "${it.label}" on ${it.prop}` }); } else if ("kind" in it && it.kind !== "eyes") actors.push({ ...base, y: Y(q.y) - h / 2, w: h * 0.34, h, name: `${it.kind} "${it.id ?? (it.kind === "creature" ? it.creature.name : i + 1)}"` }); });
  const tt = tick(t), facesOf = (i: number, whole: boolean): Face[] => { // `whole`: as if it were fully there, so that the camera does not chase somebody popping in or out
    const it = items[i]!, q = whole ? { ...st[i]!, scale: st[i]!.size, alpha: 1, clip: 0 } : st[i]!, sd = hash(c.seed, i) % 9999, h = heightOf(it, q); if (!("kind" in it) || q.alpha * (1 - q.clip) < 0.02) return []; const o = { i, depth: depth[it.layer], name: "" };
    if (it.kind === "eyes") return it.pairs < 3 ? [{ ...o, x: X(q.x), y: Y(q.y), w: X(it.pairs < 2 ? 0 : it.spread) + 110 * q.scale, h: 50 * q.scale + (it.pairs < 2 ? 0 : Y(it.spread) * 0.4), alpha: q.alpha }] : [];
    const f = it.kind === "creature" ? creatureFace(resolve(it.creature), { t: tt + (sd % 7), rage: q.set, moving: q.moving }) : personFace(it, q, tt, sd);
    return [{ ...o, ...faceIn(q, h, { x: f.x * h, y: f.y * h, w: f.w * h, h: f.h * h }), name: it.kind === "creature" ? it.creature.name : `person "${it.id ?? i + 1}"` }];
  }, faces = items.flatMap((_, i) => facesOf(i, false)), faceOf = (i: number) => (items[i] ? facesOf(i, true).find((f) => f.name) : undefined);
  const arrival = sc?.kind === "arrive", look = { frame: arrival ? (sc!.step ? "medium" : "wide") as Frame : p.frame, i: arrival ? items.length - 1 : undefined };
  const shot = framing(c as any, items, st, t, find, { ...look, face: faceOf, lead, height: heightOf as any, letters: p.words, broad: (it) => it.kind === "creature" && ["quadruped", "spider", "serpent", "hulking", "centipede"].includes(resolve(it.creature).body) });
  let cam = shot.near || sc ? shot.cam : keepReadable(shot.cam, readable); const aimed = !!look.frame, free = !aimed && !p.camera.length && !p.spot, main = aimed || free ? faceOf(shot.i) : undefined; // the script's own camera is left alone
  cam = { ...cam }; if (aimed && main) cam = keepFace(cam, main, roomFor(upTogether(c, p.words, given))); else if (aimed && st[shot.i] && !("kind" in items[shot.i]!)) { const q = st[shot.i]!, h = heightOf(items[shot.i]!, { ...q, scale: q.size }); cam = keepFace(cam, { x: X(q.x), y: Y(q.y) - h / 2, w: h * 0.9, h: h * 0.9, depth: depth[items[shot.i]!.layer], alpha: q.alpha, name: "" }); } else if (free) for (const f of faces.filter((q) => q.name).sort((a, b) => Number((items[a.i] as any).kind === "creature") - Number((items[b.i] as any).kind === "creature"))) cam = keepFace(cam, f);
  if (sc && sc.kind !== "behind") cam.shake = Math.max(cam.shake, Math.exp(-Math.max(0, t) * 2) * 1.6);
  return { items, st, find, readable, actors, faces, main, star: p.frame && main ? shot.i : -1, lead, cam };
};
/** A main figure too tall for its picture even with the camera pulled right back. */
const lost = (c: Stager): string[] => { const v = moments(0, c.dur, Math.max(0.2, c.dur / 8)).map((t) => blocking(c as any, t)).filter((q) => q.main && q.main.alpha > 0.9 && q.main.x > W * 0.08 && q.main.x < W * 0.92), bad = v.filter((q) => faceLost(q.cam, q.main!) > 0.4); return v.length && bad.length > v.length * 0.6 ? [`the face of ${bad[0]!.main!.name} is out of the picture; give it a smaller scale or stand it lower`] : []; };
export const checkInk = (c: SceneCtx<StageParams & Record<string, unknown>>): string[] => [...checkStage((t) => blocking(c, t), c.dur, !!c.params.frame), ...crowded(c), ...lost(c)];
export const drawStage = (c: SceneCtx<StageParams & Record<string, unknown>>) => {
  const { g, t, params: p, theme: th, seed } = c, tt = tick(t), b = boil(t), { items, st, find, cam, lead, star, bare } = blocking(c, t), sc = p.scare, su = sc ? t - c.cue(sc.at) : 0, hunter = sc ? c.memo(`sc${sc.spec.name}`, () => resolve(sc.spec)) : null;
  const where = (i: number) => { const s = st[i], it = items[i]; if (!s || !it) return { x: W * 0.48, y: H * 0.62, h: PERSON, side: 1 }; const d = depth[it.layer], h = heightOf(it, s), a = project(cam, d, X(s.x), Y(s.y)), b2 = project(cam, d, X(s.x), Y(s.y) - h); return { x: a[0], y: a[1], h: a[1] - b2[1], side: s.flip }; }, prey = sc ? where(sc.target) : null, stirs = (p.stirs ?? []).map((k) => ({ k, u: t - c.cue(k.at) })), cast = (c as any).cast;
  const side = X(p.light.x) >= W / 2 ? 1 : -1, rimBase = p.light.kind === "candle" || p.light.kind === "fire" || p.light.kind === "lamp" ? th.lamp! : tone(th, 0.92);
  drawPlace(c, cam, p.place, p.time, hash(p.place, seed), "behind");
  for (const { k, u } of stirs) stirUnder(c, k, u, cast ? c.memo("cast", () => resolve(cast)) : null);
  const order = items.map((_, i) => i).sort((a, q) => { const L = { back: 0, mid: 1, front: 2 }; return L[items[a]!.layer] - L[items[q]!.layer] || ((items[a] as any).over ?? 0) - ((items[q] as any).over ?? 0) || Number(a === star) - Number(q === star) || st[a]!.y - st[q]!.y; });
  const glow = (i: number) => { const w = where(i), gr = g.createRadialGradient(w.x, w.y - w.h * 0.6, 20, w.x, w.y - w.h * 0.6, w.h * 0.9); gr.addColorStop(0, `${tone(th, 0.6)}`); gr.addColorStop(1, "rgba(0,0,0,0)"); saved(g, () => { g.globalAlpha = 0.5; g.fillStyle = gr; g.fillRect(0, 0, W, H); }); };
  const paint = (i: number) => {
    const it = items[i]!, s = st[i]!, h = heightOf(it, s), sd = hash(seed, i) % 9999, rim = { rim: rimBase, side: side * s.flip };
    saved(g, () => {
      lens(g, cam, depth[it.layer], t, seed);
      if ("kind" in it && it.kind === "eyes") { eyes(g, it, s, t, th, sd); return; }
      // contact shadow
      if (!("strokes" in it) && s.alpha > 0.5 && s.clip === 0 && lead[i]! < 0 && !(it.y < 50 && s.y < 50)) { g.save(); g.globalAlpha = 0.3 * s.alpha; g.fillStyle = "#000"; g.beginPath(); g.ellipse(X(s.x), Y(it.y === s.y ? s.y : Math.max(s.y, it.y - 2)) + 4, h * 0.22, h * 0.022, 0, 0, TAU); g.fill(); g.restore(); }
      placed(g, s, h, () => {
        if ("prop" in it) drawProp(g, it.prop, PERSON * s.scale, { b, th, ...rim, seed: sd, set: s.set, label: bare.has(i) ? undefined : it.label });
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
  for (const i of order) speech(c as any, g, i, st[i]!, project(cam, 1, X(st[i]!.x), Y(st[i]!.y) - heightOf(items[i]!, st[i]!) * 1.08), th);
  inkWords(c);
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
  const whole = [...p.sketches, ...p.props, ...p.actors], flown = new Set<unknown>(carriers(whole).flatMap((j, i) => (j >= 0 || (whole[i]!.y < 50 && whole[i]!.actions.every((a: any) => (a.y ?? 0) < 50)) ? [whole[i]] : [])));
  whole.forEach((it, i) => { if ("kind" in it && it.kind === "person" && !flown.has(it)) for (const f of footfalls(it, (x) => c.cue(x), c.dur, ((hash(hash(c.seed, i) % 9999) % 100) / 10), 12)) out.push({ at: f.t, id: "step", gain: f.gait === "run" ? 0.9 : f.gait === "sneak" ? 0.35 : 0.6 }); });
  for (const w of p.words) out.push({ at: c.cue(w.at), id: w.size >= 7 ? "stamp" : w.style === "whisper" ? "whisper" : "scrape", gain: w.size >= 7 ? 0.8 : 0.4 });
  for (const it of [...p.actors, ...p.props]) for (const { t, a } of actionTimes([it], (x) => c.cue(x))) {
    if (a.do === "vanish" && a.how !== "fade") out.push({ at: t + a.dur * (a.how === "pop" ? 0.7 : 0.2), id: a.how === "pop" ? "vanish" : "whoosh", gain: 0.9 });
    if (a.do === "appear" && !("kind" in it && it.kind === "creature") && ["pop", "left", "right", "rise"].includes(a.how)) out.push({ at: t, id: a.how === "pop" ? "tap" : a.how === "rise" ? "scrape" : "whoosh", gain: 0.6 });
    if (a.do === "shake") out.push({ at: t, id: "creak", gain: 0.5 });
    if (a.do === "jump") out.push({ at: t + a.dur, id: "step", gain: 1 });
    if (a.do === "move" && "kind" in it && it.kind === "creature") out.push({ at: t, id: "scrape", gain: 0.6 });
    if (a.do === "topple") out.push({ at: t + a.dur * 0.36, id: "thud" });
    if (a.do === "appear" && a.how === "drop") out.push({ at: t + a.dur * 0.36, id: "thud" });
    if (a.do === "appear" && "kind" in it && it.kind === "creature" && a.how !== "fade") out.push({ at: t, id: "sting", gain: 0.6 });
    if (a.do === "set" && "prop" in it) out.push(it.prop === "door" ? { at: t, id: "creak" } : { at: t, id: "click", gain: 0.6 });
    if (a.do === "set" && "kind" in it && it.kind === "creature" && a.to > 0.6) out.push({ at: t, id: "growl", gain: 0.8 });
  }
  if (p.scare) out.push(...scareSounds(p.scare, c.cue(p.scare.at)));
  for (const s of p.stirs ?? []) out.push(...stirSounds(s.kind, c.cue(s.at)));
  return out;
};
export { ease, type P };
