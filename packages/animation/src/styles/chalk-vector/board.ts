import { z } from "zod";
import { canvas, fit, font, H, saved, W, type G } from "../../engine/canvas.ts";
import { layTex } from "../../engine/tex.ts";
import { parseExpr, type Fn } from "../../engine/expr.ts";
import { gaps } from "../../engine/frames.ts";
import { clamp, ease, lerp, mix, ramp, rng, TAU, type P } from "../../engine/math.ts";
import { bounds, ellipse, morph, parseSvgPath, regular, sampleN, spline } from "../../engine/paths.ts";
import { PROPS, propOf } from "../../engine/props.ts";
import { at, easeOf, list, named, num, one, optAt, optNum, optText, reqNum, svgPath, text } from "../../engine/schema.ts";
import type { DirectCtx, Directed, SceneCtx, Sfx, SoundCtx, Theme } from "../../engine/style.ts";
import { applyView, type Box, type View, inked, AREA, arrow, B, chalk, bodyOf, colorOf, COLORS, disc, FILLS, hand, ink, lengthOf, PAIR, setting, tex, texStr, U, viewAt, words, type Color } from "./draw.ts";

export const fnStr = z.string().min(1).max(100).superRefine((s, c) => { try { parseExpr(s); } catch (e) { c.addIssue({ code: "custom", message: `is not usable: ${(e as Error).message}` }); } });
const base = (color: Color = "chalk") => ({ id: optText(24), color: colorOf(color), draw: optAt, dur: num(0, 12, 0.9), how: one(["write", "fade", "pop", "grow", "hidden"], "write") });
const shape = { fill: one(FILLS, "none"), hatch: z.boolean().default(false), dashed: z.boolean().default(false), width: num(0, 20, 8) };
const T = <N extends string, S extends z.ZodRawShape>(type: N, s: S) => z.strictObject({ type: z.literal(type), ...s } as { type: z.ZodLiteral<N> } & S);
export const ObjectSchema = named("BoardObject", z.discriminatedUnion("type", [
  T("dot", { at: PAIR, r: num(0.03, 1.5, 0.12), label: texStr(30).optional(), ...base("yellow") }),
  T("line", { from: PAIR, to: PAIR, arrow: one(["none", "end", "both"], "none"), label: texStr(40).optional(), dashed: z.boolean().default(false), width: num(1, 20, 8), ...base() }),
  T("polygon", { points: z.array(PAIR).min(2).max(60), closed: z.boolean().default(true), smooth: z.boolean().default(false), ...shape, ...base() }),
  T("regular", { center: PAIR, r: num(0.05, 8, 1.5), sides: num(3, 60, 6), turn: num(-360, 360, 0), ...shape, ...base() }),
  T("circle", { center: PAIR, r: num(0.03, 12, 1.5), squash: num(0.03, 1, 1), ...shape, ...base() }),
  T("rect", { center: PAIR, w: num(0.03, 20, 2), h: num(0.03, 20, 2), turn: num(-360, 360, 0), ...shape, ...base() }),
  T("arc", { center: PAIR, r: num(0.05, 12, 1), start: num(-720, 720, 0), end: num(-720, 720, 90), sector: z.boolean().default(false), label: texStr(20).optional(), ...shape, ...base("yellow") }),
  T("path", { d: svgPath, center: PAIR, size: num(0.2, 12, 4), ...shape, ...base() }),
  T("prop", { prop: one(PROPS), center: PAIR, size: num(0.2, 9, 2.5), ...base() }),
  T("graph", { fn: fnStr, k: num(-100, 100, 1), domain: z.tuple([z.number().min(-100).max(100), z.number().min(-100).max(100)]).default([-5, 5]), origin: PAIR.default([0, 0]), scale: z.tuple([reqNum(0.01, 20), reqNum(0.01, 20)]).default([1, 1]), under: one(["none", ...COLORS], "none"), width: num(1, 20, 10), ...base("yellow") }),
  T("axes", { origin: PAIR.default([0, 0]), left: num(0, 12, 4), right: num(0, 12, 4), up: num(0, 12, 4), down: num(0, 12, 2), step: num(0, 12, 1), xLabel: optText(14), yLabel: optText(14), ...base("dim") }),
  T("dots", { center: PAIR, cols: num(1, 30, 5), rows: num(1, 30, 5), gap: num(0.12, 2, 0.6), r: num(0.03, 0.6, 0.16), triangle: z.boolean().default(false), ...base("blue") }),
  T("math", { tex: texStr(), at: PAIR, size: num(0.3, 3, 1), ...base() }),
  T("text", { text: text(90), at: PAIR, size: num(0.3, 3, 0.75), width: num(1, 10, 8), ...base() }),
  T("brace", { from: PAIR, to: PAIR, label: texStr(40).optional(), flip: z.boolean().default(false), ...base("yellow") }),
  T("counter", { from: num(-1e9, 1e9, 0), to: num(-1e9, 1e9, 100), decimals: num(0, 6, 0), prefix: optText(12), suffix: optText(12), at: PAIR, size: num(0.3, 3, 1.4), run: num(0.1, 20, 1.5), ...base("yellow") }),
]));
type Obj = z.output<typeof ObjectSchema>;
const step = <S extends z.ZodRawShape>(name: string, s: S) => z.strictObject({ at, do: z.literal(name), ...s } as { at: typeof at; do: z.ZodLiteral<string> } & S);
const who = z.union([text(24), z.array(text(24)).min(1).max(30)]), dur = num(0, 20, 0.9), eased = easeOf("smooth");
export const StepSchema = named("BoardStep", z.discriminatedUnion("do", [
  step("move", { target: who, by: PAIR.optional(), to: PAIR.optional(), dur, ease: eased }), step("rotate", { target: who, by: reqNum(-3600, 3600), about: PAIR.optional(), dur, ease: eased }),
  step("scale", { target: who, to: reqNum(0, 20), dur, ease: eased }), step("morph", { target: text(24), into: text(24), dur, ease: eased }),
  step("recolor", { target: who, color: one(COLORS), dur }), step("fill", { target: who, color: one(FILLS), dur }), step("fade", { target: who, to: num(0, 1, 0), dur }), step("erase", { target: who, dur }),
  step("pulse", { target: who, dur }), step("spotlight", { target: who, dur: num(0, 30, 2) }), step("follow", { target: text(24), along: text(24), from: num(0, 1, 0), to: num(0, 1, 1), dur, ease: eased }),
  step("set-k", { target: text(24), to: reqNum(-100, 100), dur, ease: eased }), step("rewrite", { target: text(24), tex: texStr(), dur }), step("camera", { x: num(-8, 8, 0), y: num(-10, 8, 0), zoom: num(0.3, 8, 1), dur: num(0, 20, 1.4), ease: eased }),
]));
export const boardSchema = { objects: list(ObjectSchema, 40, 1), steps: list(StepSchema, 40), board: one(["plain", "grid", "dots"], "plain"), fit: one(["auto", "keep", "none"], "auto"), focus: z.strictObject({ x: num(-8, 8, 0), y: num(-10, 8, 0), zoom: num(1, 5, 1.6) }).optional() };
const Board = z.object(boardSchema);
export type BoardParams = z.output<typeof Board>;

