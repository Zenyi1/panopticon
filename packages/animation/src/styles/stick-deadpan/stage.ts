import { z } from "zod";
import { framing, type Directions } from "../../engine/direct.ts";
import { actAt, actionTimes, cameraParams, checkStage, FEELS, itemBase, keepReadable, lens, MARGIN, project, type ItemState, type Readable } from "../../engine/acting.ts";
import { canvas, fit, font, saved, X, Y, H, W, type G } from "../../engine/canvas.ts";
import { clamp, ease, hash, ramp, rng, type P } from "../../engine/math.ts";
import { ellipse, parseSvgPath, spline } from "../../engine/paths.ts";
import { PROPS, propOf } from "../../engine/props.ts";
import { POSES } from "../../engine/rig.ts";
import { at, flag, list, named, num, one, optAt, optNum, optText, svgPath, text } from "../../engine/schema.ts";
import type { SceneCtx, Sfx, SoundCtx, Theme } from "../../engine/style.ts";
import { drawFigure, drawThing, figureLook, mini, seedOf } from "./figure.ts";
import { arrow, bubble, bubbleBox, col, COLOURS, lump, marker, shape, step, wob, write } from "./pen.ts";

/** Sets: sky colour, ground colour, then things standing about: [prop, x %, height in people, 0 far .. 1 near]. */
type Thing = [string, number, number, number];
const SETS: Record<string, [string | null, string | null, ...Thing[]]> = {
  blank: [null, null], line: [null, "line"],
  field: ["blue", "green", ["leafy-tree", 12, 1.1, 0], ["bush", 84, 0.4, 0], ["fence", 62, 0.35, 0]], farm: ["blue", "green", ["house", 80, 1, 0], ["fence", 24, 0.4, 0], ["cow", 46, 0.32, 0]],
  village: ["blue", "green", ["house", 12, 1, 0], ["house", 84, 1.15, 0], ["well", 60, 0.4, 0]], town: ["cream", "grey", ["house", 4, 1.7, 0], ["house", 32, 2.1, 0], ["house", 66, 1.8, 0], ["house", 97, 2.2, 0]],
  castle: ["blue", "green", ["castle", 66, 1.7, 0], ["flag", 16, 0.9, 0]], mountains: ["blue", "white", ["pine", 10, 0.8, 0], ["pine", 90, 1, 0]], desert: ["yellow", "orange", ["pyramid", 76, 1.1, 0], ["rock", 14, 0.25, 0]],
  temple: ["blue", "cream", ["temple", 60, 1.4, 0]], sea: ["cream", "sea"], beach: ["cream", "beach", ["boat", 78, 0.5, 0]], "ship-deck": ["blue", "deck", ["barrel", 88, 0.42, 1]], harbour: ["cream", "sea", ["ship", 74, 1.2, 0], ["crate", 10, 0.35, 1]],
  battlefield: ["cream", "brown", ["cannon", 86, 0.35, 0], ["stump", 16, 0.25, 0], ["flag", 62, 0.8, 0]], camp: ["blue", "green", ["tent", 16, 0.8, 0], ["tent", 82, 0.95, 0], ["campfire", 52, 0.25, 0]], graveyard: ["grey", "green", ["gravestone", 14, 0.4, 0], ["gravestone", 78, 0.45, 0], ["cross", 90, 0.5, 0]],
  street: ["cream", "grey", ["lamp-post", 90, 1.3, 1], ["house", 14, 1.9, 0], ["house", 56, 2.2, 0]], factory: ["grey", "brown", ["factory", 58, 1.6, 0]], space: ["black", "grey", ["flag", 80, 0.6, 0]], ice: ["blue", "white", ["ship", 80, 0.9, 0]], forest: ["green", "brown", ["pine", 6, 1.6, 0], ["leafy-tree", 30, 1.8, 0], ["pine", 72, 1.7, 0], ["leafy-tree", 96, 1.6, 0]],
  room: ["cream", "floor", ["window", 74, 0.6, 2]], "throne-room": ["red", "floor", ["throne", 74, 1, 0], ["flag", 12, 1.1, 0]], office: ["cream", "floor", ["cabinet", 88, 0.8, 0], ["window", 30, 0.6, 2], ["painting", 60, 0.35, 2]], library: ["brown", "floor", ["bookshelf", 14, 1.3, 0], ["bookshelf", 50, 1.3, 0], ["bookshelf", 86, 1.3, 0]],
  kitchen: ["yellow", "floor", ["cabinet", 14, 0.9, 0], ["cauldron", 84, 0.4, 0]], tavern: ["brown", "floor", ["barrel", 10, 0.5, 0], ["barrel", 24, 0.5, 0], ["window", 72, 0.5, 2]], lab: ["blue", "floor", ["table", 80, 0.45, 0], ["flask", 74, 0.2, 3], ["flask", 86, 0.26, 3], ["bookshelf", 12, 1.1, 0]],
  prison: ["grey", "floor", ["bed", 82, 0.4, 0], ["gate", 14, 1.1, 0]], church: ["cream", "floor", ["window", 50, 0.9, 2], ["cross", 88, 0.8, 0]], court: ["brown", "floor", ["desk", 78, 0.6, 0], ["bell", 78, 0.12, 3], ["flag", 12, 1, 0]], bedroom: ["pink", "floor", ["bed", 76, 0.55, 0], ["window", 22, 0.6, 2]], cellar: ["grey", "floor", ["barrel", 12, 0.5, 0], ["crate", 86, 0.45, 0]],
};
export const SETTINGS = Object.keys(SETS) as [string, ...string[]];
const GY = Y(57);
export const paintSet = (g: G, name: string, th: Theme, seed: number) => {
  const [sky, ground, ...things] = SETS[name]!, r = rng("set", name, seed), x0 = -W * MARGIN - 20, x1 = W * (1 + MARGIN) + 20, y0 = -H * MARGIN - 20, y1 = H * (1 + MARGIN) + 20, pale = (c: string) => col(th, c), box = (a: number, b: number): P[] => [[x0, a], [x1, a], [x1, b], [x0, b]];
  if (sky) { saved(g, () => { g.globalAlpha = name === "space" ? 0.92 : 0.34; shape(g, box(y0, GY), { fill: pale(sky), line: null, th, seed }); }); if (name === "space") for (let i = 0; i < 60; i++) write(g, "*", r.range(x0, x1), r.range(y0, GY - 30), { size: r.range(30, 70), max: 90, th, color: "#ffffff", back: null }); if (sky === "blue" && ground !== "floor") for (let i = 0; i < 3; i++) { const cx = W * (0.15 + i * 0.36) + r.range(-40, 40), cy = H * r.range(0.11, 0.24); shape(g, spline([[cx - 110, cy + 24], [cx - 80, cy - 24], [cx - 14, cy - 54], [cx + 60, cy - 32], [cx + 112, cy + 18], [cx, cy + 34]], true), { fill: "#ffffff", th, seed: i, w: 5 }); } if (["desert", "beach", "field"].includes(name)) shape(g, ellipse(W * 0.84, H * 0.13, 70, 70, 20), { fill: pale("yellow"), th, seed, w: 6 }); }
  if (name === "mountains" || name === "ice") for (const [a, b, h] of [[-0.1, 0.42, 0.24], [0.26, 0.76, 0.33], [0.6, 1.14, 0.22]] as const) { const t: P[] = [[W * a, GY + 10], [W * (a + b) / 2, GY - H * h], [W * b, GY + 10]]; shape(g, t, { fill: name === "ice" ? "#ffffff" : pale("grey"), th, seed: Math.round(a * 10), w: 7 }); const m = (k: number, s: number): P => [t[1]![0] + (t[s]![0] - t[1]![0]) * k, t[1]![1] + (t[s]![1] - t[1]![1]) * k]; shape(g, [t[1]!, m(0.3, 2), [t[1]![0] + 12, m(0.22, 2)[1]], [t[1]![0] - 26, m(0.32, 0)[1]], m(0.27, 0)], { fill: "#ffffff", th, seed: 4, w: 5 }); }
  if (ground === "line") marker(g, [[x0, GY + 40], [x1, GY + 34]], { color: th.ink!, w: 8, seed });
  else if (ground === "sea" || ground === "deck") { saved(g, () => { g.globalAlpha = 0.8; shape(g, box(GY, y1), { fill: pale(ground === "sea" ? "blue" : "brown"), line: null, th, seed }); }); for (let i = 0; i < 16; i++) { const y = GY + i * i * 5 + 8; if (ground === "sea") marker(g, Array.from({ length: 40 }, (_, k): P => [x0 + ((x1 - x0) * k) / 39, y + Math.sin(k * 1.9 + i) * (7 + i)]), { color: i ? "#ffffff" : th.ink!, w: 6, seed: i }); else marker(g, [[x0, GY + i * 60], [x1, GY + i * 60 + 6]], { color: th.ink!, w: 5, seed: i }); } }
  else if (ground === "beach") { saved(g, () => { g.globalAlpha = 0.7; shape(g, box(GY - 90, GY + 10), { fill: pale("blue"), line: null, th, seed }); }); shape(g, box(GY, y1), { fill: pale("yellow"), th, seed }); }
  else if (ground) { saved(g, () => { g.globalAlpha = 0.62; shape(g, box(GY, y1), { fill: pale(ground === "floor" ? "brown" : ground), line: null, th, seed: seed + 2 }); }); marker(g, [[x0, GY], [x1, GY - 6]], { color: th.ink!, w: 8, seed }); if (ground === "floor") for (let i = -5; i < 14; i++) marker(g, [[W / 2 + (i - 4.5) * 90, GY], [W / 2 + (i - 4.5) * 230, y1]], { color: th.ink!, w: 4, seed: i + 9 }); else if (ground === "green") for (let i = 0; i < 26; i++) { const x = r.range(x0, x1), y = r.range(GY + 40, y1 - 40); marker(g, [[x - 12, y - 18], [x, y], [x + 12, y - 20]], { color: th.ink!, w: 4, seed: i }); } }
  for (const [p, x, h, z] of things.sort((a, b) => a[3] - b[3])) saved(g, () => { g.translate(X(x), z === 2 ? GY - PERSON * 0.62 : z === 3 ? GY - PERSON * 0.4 : GY + 14 + z * 60); drawThing(g, p, PERSON * h, { b: 0, th, seed: hash(p, x) % 999 }); });
};
/** Height of a standing figure at scale 1. */
export const PERSON = H * 0.32;
export const setting = (c: Pick<SceneCtx<any>, "g" | "theme" | "seed" | "memo">, name: string, place: (g: G) => void = () => {}) => {
  const { g, theme: th } = c; g.fillStyle = th.paper!; g.fillRect(0, 0, W, H); if (name === "blank") return;
  const mx = W * MARGIN, my = H * MARGIN, im = c.memo(`set-${name}`, () => { const s = canvas(W + mx * 2, H + my * 2); s.g.translate(mx, my); paintSet(s.g, name, th, c.seed % 97); return s.c; });
  saved(g, () => { place(g); g.drawImage(im, -mx, -my); });
};

export const FigureSchema = named("Figure", z.strictObject({ kind: z.literal("figure"), name: optText(24), ...itemBase(62), pose: one(POSES, "stand"), feel: one(FEELS, "blank"), ...figureLook }));
const Actor = named("Actor", z.discriminatedUnion("kind", [FigureSchema, z.strictObject({ kind: z.literal("crowd"), ...itemBase(62), count: num(2, 60, 12), colour: one(COLOURS, "red"), width: num(10, 110, 60), armed: flag(false), standing: num(0, 1, 1) })]));
const Prop = named("Prop", z.strictObject({ prop: one(PROPS), label: optText(40), ...itemBase(62) }));
const Sketch = named("Sketch", z.strictObject({ strokes: list(z.strictObject({ d: svgPath, fill: one(COLOURS, "none"), line: one(COLOURS, "black"), width: num(1, 20, 7) }), 14, 1), size: num(3, 160, 40), ...itemBase(62) }));
const Label = named("Label", z.strictObject({ text: text(60), at: at.default(0), until: optAt, x: num(6, 92, 50), y: num(6, 62, 14), size: num(2, 9, 4), to: optText(24), toX: optNum(-10, 110), toY: optNum(0, 100), colour: one(COLOURS, "black"), crossOutAt: optAt }));
export const stageSchema = { setting: one(SETTINGS, "blank"), actors: list(Actor, 10), props: list(Prop, 14), sketches: list(Sketch, 8), labels: list(Label, 8), ...cameraParams };
const Stage = z.object(stageSchema); export interface Stir { at: string; kind: (typeof STIRS)[number]; side: number }
type SP = z.output<typeof Stage> & Directions & { stirs?: Stir[]; turned?: boolean }; type Any = SP["actors"][number] | SP["props"][number] | SP["sketches"][number];