export const curveOf = (f: Fn, a: number, b: number, k: number, o: P, sx: number, sy: number, n = 240): P[][] => {
  const out: P[][] = [[]]; let last = NaN;
  for (let i = 0; i <= n; i++) { const x = lerp(a, b, i / n), y = f(x, k), Yv = o[1] + y * sy; if (!Number.isFinite(y) || Math.abs(Yv) > 30 || Math.abs(Yv - last) > 14) { if (out[out.length - 1]!.length) out.push([]); last = Number.isFinite(y) ? Yv : NaN; if (!Number.isFinite(y) || Math.abs(Yv) > 30) continue; } out[out.length - 1]!.push(B([o[0] + x * sx, Yv])); last = Yv; }
  return out.filter((q) => q.length > 1);
};
const outline = (o: Obj): P[][] => {
  const spin = (p: P[], c: P, d: number): P[] => { if (!d) return p; const a = (-d * Math.PI) / 180, [cx, cy] = B(c); return p.map(([x, y]) => [cx + (x - cx) * Math.cos(a) - (y - cy) * Math.sin(a), cy + (x - cx) * Math.sin(a) + (y - cy) * Math.cos(a)]); };
  switch (o.type) {
    case "line": return [[B(o.from), B(o.to)]];
    case "polygon": { const q = o.points.map(B), p = o.smooth && q.length > 2 ? spline(q, o.closed, 12) : q; return [o.closed ? [...p, p[0]!] : p]; }
    case "regular": { const c = B(o.center); return [regular(c[0], c[1], o.r * U, Math.round(o.sides), -Math.PI / 2 - (o.turn * Math.PI) / 180)]; }
    case "circle": { const c = B(o.center); return [ellipse(c[0], c[1], o.r * U, o.r * U * o.squash, 180, -Math.PI / 2, TAU - Math.PI / 2)]; }
    case "rect": { const [x, y] = B(o.center), w = (o.w * U) / 2, h = (o.h * U) / 2; return [spin([[x - w, y + h], [x + w, y + h], [x + w, y - h], [x - w, y - h], [x - w, y + h]], o.center, o.turn)]; }
    case "arc": { const c = B(o.center), a = ellipse(c[0], c[1], o.r * U, o.r * U, 140, (-o.start * Math.PI) / 180, (-o.end * Math.PI) / 180); return [o.sector ? [c, ...a, c] : a]; }
    case "path": {
      const c = B(o.center), ls = parseSvgPath(o.d), b = bounds(ls), own = Math.max(...ls.flat().map(([x, y]) => Math.max(Math.abs(x), Math.abs(y)))) <= 16;
      // Nobody uses only the corner of a 100-wide box: such a path is in units of its own, so size is its longest side and center its middle.
      const [mx, my, s] = own ? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (o.size * U) / Math.max(0.01, b.x1 - b.x0, b.y1 - b.y0)] : [50, 50, (o.size * U) / 100];
      return ls.map((l) => l.map(([x, y]): P => [c[0] + (x - mx) * s, c[1] + (y - my) * s]));
    }
    case "prop": { const c = B(o.center), s = (o.size * U) / 100; return propOf(o.prop).parts.flatMap((q) => q.lines).map((l) => l.map(([x, y]): P => [c[0] + (x - 50) * s, c[1] + (y - 50) * s])); }
    case "brace": { const a = B(o.from), b = B(o.to), dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, s = o.flip ? -1 : 1, nx = uy * s, ny = -ux * s, h = 26, q = (u: number, v: number): P => [a[0] + ux * u + nx * v, a[1] + uy * u + ny * v]; return [[q(0, 0), q(4, h * 0.6), q(18, h), q(L / 2 - 18, h), q(L / 2 - 4, h * 1.3), q(L / 2, h * 1.9), q(L / 2 + 4, h * 1.3), q(L / 2 + 18, h), q(L - 18, h), q(L - 4, h * 0.6), q(L, 0)]]; }
    default: return [];
  }
};
const middle = (o: Obj): P => { switch (o.type) { case "dot": case "math": case "text": case "counter": return B(o.at); case "regular": case "circle": case "rect": case "arc": case "path": case "prop": case "dots": return B(o.center); case "line": case "brace": return B([(o.from[0] + o.to[0]) / 2, (o.from[1] + o.to[1]) / 2]); case "graph": case "axes": return B(o.origin); case "polygon": { const b = bounds([o.points.map(B)]); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; } } };