export const hOf = (it: Any, s: ItemState) => ("kind" in it ? (it.kind === "crowd" ? 0.42 : it.body === "tall" ? 1.18 : it.body === "tiny" ? 0.7 : 1) * PERSON : "prop" in it ? propOf(it.prop).size * PERSON : (it.size / 100) * W) * s.scale;
const depth = { back: 0.88, mid: 1, front: 1.15 };
/** Where everything stands at a moment, and a camera that keeps lettering whole. */
export const blocking = (c: SceneCtx<SP & Record<string, unknown>>, t: number) => {
  const p = c.params, cue = (a: any) => c.cue(a), items: Any[] = [...p.sketches, ...p.props, ...p.actors];
  const st = items.map((it, i) => actAt({ ...it, pose: "pose" in it ? it.pose : undefined, feel: "feel" in it ? it.feel : undefined, set: "standing" in it ? it.standing : 0 }, step(t) + 0.04, cue, hash(c.seed, i)));
  const find = (id: string) => { const i = items.findIndex((x) => x.id === id); return i < 0 ? null : st[i]!; }, readable: Readable[] = [], actors: Readable[] = [];
  items.forEach((it, i) => { const q = st[i]!, h = hOf(it, q), base = { x: X(q.x), depth: depth[it.layer], alpha: q.alpha * (1 - q.clip) }; if ("prop" in it && it.label) { const z = Math.min(60, h * 0.24); readable.push({ ...base, y: Y(q.y) - h * (it.prop === "sign" ? 0.72 : 0.48), w: Math.min(Math.max(120, h * 0.86), it.label.length * z * 0.58), h: z * 1.3, name: `the label "${it.label}" on ${it.prop}` }); } else if ("kind" in it && it.kind === "figure") actors.push({ ...base, y: Y(q.y) - h / 2, w: h * 0.34, h, name: `figure "${it.id ?? it.name ?? i + 1}"` }); });
  if (p.shaken && p.onItem !== undefined && st[p.onItem]) st[p.onItem]!.x += Math.sin(t * 40) * 0.4;
  if (p.turned && p.onItem !== undefined && st[p.onItem]) { st[p.onItem]!.dir = "viewer"; st[p.onItem]!.say = null; }
  const { cam, near } = framing(c as any, items, st, t, find, { frame: p.frame, height: hOf as any, letters: p.labels, drift: "in" });
  return { items, st, find, readable, actors, cam: near ? cam : keepReadable(cam, readable) };
};
interface Box { x0: number; x1: number; y0: number; y1: number }
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const crosses = (a: P, b: P, q: Box) => { let n = 0; for (let i = 1; i < 12; i++) { const x = a[0] + ((b[0] - a[0]) * i) / 12, y = a[1] + ((b[1] - a[1]) * i) / 12; if (x > q.x0 && x < q.x1 && y > q.y0 && y < q.y1) n++; } return n / 11; };
const tail = (x: number, y: number, w: number, h: number, tip: P): P => (Math.abs(tip[0] - x) > w / 2 + 40 ? [x + Math.sign(tip[0] - x) * (w / 2 + 18), y] : [x, y + Math.sign(tip[1] - y) * (h / 2 + 12)]);
/** Labels keep the place they were given unless it is taken: by a speech bubble, a face, another label or another label's arrow. Then they move to the nearest free one. */
const layLabels = (c: SceneCtx<SP & Record<string, unknown>>) => c.memo(`labels${c.params.frame ?? ""}${c.params.onItem ?? ""}${c.params.spot ?? ""}:${c.cue("@0").toFixed(2)}`, () => {
  const { g, params: p } = c, L = p.labels.map((l, i) => ({ l, i, s: c.cue(l.at), e: l.until === undefined ? c.dur + 9 : c.cue(l.until) })), placed: { x: number; y: number; box: Box; tip: P | null; a: P | null; s: number; e: number; crowded: number }[] = [];
  const says: { box: Box; s: number; e: number }[] = []; const end = blocking(c, c.dur); end.items.forEach((it, i) => it.actions.forEach((a: any) => { if (a.do !== "say") return; const s = c.cue(a.at), v = blocking(c, clamp(s + 0.3, 0, c.dur)), q = v.st[i]!, [bx, by] = project(v.cam, 1, X(q.x) + q.flip * 20, Y(q.y) - hOf(it, q)); says.push({ box: bubbleBox(g, a.text, [clamp(bx, 120, W - 160), Math.max(330, by)]), s, e: s + a.dur }); }));
  for (const { l, s, e } of L) {
    const v = blocking(c, clamp(s + 0.4, 0, c.dur)), x = X(l.x), y = Y(l.y), f = fit(g, "MaliB", l.text, Math.min(x - 40, W - 70 - x) * 2, Y(l.size) * 1.12 * 3 + 2, Y(l.size), 22, 1.12); g.font = font("MaliB", f.size); const w = Math.max(...f.lines.map((q) => g.measureText(q).width)), h = f.lines.length * f.lh, with_ = <T extends { s: number; e: number }>(a: T[]) => a.filter((q) => q.s < e && q.e > s);
    const wi = l.to ? v.items.findIndex((q) => q.id === l.to) : -1, who = v.st[wi], tip: P | null = who ? project(v.cam, depth[v.items[wi]!.layer], X(who.x), Y(who.y) - hOf(v.items[wi]!, who) * 0.62) : l.toX !== undefined || l.toY !== undefined ? project(v.cam, 1, X(l.toX ?? l.x), Y(l.toY ?? l.y)) : null;
    const faces = v.items.flatMap((it, k): Box[] => { const q = v.st[k]!; if (!("kind" in it) || it.kind !== "figure" || q.alpha < 0.5) return []; const hh = hOf(it, q), [cx, cy] = project(v.cam, depth[it.layer], X(q.x), Y(q.y) - hh * 0.84), [, top] = project(v.cam, depth[it.layer], X(q.x), Y(q.y) - hh), r = Math.max(30, cy - top); return [{ x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r }]; });
    const cost = (X0: number, Y0: number) => { const box = { x0: X0 - w / 2 - 14, x1: X0 + w / 2 + 14, y0: Y0 - h / 2 - 6, y1: Y0 + h / 2 + 6 }, area = (w + 28) * (h + 12), a = tip ? tail(X0, Y0, w, h, tip) : null; let hit = 0; for (const q of with_(says)) hit += overlap(box, q.box) / area + (a && tip ? crosses(a, tip, q.box) * 0.4 : 0); for (const q of with_(placed)) hit += overlap(box, q.box) / area + (q.a && q.tip ? crosses(q.a, q.tip, box) : 0) + (a && tip ? crosses(a, tip, q.box) : 0); for (const q of faces) hit += (overlap(box, q) / area) * 0.9; return { hit, box, a }; };
    let best = { k: Infinity, x, y, ...cost(x, y) }; if (best.hit < 0.04) best.k = 0;
    if (best.k) for (const dy of [0, -5, 5, -10, 10, -16, 16, -24, 24, -34, 34]) for (const dx of [0, -8, 8, -17, 17, -28, 28, -40, 40]) { const nx = clamp(x + X(dx), w / 2 + 50, W - 90 - w / 2), ny = clamp(y + Y(dy), h / 2 + 90, Y(62) - h / 2), q = cost(nx, ny), k = q.hit * 30 + Math.hypot(nx - x, ny - y) / 400; if (k < best.k) best = { k, x: nx, y: ny, ...q }; }
    placed.push({ x: best.x, y: best.y, box: best.box, tip, a: best.a, s, e, crowded: best.hit });
  }
  return placed;
});
export const checkStick = (c: SceneCtx<SP & Record<string, unknown>>): string[] => [...checkStage((t) => blocking(c, t), c.dur), ...layLabels(c).flatMap((q, i) => (q.crowded > 0.22 ? [`the label "${c.params.labels[i]!.text}" has no free place: it collides with a speech bubble, a face, another label or an arrow; move it, shorten it, or give it a later at or an until`] : []))];
export const STIRS = ["passer", "goose", "plop", "birds", "roll"] as const;
/** Somebody else's business, going on behind the history. */
const drawStir = (c: SceneCtx<any>, k: Stir, u: number) => {
  const { g, theme: th, seed } = c, b = wob(c.t), d = k.side, r = rng("stir", seed, k.at), q = step(u), across = (sec: number) => (d > 0 ? -0.12 + (q / sec) * 1.24 : 1.12 - (q / sec) * 1.24) * W; if (u < 0 || u > 2.6) return;
  if (k.kind === "passer") mini(g, across(1.5), GY + 46, 330, { color: col(th, r.pick(["red", "blue", "orange", "green"])), t: q * 3, seed: seed % 90, th });
  else if (k.kind === "goose") for (let i = 0; i < 3; i++) saved(g, () => { g.translate(across(1.9) - d * i * 130, GY + 60 - Math.abs(Math.sin(q * 12 + i)) * 26); g.scale(d, 1); drawThing(g, r() > 0.5 ? "goose" : "chicken", 150, { b, th, seed: i }); });
  else if (k.kind === "plop") { const n = r.pick(["bucket", "crate", "barrel", "goose", "cat"]), y = u < 0.3 ? (u / 0.3) ** 2 : 1 - Math.abs(Math.sin(Math.min(1, (u - 0.3) / 0.5) * Math.PI)) * 0.12; saved(g, () => { g.translate(W * (d > 0 ? 0.13 : 0.83), -200 + (GY + 270) * y); g.rotate(u < 0.8 ? d * 0.2 : d * 0.07); drawThing(g, n, 190, { b, th, seed: 4 }); }); }
  else if (k.kind === "roll") saved(g, () => { g.translate(across(1.6), GY + 30); g.rotate(d * q * 7); g.translate(0, 75); drawThing(g, "barrel", 150, { b, th, seed: 3 }); });
  else for (let i = 0; i < 6; i++) { const x = across(1.7) - d * i * 74, y = H * 0.15 + (i % 3) * 52 + Math.sin(q * 5 + i) * 18, f = Math.sin(q * 20 + i) * 26; marker(g, [[x - 36, y - f], [x, y], [x + 36, y - f]], { color: th.ink!, w: 8, seed: i, b }); }
};
const stirSfx = { passer: "footsteps", goose: "honk", plop: "thud", birds: "squeak", roll: "slide" } as const;
export const drawStage = (c: SceneCtx<SP & Record<string, unknown>>) => {
  const { g, params: p, theme: th, seed } = c, t = c.t, tt = step(t), b = wob(t), { items, st, find, cam } = blocking(c, t);
  setting(c, p.setting, (q) => lens(q, cam, 0.75, t, seed));
  for (const k of p.stirs ?? []) drawStir(c, k, t - c.cue(k.at));
  const L = { back: 0, mid: 1, front: 2 }, order = items.map((_, i) => i).sort((a, q) => L[items[a]!.layer] - L[items[q]!.layer] || st[a]!.y - st[q]!.y);
  for (const i of order) {
    const it = items[i]!, s = st[i]!, h = hOf(it, s); if (s.alpha <= 0.02) continue;
    saved(g, () => {
      lens(g, cam, depth[it.layer], t, seed); g.globalAlpha *= s.alpha; g.translate(X(s.x), Y(s.y)); if (s.clip > 0) { g.beginPath(); g.rect(-W, -H * 1.5, W * 2, H * 1.5 + 6); g.clip(); g.translate(0, s.clip * h * 1.2); }
      if (s.rot) { g.translate(0, -h * 0.08); g.rotate((s.rot * Math.PI) / 180); g.translate(0, h * 0.08); }
      if ("prop" in it) { if (s.flip < 0 && !it.label) g.scale(-1, 1); drawThing(g, it.prop, h, { b, th, seed: hash(seed, i) % 999, label: it.label, set: s.set }); }
      else if ("strokes" in it) { const k = (X(it.size) * s.scale) / 100, ls = c.memo(`sk${i}`, () => it.strokes.map((q) => ({ q, l: parseSvgPath(q.d) }))); g.scale(s.flip, 1); ls.forEach(({ q, l }, j) => l.forEach((pts, m) => { const v = pts.map(([x, y]): P => [(x - 50) * k, (y - 100) * k]); if (q.fill !== "none") shape(g, v, { fill: col(th, q.fill), line: q.line === "none" ? null : col(th, q.line), w: q.width, th, seed: j * 9 + m, b }); else if (q.line !== "none") marker(g, v, { color: col(th, q.line), w: q.width, seed: j * 9 + m, b }); })); }
      else if (it.kind === "crowd") { const n = Math.round(it.count), r = rng("crowd", i, seed), rows = Math.ceil(n / 12); Array.from({ length: n }, (_, k) => ({ x: X(it.width) * (((k % 12) + 0.5) / Math.min(12, n) - 0.5) + r.range(-14, 14), y: (Math.floor(k / 12) - rows + 1) * h * 0.3 + r.range(-8, 8), k, o: r() })).forEach((q) => mini(g, q.x, q.y, h, { color: col(th, it.colour), t: tt, seed: q.k + i * 100, th, arm: it.armed, down: q.o > s.set + 0.001 ? 1 : 0 })); }
      else { saved(g, () => { g.scale(s.flip, 1); drawFigure(g, it as any, s, PERSON * s.scale, { t: tt, b, th, seed: seedOf(it as any, 1), talk: !!s.say }); }); if (it.name) write(g, it.name, 0, 44, { size: 46, max: 330, lines: 1, th }); }
    });
  }
  for (const i of order) { const s = st[i]!; if (!s.say) continue; const [bx, by] = project(cam, 1, X(s.x) + s.flip * 20, Y(s.y) - hOf(items[i]!, s)); bubble(g, s.say.text, [Math.min(W - 160, Math.max(120, bx)), Math.max(330, by)], s.say.p > 0 ? 1 : 0, th, b, i); }
  const laid = p.labels.length ? layLabels(c) : [];
  p.labels.forEach((l, i) => {
    const s = c.cue(l.at), e = l.until === undefined ? c.dur + 9 : c.cue(l.until); if (t < s || t > e) return; const sz = Y(l.size), wi = l.to ? items.findIndex((q) => q.id === l.to) : -1, who = st[wi], { x, y } = laid[i]!, room = Math.min(X(l.x) - 40, W - 70 - X(l.x)) * 2;
    const tip: P | null = who ? project(cam, depth[items[wi]!.layer], X(who.x), Y(who.y) - hOf(items[wi]!, who) * 0.62) : l.toX !== undefined || l.toY !== undefined ? project(cam, 1, X(l.toX ?? l.x), Y(l.toY ?? l.y)) : null, m = write(g, l.text, x, y, { size: sz, max: room, lines: 3, color: col(th, l.colour), th, p: ramp(t, s, Math.min(0.5, l.text.length * 0.03)) });
    if (tip && tip[0] > 0 && tip[0] < W && tip[1] > 0 && tip[1] < H * 0.66) { const a = tail(x, y, m.w, m.h, tip), d = Math.hypot(tip[0] - a[0], tip[1] - a[1]) || 1, ux = (tip[0] - a[0]) / d, uy = (tip[1] - a[1]) / d; let stop = Math.max(0.3, 1 - 60 / d);
      // an arrow points at a person, not through their face
      for (const [k, it] of items.entries()) { const q = st[k]!; if (!("kind" in it) || it.kind !== "figure" || q.alpha < 0.5) continue; const hh = hOf(it, q), z = depth[it.layer], [fx, fy] = project(cam, z, X(q.x), Y(q.y) - hh * 0.84), [, top] = project(cam, z, X(q.x), Y(q.y) - hh), r = (fy - top) * 1.05 + 10, along = (fx - a[0]) * ux + (fy - a[1]) * uy, off = Math.abs((fx - a[0]) * uy - (fy - a[1]) * ux); if (along > 0 && off < r) { const s0 = (along - Math.sqrt(r * r - off * off)) / d; stop = Math.min(stop, s0); } } if (stop * d > 46) arrow(g, a, [a[0] + (tip[0] - a[0]) * stop, a[1] + (tip[1] - a[1]) * stop], { color: col(th, l.colour), w: 7, seed: i, b, p: ramp(t, s + 0.3, 0.25), bend: (tip[0] > x ? 1 : -1) * 0.14 }); }
    if (l.crossOutAt !== undefined) marker(g, [[x - m.w / 2 - 14, y + 8], [x + m.w / 2 + 14, y - 8]], { color: col(th, "red"), w: 12, seed: i, p: ramp(t, c.cue(l.crossOutAt), 0.2) });
  });
};
export const stageSounds = (c: SoundCtx<SP & Record<string, unknown>>): Sfx[] => {
  const p = c.params, out: Sfx[] = p.labels.map((l) => ({ at: c.cue(l.at), id: "pencil", gain: 0.6 }));
  for (const it of [...p.actors, ...p.props, ...p.sketches]) for (const { t, a } of actionTimes([it], (x) => c.cue(x))) {
    const id = ({ appear: a.how === "drop" ? "thud" : a.how === "pop" ? "pop" : a.how === "left" || a.how === "right" ? "whoosh" : "paper", topple: "thud", jump: "boing", say: "tap", scale: "slide", shake: "static" } as Record<string, string>)[a.do]; if (id) out.push({ at: t + (a.do === "topple" || a.how === "drop" ? a.dur * 0.36 : 0), id, gain: 0.7 });
    if (a.do === "move" && a.gait !== "glide") out.push({ at: t, id: "footsteps", gain: 0.4 });
  }
  for (const s of p.stirs ?? []) out.push({ at: c.cue(s.at) + (s.kind === "plop" ? 0.3 : 0), id: stirSfx[s.kind], gain: 0.45 });
  return out.slice(0, 40);
};
export { ease, lump };