export const startOf = (p: BoardParams, i: number, dur: number, cue: (a: any) => number) => { const o = p.objects[i]!; const cut = cue("@0"); return o.draw === undefined ? o.dur === 0 ? Math.min(0, cut) : cut < -0.01 && !(p as any).fresh?.includes("objects") ? cut + i * 0.02 : Math.min(dur * 0.6, i * 0.22) : cue(o.draw); };
/** Everything a script did to one object by time t. */
const stateAt = (p: BoardParams, i: number, t: number, cue: (a: any) => number, th: Theme) => {
  const o = p.objects[i]!, st = { dx: 0, dy: 0, rot: 0, scale: 1, alpha: 1, erase: 0, pulse: 0, dim: 0, color: ink(th, o.color), fill: "fill" in o && o.fill !== "none" ? ink(th, o.fill) : "", fillA: "fill" in o && o.fill !== "none" ? 1 : 0, body: bodyOf("fill" in o ? o.fill : "none"), k: o.type === "graph" ? o.k : 1, into: null as Obj | null, m: 0, along: null as { id: string; u: number } | null, tex: null as { from: string; to: string; p: number } | null };
  const id = o.id, hit = (w: string | string[]) => w === `#${i}` || id !== undefined && (Array.isArray(w) ? w.includes(id) : w === id) || (Array.isArray(w) && w.includes(`#${i}`)), c = middle(o);
  let cur = o.type === "math" ? o.tex : "";
  for (const { s, a } of p.steps.map((a: any) => ({ a, s: cue(a.at) })).sort((x, y) => x.s - y.s)) {
    if (t < s) break;
    if (a.do === "spotlight") { if (t < s + a.dur && !hit(a.target)) st.dim = Math.max(st.dim, Math.min(ramp(t, s, 0.3), ramp(s + a.dur, t, 0.3))); continue; }
    if (a.do === "camera" || !hit(a.target)) continue;
    const e = ease(a.ease, ramp(t, s, a.dur));
    switch (a.do) {
      case "move": { const [tx, ty] = a.to ? [B(a.to)[0] - c[0], B(a.to)[1] - c[1]] : a.by ? [st.dx + a.by[0] * U, st.dy - a.by[1] * U] : [st.dx, st.dy]; st.dx = lerp(st.dx, tx, e); st.dy = lerp(st.dy, ty, e); break; }
      case "rotate": { const r = (-a.by * e * Math.PI) / 180; if (a.about) { const q = B(a.about), x = c[0] + st.dx - q[0], y = c[1] + st.dy - q[1]; st.dx = q[0] + x * Math.cos(r) - y * Math.sin(r) - c[0]; st.dy = q[1] + x * Math.sin(r) + y * Math.cos(r) - c[1]; } st.rot += r; break; }
      case "scale": st.scale = lerp(st.scale, a.to, e); break;
      case "morph": { const into = p.objects.find((q) => q.id === a.into); if (into) { st.into = into; st.m = e; st.color = mix(st.color, ink(th, into.color), e); if ("fill" in into && into.fill !== "none") { st.fill = st.fill ? mix(st.fill, ink(th, into.fill), e) : ink(th, into.fill); st.body = st.fillA ? lerp(st.body, bodyOf(into.fill), e) : bodyOf(into.fill); st.fillA = Math.max(st.fillA, e); } } break; }
      case "recolor": st.color = mix(st.color, ink(th, a.color), e); break;
      case "fill": if (a.color === "none") st.fillA *= 1 - e; else { st.body = st.fillA ? lerp(st.body, bodyOf(a.color), e) : bodyOf(a.color); st.fill = st.fill ? mix(st.fill, ink(th, a.color), e) : ink(th, a.color); st.fillA = Math.max(st.fillA, e); } break;
      case "fade": st.alpha = lerp(st.alpha, a.to, e); break;
      case "erase": st.erase = Math.max(st.erase, e); break;
      case "pulse": st.pulse = Math.sin(Math.PI * ramp(t, s, a.dur)); break;
      case "follow": st.along = { id: a.along, u: lerp(a.from, a.to, e) }; break;
      case "set-k": st.k = lerp(st.k, a.to, e); break;
      case "rewrite": st.tex = { from: cur, to: a.tex, p: e }; cur = a.tex; break;
    }
  }
  return st;
};
type Ctx = SceneCtx<BoardParams & Record<string, unknown>>;
/** Where the label of a shape is written, before the shape is moved or turned. */
const labelAt = (o: Obj): P => {
  const m = middle(o);
  switch (o.type) {
    case "dot": return [m[0] + o.r * U + 36, m[1] - 40];
    case "line": { const a = B(o.from), b = B(o.to), L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [m[0] + ((b[1] - a[1]) / L) * 46, m[1] - ((b[0] - a[0]) / L) * 46]; }
    case "brace": { const tip = outline(o)[0]![5]!, L = Math.hypot(tip[0] - m[0], tip[1] - m[1]) || 1; return [tip[0] + ((tip[0] - m[0]) / L) * 54, tip[1] + ((tip[1] - m[1]) / L) * 46]; }
    case "arc": { const a = (-(o.start + o.end) / 2) * (Math.PI / 180), r = o.r * U + 50; return [m[0] + Math.cos(a) * r, m[1] + Math.sin(a) * r]; }
    default: return m;
  }
};
/** Writing of one object, in board pixels before it is moved: a middle and a size. */
const writing = (c: Ctx, o: Obj, rewritten?: string): { x: number; y: number; w: number; h: number; text: string }[] => {
  const m = canvas(4, 4).g, [x, y] = middle(o), sized = (src: string, size: number) => { const l = layTex(m, src, size), k = Math.min(1, 940 / Math.max(1, l.w)); return { w: l.w * k, h: (l.up + l.down) * k }; }, line = (text: string, max: number, size: number) => { const f = fit(m, "BricB", text, max, size * 1.16 * 3, size, 34, 1.16); m.font = font("BricB", f.size); return { w: Math.max(...f.lines.map((l) => m.measureText(l).width)), h: f.lines.length * f.lh }; };
  switch (o.type) {
    case "math": return [{ x, y, ...sized(rewritten ?? o.tex, o.size * U), text: rewritten ?? o.tex }];
    case "text": return [{ x, y, ...line(o.text, o.width * U, o.size * U), text: o.text }];
    case "counter": return [o.from, o.to].map((v) => ({ x, y, ...sized(tally(o, v), o.size * U), text: `${o.prefix ?? ""}${o.to}${o.suffix ?? ""}` })).sort((a, b) => b.w - a.w).slice(0, 1);
    case "axes": { const O = B(o.origin), out = []; if (o.xLabel) out.push({ x: O[0] + o.right * U - 20, y: O[1] + 56, ...line(o.xLabel, 300, 52), text: o.xLabel }); if (o.yLabel) out.push({ x: O[0] + 10, y: O[1] - o.up * U - 40, ...line(o.yLabel, 400, 52), text: o.yLabel }); return out; }
    default: { const l = "label" in o && o.label; if (!l) return []; const [lx, ly] = labelAt(o); return [{ x: lx, y: ly, ...sized(l, 64), text: l }]; }
  }
};
const tally = (o: Extract<Obj, { type: "counter" }>, v: number) => `\\text{${(o.prefix ?? "").replace(/[{}\\]/g, "")}${v.toLocaleString("en-US", { minimumFractionDigits: o.decimals, maximumFractionDigits: o.decimals })}${(o.suffix ?? "").replace(/[{}\\]/g, "").replace(/^(?=\p{L}{3})/u, " ")}}`;
const overlap = (a: Box, b: Box, pad = 0) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > -pad && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > -pad;
const targets = (s: any, o: Obj) => o.id !== undefined && [s.target].flat().includes(o.id);
interface Nudge { dx: number; dy: number; k: number; /** no room for it anywhere near */ out: boolean }
/** Writing that would run into other writing moves to the nearest free spot for the whole shot, or is set smaller, and is left out if neither helps. What a script moves about itself is left alone. */
const spreads = new WeakMap<object, { dur: number; out: Nudge[] }>();
const spread = (c: Ctx): Nudge[] => { const had = spreads.get(c.params); if (had?.dur === c.dur) return had.out; const out = spreadOut(c); spreads.set(c.params, { dur: c.dur, out }); return out; };
const spreadOut = (c: Ctx): Nudge[] => {
  const p = c.params, cue = (a: any) => c.cue(a), none = (): Nudge => ({ dx: 0, dy: 0, k: 1, out: false }), out = p.objects.map(none), placed: { b: Box; a: number; z: number }[] = [];
  const all = p.objects.map((o, i) => {
    if (o.how === "hidden" && o.draw === undefined) return null; const mine: any[] = p.steps.filter((s) => targets(s, o)); let size = 1; for (const s of mine) if (s.do === "scale") size = Math.max(size, s.to);
    const gone = mine.filter((s) => s.do === "erase" || (s.do === "fade" && s.to < 0.35)).map((s: any) => cue(s.at) + s.dur * 0.5), back = mine.some((s) => s.do === "fade" && s.to >= 0.35), w = [o.type === "math" ? o.tex : undefined, ...mine.filter((s) => s.do === "rewrite").map((s: any) => s.tex as string)].map((t) => writing(c, o, t)).sort((a, b) => (b[0]?.w ?? 0) - (a[0]?.w ?? 0))[0]!;
    return w.length ? { i, o, w: w.map((q) => ({ ...q, w: q.w * size, h: q.h * size })), a: startOf(p, i, c.dur, cue), z: gone.length && !back ? Math.min(...gone) : c.dur + 9, moves: mine.some((s) => ["move", "follow", "rotate", "morph"].includes(s.do)) } : null;
  }).filter((q): q is NonNullable<typeof q> => !!q && q.z > 0);
  const box = (q: { x: number; y: number; w: number; h: number }, n: Nudge): Box => ({ x0: q.x + n.dx - (q.w * n.k) / 2, x1: q.x + n.dx + (q.w * n.k) / 2, y0: q.y + n.dy - (q.h * n.k) / 2, y1: q.y + n.dy + (q.h * n.k) / 2 });
  const marks = p.objects.flatMap((o, i) => (isText(o) || (o.how === "hidden" && o.draw === undefined) || startOf(p, i, c.dur, cue) > c.dur ? [] : outline(o).flatMap((l) => sampleN(l, 24)))), area = (q: (typeof all)[number]) => q.w.reduce((s, x) => s + x.w * x.h, 0);
  // labels belong to their shapes, so they hold their place; then the largest writing first
  for (const q of all.sort((a, b) => Number(isText(a.o)) - Number(isText(b.o)) || area(b) - area(a))) {
    if (q.moves) continue; const there = placed.filter((x) => Math.min(x.z, q.z) - Math.max(x.a, q.a) > 0.05), hits = (n: Nudge) => q.w.some((w) => there.some((x) => overlap(box(w, n), x.b, 12)));
    let n = none(); if (hits(n)) {
      let best = Infinity; for (const k of [1, 0.85, 0.7]) for (let r = 0; r <= 3.2; r += 0.2) { if (best < r + (1 - k) * 4) break; for (let a = 0; a < (r ? 16 : 1); a++) { const m: Nudge = { dx: Math.cos((a * TAU) / 16) * r * U, dy: Math.sin((a * TAU) / 16) * r * U, k, out: false }; if (hits(m)) continue; let on = 0; for (const w of q.w) { const b = box(w, m); for (const [x, y] of marks) if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) on++; } const score = r + (1 - k) * 4 + Math.min(1.2, on * 0.12); if (score < best) { best = score; n = m; } } }
      if (best === Infinity) n = { ...none(), out: true };
    }
    out[q.i] = n; if (!n.out) for (const w of q.w) placed.push({ b: box(w, n), a: q.a, z: q.z });
  }
  return out;
};
/** What the script, and the room there is, made of one object by time t. */
const stateOf = (c: Ctx, i: number, t: number) => {
  const p = c.params, o = p.objects[i]!, cue = (a: any) => c.cue(a), st = stateAt(p, i, t, cue, c.theme), m = middle(o), n = spread(c)[i]!; st.dx += n.dx; st.dy += n.dy; st.scale *= n.k; if (n.out) st.alpha = 0;
  if (st.along) { const q = p.objects.find((x) => x.id === st.along!.id), line = q && (q.type === "graph" ? curveOf(parseExpr(q.fn), q.domain[0], q.domain[1], stateAt(p, p.objects.indexOf(q), t, cue, c.theme).k, q.origin, q.scale[0], q.scale[1]).flat() : outline(q)[0]); if (line?.length) { const u = sampleN(line, 201)[Math.round(clamp(st.along.u) * 200)]!; st.dx = u[0] - m[0]; st.dy = u[1] - m[1]; } }
  return st;
};
/** All writing on the board at a moment, where it stands in board pixels; `up` eases in shortly before a piece appears, so that the camera is there in time. */
export const written = (c: Ctx, t: number) => c.params.objects.flatMap((o, i): { i: number; b: Box; up: number; on: boolean; text: string }[] => {
  if ((!isText(o) && !("label" in o && o.label) && o.type !== "axes") || (o.how === "hidden" && o.draw === undefined)) return []; const s0 = startOf(c.params, i, c.dur, (a) => c.cue(a)); if (t < s0 - 0.6) return [];
  const st = stateOf(c, i, t); if (st.into) return []; const up = ease("smooth", ramp(t, s0 - 0.6, 0.6)) * clamp(st.alpha * 2) * clamp((1 - st.erase) * 2); if (up <= 0) return []; const [mx, my] = middle(o), k = st.scale * (1 + st.pulse * 0.14), C = Math.cos(st.rot), S = Math.sin(st.rot);
  return writing(c, o, st.tex ? (st.tex.p > 0.3 ? st.tex.to : st.tex.from) : undefined).map((q) => { const dx = (q.x - mx) * k, dy = (q.y - my) * k, x = mx + st.dx + dx * C - dy * S, y = my + st.dy + dx * S + dy * C, w = (q.w * Math.abs(C) + q.h * Math.abs(S)) * k, h = (q.h * Math.abs(C) + q.w * Math.abs(S)) * k; return { i, b: { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 }, up, on: t >= s0, text: q.text }; });
});
const HW = (AREA.x1 - AREA.x0) / 2, HH = (AREA.y1 - AREA.y0) / 2;
const windowOf = (v: View): Box => ({ x0: v.x - HW / v.s, x1: v.x + HW / v.s, y0: v.y - HH / v.s, y1: v.y + HH / v.s });
const inside = (b: Box, w: Box) => (Math.max(0, Math.min(b.x1, w.x1) - Math.max(b.x0, w.x0)) * Math.max(0, Math.min(b.y1, w.y1) - Math.max(b.y0, w.y0))) / Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0));
/** Brings writing that a view would cut wholly into it, by a pan and then by pulling back. Writing mostly outside is not fetched but fades out: `seen` says how much of each object's writing shows. */
const keepWhole = (c: Ctx, v: View, t: number): { v: View; seen: Map<number, number> } => {
  const all = written(c, t), w = windowOf(v), seen = new Map<number, number>(), aimed = c.params.focus || c.params.steps.some((s) => s.do === "camera" && (s as any).auto === undefined) ? 0.6 : 0.25; if (!all.length) return { v, seen };
  const hull: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const q of all) { const k = q.up * ease("smooth", ramp(inside(q.b, w), aimed, 0.35)); if (k <= 0) continue; for (const [lo, hi] of [["x0", "x1"], ["y0", "y1"]] as const) { const a = clamp(q.b[lo], w[lo], w[hi]), z = clamp(q.b[hi], w[lo], w[hi]); hull[lo] = Math.min(hull[lo], lerp(a, q.b[lo], k)); hull[hi] = Math.max(hull[hi], lerp(z, q.b[hi], k)); } }
  let out = v; if (Number.isFinite(hull.x0)) { const s = Math.min(v.s, (2 * HW) / Math.max(1, hull.x1 - hull.x0), (2 * HH) / Math.max(1, hull.y1 - hull.y0)), pan = (f: number, half: number, lo: number, hi: number) => clamp(f, hi - half, lo + half); out = { ...v, s, x: pan(v.x, HW / s, hull.x0, hull.x1), y: pan(v.y, HH / s, hull.y0, hull.y1) }; }
  const now = windowOf(out); for (const q of all) seen.set(q.i, Math.min(seen.get(q.i) ?? 1, q.on ? ramp(inside(q.b, now), 0.9, 0.09) : 1)); return { v: out, seen };
};
/** What the picture is about at a moment. A line much longer than everything else, such as the floor of a drawing, runs out of the picture instead of making the rest small. */
export const subject = (c: Ctx, t: number): Box | null => {
  const p = c.params, cue = (a: any) => c.cue(a), long = p.objects.flatMap((o, i) => (o.type === "line" && Math.hypot(o.to[0] - o.from[0], o.to[1] - o.from[1]) > 4.4 ? [i] : [])), rest = inked(c, t, (q) => drawObjects(q as Ctx, 1, new Set(long))), lines = long.flatMap((i) => { const o = p.objects[i] as Extract<Obj, { type: "line" }>, st = stateOf(c, i, t); if (t < startOf(p, i, c.dur, cue) || (o.how === "hidden" && o.draw === undefined) || st.alpha < 0.25 || st.erase > 0.9) return []; const to = (st.into?.type === "line" && st.m > 0.5 ? st.into : o) as typeof o; return [[B(to.from), B(to.to)].map(([x, y]): P => [x + st.dx, y + st.dy])]; });
  const add = (a: Box | null, l: P[]): Box => { const b = bounds([l]), q = a ?? b; return { x0: Math.min(q.x0, b.x0 - 8), x1: Math.max(q.x1, b.x1 + 8), y0: Math.min(q.y0, b.y0 - 8), y1: Math.max(q.y1, b.y1 + 8) }; }; if (!rest) return lines.reduce<Box | null>(add, null);
  const pad = Math.max(rest.x1 - rest.x0, rest.y1 - rest.y0) * 0.03; let out: Box = rest;
  for (const [a, b] of lines as [P, P][]) {
    const k = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1, lo = (k ? rest.y0 : rest.x0) - pad, hi = (k ? rest.y1 : rest.x1) + pad, span = Math.abs(b[k] - a[k]);
    const u = (q: number) => clamp((q - a[k]) / (b[k] - a[k])), on = (q: number): P => [lerp(a[0], b[0], q), lerp(a[1], b[1], q)], part = Math.abs(u(hi) - u(lo)); out = add(out, span > (hi - lo) * 1.15 && part > 0.02 ? [on(u(lo)), on(u(hi))] : [a, b]);
  }
  return out;
};
/** The framing a board gets by itself. `keep` never goes closer than the shot before, so that sizes can be compared. */
export const fitted = (c: Ctx): View => {
  const biggest = c.memo("big", () => Math.max(0, ...c.params.objects.map((o) => (isText(o) ? (o as any).size * U : 0)))), v = viewAt(c, (t) => subject(c, t), AREA, c.t, Math.min(5, biggest ? Math.max(2.3, 290 / biggest) : 5), 4, 0.6);
  if (c.params.fit !== "keep") return v; const held = c.memo("held", () => { const q = c.prior(1); return q?.template === "stage" ? fitted({ ...q, g: c.g } as Ctx).s : Infinity; }); return { ...v, s: Math.min(v.s, held) };
};
/** The camera of a board: it frames the whole drawing by itself, and camera steps move it from there. */
const cameraOf = (c: Ctx) => {
  const p = c.params, cue = (a: any) => c.cue(a), auto = fitted(c), v = { ...auto }; let moved = 0; if (p.focus) { const [fx, fy] = B([p.focus.x, p.focus.y]); v.s = (p.fit === "none" ? Math.max(v.s, p.focus.zoom) : v.s * p.focus.zoom) * (1 + Math.min(0.1, c.t * 0.03)); v.x = fx; v.y = fy; moved = 1; }
  for (const { s, a } of p.steps.filter((x) => x.do === "camera").map((a: any) => ({ a, s: cue(a.at) })).sort((x, y) => x.s - y.s)) {
    if (c.t < s) break; const e = ease(a.ease, ramp(c.t, s, a.dur)), on = a.auto >= 0 ? middle(p.objects[a.auto]!) : null, st = on && stateOf(c, a.auto, c.t), [fx, fy] = a.auto === undefined ? B([a.x, a.y]) : on ? [on[0] + st!.dx, on[1] + st!.dy] : [auto.x, auto.y];
    v.s = Math.exp(lerp(Math.log(v.s), Math.log(p.fit === "none" && a.auto === undefined ? Math.max(auto.s, a.zoom) : auto.s * a.zoom), e)); v.x = lerp(v.x, fx, e); v.y = lerp(v.y, fy, e); moved = Math.max(moved, e);
  }
  // however a script moves the camera, the drawing stays above the captions: no zooming out to a speck, no panning into empty board
  if (moved > 0 && v.box) { const b = v.box; v.s = Math.max(v.s, lerp(v.s, auto.s * 0.92, moved)); const hold = (f: number, lo: number, hi: number, half: number) => { const a = Math.min(lo + half, hi - half), z = Math.max(lo + half, hi - half); return lerp(f, clamp(f, a, z), moved); }; v.x = hold(v.x, b.x0, b.x1, HW / v.s); v.y = hold(v.y, b.y0, b.y1, HH / v.s); }
  return v;
};
/** The view on screen at this moment: the camera, carried on from the last shot when it showed the same drawing, with all writing whole. */
export const viewOf = (c: Ctx) => {
  let v: View = cameraOf(c);
  if (c.t < 0.9) { const from = c.memo("from", () => { const q = c.prior(1); if (q?.template !== "stage") return null; const mine = new Set(c.params.objects.map(signature)); return (q.params as BoardParams).objects.some((o) => mine.has(signature(o))) ? keepWhole({ ...q, g: c.g } as Ctx, cameraOf({ ...q, g: c.g } as Ctx), q.t).v : null; }); if (from) { const e = ease("smooth", ramp(c.t, 0, 0.9)); v = { s: Math.exp(lerp(Math.log(from.s), Math.log(v.s), e)), x: lerp(from.x, v.x, e), y: lerp(from.y, v.y, e), box: v.box }; } }
  return keepWhole(c, v, c.t);
};
const signature = (o: Obj) => { const { draw: _d, dur: _u, how: _h, color: _c, id: _i, ...rest } = o as any; return JSON.stringify(rest); };
export const drawBoard = (c: Ctx) => {
  const { v, seen } = viewOf(c), low = v.box ? (AREA.y0 + AREA.y1) / 2 + (v.box.y1 - v.y) * v.s : 0; setting(c, c.params.board, 1 - ramp(low, H * 0.74, H * 0.05)); applyView(c, v, AREA); drawObjects(c, Math.max(1, v.s) ** -0.62, undefined, seen);
};
/** Marks a compass and ruler leave behind: centre crosses, extended edges, a wider swept arc. */
const construction = (g: G, o: Obj, l: P[], color: string, p: number, lw: number) => {
  if (hand.probing || p <= 0 || o.type === "prop" || o.type === "path") return; const a = clamp(p * 1.6), faint = { color, w: 2.4 * lw }; saved(g, () => {
    g.globalAlpha *= 0.42;
    if ((o.type === "circle" && o.squash > 0.95) || (o.type === "arc" && o.r > 1)) { const c = B(o.center), r = o.r * U; if (r < 60) return; chalk(g, [[c[0] - 14, c[1]], [c[0] + 14, c[1]]], faint); chalk(g, [[c[0], c[1] - 14], [c[0], c[1] + 14]], faint); const A = o.type === "arc" ? [(-o.start * Math.PI) / 180, (-o.end * Math.PI) / 180] as const : [0, TAU] as const; for (const s of [0.1, 0.38, 0.7]) chalk(g, ellipse(c[0], c[1], r + 13, r + 13, 20, lerp(A[0], A[1], s), lerp(A[0], A[1], s + 0.09)), { ...faint, p: a }); return; }
    if (["regular", "rect", "polygon"].includes(o.type) && l.length <= 9 && l.length > 3 && !("smooth" in o && o.smooth)) for (let i = 0; i < l.length - 1; i++) { const u = l[i]!, w = l[i + 1]!, L = Math.hypot(w[0] - u[0], w[1] - u[1]); if (L < 90) continue; const dx = ((w[0] - u[0]) / L) * 30, dy = ((w[1] - u[1]) / L) * 30; chalk(g, [w, [w[0] + dx, w[1] + dy]], { ...faint, p: a }); chalk(g, [u, [u[0] - dx, u[1] - dy]], { ...faint, p: a }); }
  });
};
const isText = (o: Obj) => o.type === "math" || o.type === "text" || o.type === "counter";
/** Shapes first, then everything written on top of them with a halo of board colour, so a label is never hidden behind a shape drawn later. */
const drawObjects = (c: Ctx, lw: number, skip?: Set<number>, seen?: Map<number, number>) => { objectsPass(c, lw, false, skip, seen); objectsPass(c, lw, true, skip, seen); };
/** What lies inside an empty outline: light on the outline is light on that too. */
const within = (all: Obj[], i: number) => { const o = all[i]!, ls = isText(o) || ("fill" in o && o.fill !== "none") || !["rect", "circle", "regular", "polygon", "path"].includes(o.type) ? [] : outline(o); if (!ls.length) return []; const b = bounds(ls); return all.flatMap((q, k) => { const [x, y] = middle(q); return k !== i && x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1 ? [`#${k}`] : []; }); };
/** A path of separate pieces, such as the squares of a board: each piece swells where it stands, so the pattern holds together. */
const apart = (o: Obj) => { const b = outline(o).map((l) => bounds([l])); return b.length > 1 && b.every((x, i) => b.slice(i + 1).every((y) => !overlap(x, y, 0))); };
const objectsPass = (c: Ctx, lw: number, lettered: boolean, skip?: Set<number>, seen?: Map<number, number>) => {
  const { g, t, params: p, theme: th } = c, cue = (a: any) => c.cue(a);
  p.objects.forEach((o, i) => {
    if (skip?.has(i)) return; if (lettered ? !isText(o) && !("label" in o && o.label) : isText(o)) return;
    const s0 = startOf(p, i, c.dur, cue), raw = o.how === "hidden" ? (o.draw === undefined ? 0 : ramp(t, s0, o.dur)) : ramp(t, s0, o.dur), st = stateOf(c, i, t), show = seen?.get(i) ?? 1; if (raw <= 0 || st.alpha <= 0 || st.erase >= 1) return;
    if (hand.probing && (st.dx || st.dy)) { const q = middle(o); if (Math.abs(q[0] + st.dx - 520) > 5.8 * U || Math.abs(q[1] + st.dy - 700) > 7 * U) return; } // sent off the board: the camera does not chase it
    const pr = o.how === "write" || o.how === "hidden" ? ease("smooth", raw) * (1 - st.erase) : 1 - st.erase, m = middle(o);
    saved(g, () => { hand.mute = lettered && !isText(o); try {
      g.globalAlpha = st.alpha * (1 - (hand.probing || hand.recalling ? 0 : st.dim * 0.82)) * (o.how === "fade" ? raw : 1) * (lettered ? show : 1); const pop = o.how === "pop" ? Math.max(0.01, ease("back", raw)) : o.how === "grow" ? Math.max(0.001, ease("out", raw)) : 1;
      g.translate(m[0] + st.dx, m[1] + st.dy); g.rotate(st.rot); const loose = o.type === "path" && st.pulse > 0 && apart(o), k = st.scale * pop * (1 + (loose ? 0 : st.pulse * 0.14)); g.scale(k, k); g.translate(-m[0], -m[1]);
      const w = ("width" in o && o.type !== "text" ? o.width : 8) * lw, glow = st.pulse;
      const lab = (tx: string | undefined, x: number, y: number) => { if (tx && lettered) tex(g, tx, x, y, { size: 64, th, color: o.color, halo: true, p: clamp(raw * 2 - 1) }); };
      if (st.into) { const A = outline(o), Bq = outline(st.into), n = Math.max(A.length, Bq.length), end = middle(st.into); void end; for (let q = 0; q < n; q++) chalk(g, morph(A[q % Math.max(1, A.length)] ?? [m, m], Bq[q % Math.max(1, Bq.length)] ?? [m, m], st.m), { color: st.color, w, fill: st.fill, fillAlpha: st.fillA * st.body, hatch: "hatch" in o && o.hatch }); return; }
      switch (o.type) {
        case "dot": disc(g, B(o.at), o.r * U * Math.min(1, pr * 1.4), st.color, 0.5 + glow); if (o.label) lab(o.label, ...labelAt(o)); break;
        case "line": { const a = B(o.from), b = B(o.to); if (o.arrow === "none") chalk(g, [a, b], { color: st.color, w, p: pr, dash: o.dashed, glow }); else arrow(g, a, b, { color: st.color, w, p: pr, dash: o.dashed, both: o.arrow === "both", glow }); lab(o.label, ...labelAt(o)); break; }
        case "graph": { const f = parseExpr(o.fn), ls = curveOf(f, o.domain[0], o.domain[1], st.k, o.origin, o.scale[0], o.scale[1]); if (o.under !== "none") for (const l of ls) { const y0 = B(o.origin)[1], q = l.slice(0, Math.max(2, Math.ceil(l.length * pr))); chalk(g, [...q, [q[q.length - 1]![0], y0], [q[0]![0], y0]], { color: st.color, w: 0, fill: ink(th, o.under), fillAlpha: 0.38 }); } const tot = ls.reduce((s, l) => s + lengthOf(l), 0); let left = tot * pr; for (const l of ls) { const L = lengthOf(l); chalk(g, l, { color: st.color, w, p: clamp(left / L), glow }); left -= L; } break; }
        case "axes": { const O = B(o.origin), e = pr, l = o.left * U * e, r = o.right * U * e, u = o.up * U * e, d = o.down * U * e; if (o.left + o.right > 0) arrow(g, [O[0] - l, O[1]], [O[0] + r, O[1]], { color: st.color, w: 6 * lw, p: 1 }); if (o.up + o.down > 0) arrow(g, [O[0], O[1] + d], [O[0], O[1] - u], { color: st.color, w: 6 * lw, p: 1 }); if (o.step > 0) { for (let x = -Math.floor(o.left / o.step); x <= o.right / o.step - 0.2; x++) if (x) chalk(g, [[O[0] + x * o.step * U, O[1] - 9], [O[0] + x * o.step * U, O[1] + 9]], { color: st.color, w: 4 * lw, p: clamp(e * 3 - Math.abs(x) * 0.3) }); for (let y = -Math.floor(o.down / o.step); y <= o.up / o.step - 0.2; y++) if (y) chalk(g, [[O[0] - 9, O[1] - y * o.step * U], [O[0] + 9, O[1] - y * o.step * U]], { color: st.color, w: 4 * lw, p: clamp(e * 3 - Math.abs(y) * 0.3) }); } if (o.xLabel && show > 0) words(g, o.xLabel, O[0] + o.right * U - 20, O[1] + 56, { size: 52, max: 300, color: st.color, p: raw }); if (o.yLabel && show > 0) words(g, o.yLabel, O[0] + 10, O[1] - o.up * U - 40, { size: 52, max: 400, color: st.color, p: raw }); break; }
        case "dots": { const n = Math.round(o.rows) * Math.round(o.cols); for (let r = 0, q = 0; r < Math.round(o.rows); r++) for (let cc = 0; cc < (o.triangle ? r + 1 : Math.round(o.cols)); cc++, q++) disc(g, [m[0] + (o.triangle ? cc - r / 2 : cc - (Math.round(o.cols) - 1) / 2) * o.gap * U, m[1] + (r - (Math.round(o.rows) - 1) / 2) * o.gap * U * (o.triangle ? 0.87 : 1)], o.r * U * ease("back", clamp(pr * 3 - (q / n) * 2)), st.color); break; }
        case "math": if (st.tex) { const e = st.tex.p; if (e < 1) saved(g, () => { g.globalAlpha *= 1 - clamp(e * 2.5); tex(g, st.tex!.from, m[0], m[1] - e * 40, { size: o.size * U, th, color: o.color, max: 940 }); }); tex(g, st.tex.to, m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, max: 940, p: clamp(e * 1.3 - 0.3) }); } else tex(g, o.tex, m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, p: pr, max: 940 }); break;
        case "text": words(g, o.text, m[0], m[1], { size: o.size * U, max: o.width * U, color: st.color, back: th.board!, p: pr }); break;
        case "counter": { const v = lerp(o.from, o.to, ease("out", ramp(t, s0, o.run))); tex(g, tally(o, v), m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, max: 940 }); break; }
        case "brace": { const l = outline(o)[0]!; chalk(g, l, { color: st.color, w: 6 * lw, p: pr }); lab(o.label, ...labelAt(o)); break; }
        default: { const ls = loose ? outline(o).map((l) => { const b = bounds([l]), x = (b.x0 + b.x1) / 2, y = (b.y0 + b.y1) / 2, e = 1 + st.pulse * 0.07; return l.map((q): P => [x + (q[0] - x) * e, y + (q[1] - y) * e]); }) : outline(o), n = ls.length; ls.forEach((l, q) => chalk(g, l, { color: st.color, w: o.type === "prop" ? 5 * lw : w, p: n > 1 ? clamp(pr * (1 + n * 0.25) - q * 0.25) : pr, dash: "dashed" in o && o.dashed, close: o.type !== "arc" && !(o.type === "polygon" && !o.closed), fill: st.fill || undefined, fillAlpha: st.fillA * st.body, hatch: "hatch" in o && o.hatch, glow })); if (ls[0]) construction(g, o, ls[0], st.color, pr, lw); if (o.type === "arc") lab(o.label, ...labelAt(o)); }
      }
    } finally { hand.mute = false; } });
  });
};
export const boardSounds = (c: SoundCtx<BoardParams & Record<string, unknown>>): Sfx[] => {
  const p = c.params, cue = (a: any) => c.cue(a);
  return [...p.objects.flatMap((o, i): Sfx[] => ((o.how === "hidden" || o.dur === 0) && o.draw === undefined ? [] : [{ at: startOf(p, i, c.dur, cue), id: o.how === "pop" || o.type === "dots" ? "pop" : o.type === "counter" ? "counter" : "chalk", gain: 0.7 }])), ...p.steps.map((s) => ({ at: cue(s.at), id: ({ move: "slide", morph: "slide", rotate: "slide", pulse: "ding", rewrite: "chalk", spotlight: "tap", erase: "whoosh" } as Record<string, string>)[s.do] ?? "tap", gain: 0.6 }))].slice(0, 40);
};
/** Keeps a board alive between the steps a script gives it: in on the newest thing, a light on it, back out to the whole. */
export const directBoard = (c: DirectCtx<any>): Directed[] => {
  const p = c.params, cue = (a: any) => c.cue(a), r = rng("board", c.seed, c.index); if (p.still) return [{ t: 0, params: p }];
  const extent = (o: any) => { const b = bounds(outline(o)); return isText(o) ? 3 * U : Number.isFinite(b.x0) ? Math.max(b.x1 - b.x0, b.y1 - b.y0) : 3 * U; };
  const starts = p.objects.map((o: any, i: number) => (o.how === "hidden" ? 1e9 : startOf(p, i, c.dur, cue))) as number[], own = p.steps.filter((s: any) => s.do === "camera").map((s: any) => cue(s.at)), ends = starts.map((s, i) => s + (p.objects[i].type === "counter" ? p.objects[i].run : 0)), ev = [...ends.filter((_, i) => extent(p.objects[i]) > 2.4 * U), /* a small mark is not news on its own */ ...p.steps.map((s: any) => cue(s.at))].filter((t) => t < c.dur);
  const extra: any[] = []; let near = false, turn = c.seed % 3, seen = -1;
  const pick = (t: number) => { const ok = starts.map((s, i) => ({ s, i, o: p.objects[i] })).filter((q) => q.s < t - 0.2 && q.o.type !== "axes" && !p.steps.some((s: any) => ["fade", "erase"].includes(s.do) && cue(s.at) < t + 1 && (s.target === q.o.id || s.target.includes?.(q.o.id)))).sort((a, b) => b.s - a.s || b.i - a.i); return (ok.find((q) => q.i !== seen) ?? ok[0])?.i ?? -1; };
  const list = gaps(ev, c.dur, c.words, 1.9); if (c.last && c.dur > 2.5) { const t = c.dur - 1.3; while (list.length && list[list.length - 1]! > t - 0.9) list.pop(); list.push(t); }
  list.forEach((t, k) => {
    const end = c.last && k === list.length - 1, text = end ? p.objects.findLastIndex((o: any, i: number) => (o.type === "math" || o.type === "counter") && starts[i]! < t) : -1, i = text >= 0 ? text : pick(t), at = c.abs(t), free = !own.length && !p.focus; if (i < 0) return;
    if (free && near && !end) { extra.push({ at, do: "camera", auto: -1, x: 0, y: 0, zoom: 1, dur: 0.45, ease: "smooth" }); near = false; return; }
    seen = i; const o = p.objects[i], big = extent(o) > 5.2 * U;
    // writing elsewhere on the board must not be pushed out of the picture: then it is a light, not a zoom
    const wrote = p.objects.some((x: any, j: number) => j !== i && starts[j]! < t + 1.5 && (isText(x) || x.label)); const many = starts.filter((s) => s < t).length > 2;
    if (free && !wrote && (end || turn++ % 3 !== 1 || !many)) { extra.push({ at, do: "camera", auto: i, x: 0, y: 0, zoom: big ? 1.17 : end ? 1.35 : 1.32 + r() * 0.16, dur: 0.4, ease: "smooth" }); near = true; } else if (many) extra.push({ at, do: "spotlight", target: [`#${i}`, ...within(p.objects, i)], dur: 1.5 });
    extra.push({ at, do: "pulse", target: `#${i}`, dur: 0.7 });
  });
  return [{ t: 0, params: { ...p, steps: [...p.steps, ...extra] } }];
};
/** Ids that steps point at must exist. */
export const checkIds = (v: BoardParams, c: z.RefinementCtx) => {
  const ids = new Set(v.objects.map((o) => o.id).filter(Boolean)), bad = (id: string, path: PropertyKey[]) => { if (!ids.has(id)) c.addIssue({ code: "custom", path, message: `"${id}" is not the id of an object on this board (${[...ids].join(", ") || "none have ids"})` }); };
  v.steps.forEach((s: any, i) => { for (const k of ["target", "into", "along"]) if (s[k] !== undefined) for (const id of [s[k]].flat()) bad(id, ["steps", i, k]); });
};
export type { G, Obj, optNum };

/** Layout trouble a script writer can fix: writing there is no room for, and writing that only ever shows while the camera is elsewhere. */
/** Colour words and the board colours they may stand for. */
const SPOKEN: Record<string, readonly string[]> = { dark: ["dark", "chocolate"], black: ["dark"], yellow: ["yellow"], gold: ["yellow"], golden: ["yellow"], red: ["coral"], orange: ["coral", "yellow"], blue: ["blue"], green: ["green"], pink: ["pink"], brown: ["chocolate", "wood"], white: ["chalk", "bread"], grey: ["dim"], gray: ["dim"] };
const NOUN = /^(squares?|tiles?|circles?|dots?|discs?|balls?|beads?|lines?|curves?|arcs?|triangles?|rectangles?|hexagons?|shapes?|pieces?|blocks?|bars?|cells?|corners?|ones?)$/, IS = /^(is|are|was|were|both)$/;
/** The names of the colours an object shows at a moment; no name for its fill when it has none. */
const shownAt = (c: Ctx, i: number, t: number) => {
  const p = c.params, o = p.objects[i]!; let fill: string = "fill" in o ? o.fill : "none", line: string = o.color;
  for (const { s, a } of p.steps.map((a: any) => ({ a, s: c.cue(a.at) })).sort((x, y) => x.s - y.s)) { if (t < s + a.dur * 0.5) continue; const into = a.do === "morph" && o.id === a.target ? (p.objects.find((q) => q.id === a.into) as any) : null; if (into) { line = into.color; if (into.fill && into.fill !== "none") fill = into.fill; } else if (targets(a, o)) { if (a.do === "fill") fill = a.color; else if (a.do === "recolor") line = a.color; } }
  return { fill, line };
};
/** Colour words that the picture contradicts, reported only where the words clearly describe what is drawn. */
const miscoloured = (c: Ctx): string[] => {
  const p = c.params, out = new Map<string, string>(), plain = c.words.map((w) => w.text.toLowerCase().replace(/[^a-z']/g, "")), cue = (a: any) => c.cue(a);
  c.words.forEach((w, k) => {
    const said = plain[k]!, may = SPOKEN[said], before = plain[k - 1] ?? "", after = plain[k + 1] ?? ""; if (!may || w.start < 0 || w.start > c.dur || out.has(said)) return;
    if (!NOUN.test(after) && !IS.test(before) && !SPOKEN[before] && !SPOKEN[after]) return; if (SPOKEN[after] && !/[,.;:]$/.test(w.text)) return; // "dark blue"
    if (plain.slice(Math.max(0, k - 3), k).some((q) => /^(not|never|no|without|if|imagine)$|n't$/.test(q))) return;
    const looks = [0, 0.5, 1.2].map((d) => Math.min(c.dur, w.start + d)), there = p.objects.map((o, i) => ({ o, i })).filter(({ i, o }) => !isText(o) && o.type !== "prop" && looks.some((t) => { const st = stateOf(c, i, t); return !(o.how === "hidden" && o.draw === undefined) && t >= startOf(p, i, c.dur, cue) && st.alpha > 0.2 && st.erase < 0.8; })), deep = said === "dark" || said === "black";
    const fits = (i: number) => looks.some((t) => { const q = shownAt(c, i, t); return may.includes(q.fill) || (!deep && may.includes(q.line)); }), solid = (i: number) => shownAt(c, i, looks[2]!).fill !== "none", tell = (i: number) => !fits(i) && (!deep || solid(i));
    const named = there.filter(({ o, i }) => o.id?.toLowerCase().split(/[^a-z]+/).includes(said) && tell(i)), shown = IS.test(before) ? there.filter(({ o, i }) => tell(i) && p.steps.some((s: any) => ["pulse", "spotlight"].includes(s.do) && targets(s, o) && Math.min(Math.abs(cue(s.at) - w.start), Math.abs(cue(s.at) - c.words[k - 1]!.start)) < 0.04)) : [];
    const any = there.some(({ i }) => fits(i)) || p.objects.some((o) => isText(o) && may.includes(o.color)), wrong = named[0] ?? (shown.length && !there.some(({ o, i }) => fits(i) && p.steps.some((s: any) => s.do !== "camera" && targets(s, o) && Math.abs(cue(s.at) - w.start) < 0.4)) ? shown[0] : undefined) ?? (any ? undefined : there.find(({ i }) => tell(i) && solid(i)));
    if (!wrong) return; const q = shownAt(c, wrong.i, looks[2]!);
    out.set(said, `the narration says "${[before, said, after].filter(Boolean).join(" ")}" but ${wrong.o.type} "${wrong.o.id ?? wrong.o.type}" is ${q.fill !== "none" ? `filled ${q.fill}${q.fill === "dim" ? " (a pale grey)" : ""}` : `drawn in ${q.line}`}; give it ${deep ? `fill ${may.map((m) => `"${m}"`).join(" or ")}` : may.map((m) => `"${m}"`).join(" or ")}, or change the word`);
  });
  return [...out.values()];
};
export const checkBoard = (c: Ctx): string[] => {
  const p = c.params, out: string[] = [], n = 8, hid = new Map<number, number>(), life = new Map<number, number>(), clash = new Map<string, number>(), name = (o: any) => `${o.type} "${o.id ?? o.text ?? o.tex ?? o.label ?? o.type}"`, left = spread(c);
  p.objects.forEach((o, i) => { if (left[i]!.out) out.push(`there is no room for ${name(o)} beside the other writing; shorten it, move it, or fade the other writing out first`); });
  for (let k = 1; k <= n; k++) {
    const at = { ...c, t: (k / n) * c.dur }, { seen } = viewOf(at), up = written(at, at.t).filter((q) => q.on && q.up > 0.9);
    for (const q of up) { life.set(q.i, (life.get(q.i) ?? 0) + 1); if ((seen.get(q.i) ?? 1) < 0.5) hid.set(q.i, (hid.get(q.i) ?? 0) + 1); }
    up.forEach((a, x) => up.slice(x + 1).forEach((b) => { const ov = Math.max(0, Math.min(a.b.x1, b.b.x1) - Math.max(a.b.x0, b.b.x0)) * Math.max(0, Math.min(a.b.y1, b.b.y1) - Math.max(a.b.y0, b.b.y0)); if (a.i !== b.i && ov / Math.max(1, Math.min((a.b.x1 - a.b.x0) * (a.b.y1 - a.b.y0), (b.b.x1 - b.b.x0) * (b.b.y1 - b.b.y0))) > 0.35) clash.set(`${a.i},${b.i}`, (clash.get(`${a.i},${b.i}`) ?? 0) + 1); }));
  }
  for (const [i, k] of hid) if (k >= 2 && k >= life.get(i)! * 0.8 && !(c.cue("@0") < -0.01 && startOf(p, i, c.dur, (a) => c.cue(a)) <= 0.05 /* it was seen in the shot before */)) out.push(`${name(p.objects[i])} is out of the picture for the whole shot; aim the camera or focus nearer to it, use a smaller zoom, or leave it out`);
  for (const [key, k] of clash) if (k >= 2) { const [a, b] = key.split(",").map((q) => p.objects[+q]!) as [Obj, Obj]; out.push(`${name(a)} and ${name(b)} are written on top of each other; move one at least ${(((("size" in a ? a.size : 1) + ("size" in b ? b.size : 1)) as number) * 0.6).toFixed(1)} units up or down, or fade the first out before the second appears`); }
  return [...out, ...miscoloured(c)];
};
