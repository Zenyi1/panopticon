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
import { applyView, AREA, arrow, B, chalk, colorOf, COLORS, disc, hand, ink, lengthOf, PAIR, setting, tex, texStr, U, viewAt, words, type Color } from "./draw.ts";

export const fnStr = z.string().min(1).max(100).superRefine((s, c) => { try { parseExpr(s); } catch (e) { c.addIssue({ code: "custom", message: `is not usable: ${(e as Error).message}` }); } });
const base = (color: Color = "chalk") => ({ id: optText(24), color: colorOf(color), draw: optAt, dur: num(0, 12, 0.9), how: one(["write", "fade", "pop", "grow", "hidden"], "write") });
const shape = { fill: one(["none", ...COLORS], "none"), hatch: z.boolean().default(false), dashed: z.boolean().default(false), width: num(0, 20, 8) };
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
  step("recolor", { target: who, color: one(COLORS), dur }), step("fill", { target: who, color: one(["none", ...COLORS]), dur }), step("fade", { target: who, to: num(0, 1, 0), dur }), step("erase", { target: who, dur }),
  step("pulse", { target: who, dur }), step("spotlight", { target: who, dur: num(0, 30, 2) }), step("follow", { target: text(24), along: text(24), from: num(0, 1, 0), to: num(0, 1, 1), dur, ease: eased }),
  step("set-k", { target: text(24), to: reqNum(-100, 100), dur, ease: eased }), step("rewrite", { target: text(24), tex: texStr(), dur }), step("camera", { x: num(-8, 8, 0), y: num(-10, 8, 0), zoom: num(0.3, 8, 1), dur: num(0, 20, 1.4), ease: eased }),
]));
export const boardSchema = { objects: list(ObjectSchema, 40, 1), steps: list(StepSchema, 40), board: one(["plain", "grid", "dots"], "plain"), fit: one(["auto", "none"], "auto"), focus: z.strictObject({ x: num(-8, 8, 0), y: num(-10, 8, 0), zoom: num(1, 5, 1.6) }).optional() };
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
    case "path": { const c = B(o.center), s = (o.size * U) / 100; return parseSvgPath(o.d).map((l) => l.map(([x, y]): P => [c[0] + (x - 50) * s, c[1] + (y - 50) * s])); }
    case "prop": { const c = B(o.center), s = (o.size * U) / 100; return propOf(o.prop).parts.flatMap((q) => q.lines).map((l) => l.map(([x, y]): P => [c[0] + (x - 50) * s, c[1] + (y - 50) * s])); }
    case "brace": { const a = B(o.from), b = B(o.to), dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L, s = o.flip ? -1 : 1, nx = uy * s, ny = -ux * s, h = 26, q = (u: number, v: number): P => [a[0] + ux * u + nx * v, a[1] + uy * u + ny * v]; return [[q(0, 0), q(4, h * 0.6), q(18, h), q(L / 2 - 18, h), q(L / 2 - 4, h * 1.3), q(L / 2, h * 1.9), q(L / 2 + 4, h * 1.3), q(L / 2 + 18, h), q(L - 18, h), q(L - 4, h * 0.6), q(L, 0)]]; }
    default: return [];
  }
};
const middle = (o: Obj): P => { switch (o.type) { case "dot": case "math": case "text": case "counter": return B(o.at); case "regular": case "circle": case "rect": case "arc": case "path": case "prop": case "dots": return B(o.center); case "line": case "brace": return B([(o.from[0] + o.to[0]) / 2, (o.from[1] + o.to[1]) / 2]); case "graph": case "axes": return B(o.origin); case "polygon": { const b = bounds([o.points.map(B)]); return [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; } } };

export const startOf = (p: BoardParams, i: number, dur: number, cue: (a: any) => number) => { const o = p.objects[i]!; const cut = cue("@0"); return o.draw === undefined ? cut < -0.01 && !(p as any).fresh?.includes("objects") ? cut + i * 0.02 : Math.min(dur * 0.6, i * 0.22) : cue(o.draw); };
/** Everything a script did to one object by time t. */
const stateAt = (p: BoardParams, i: number, t: number, cue: (a: any) => number, th: Theme) => {
  const o = p.objects[i]!, st = { dx: 0, dy: 0, rot: 0, scale: 1, alpha: 1, erase: 0, pulse: 0, dim: 0, color: ink(th, o.color), fill: "fill" in o && o.fill !== "none" ? ink(th, o.fill) : "", fillA: "fill" in o && o.fill !== "none" ? 1 : 0, k: o.type === "graph" ? o.k : 1, into: null as Obj | null, m: 0, along: null as { id: string; u: number } | null, tex: null as { from: string; to: string; p: number } | null };
  const id = o.id, hit = (w: string | string[]) => w === `#${i}` || id !== undefined && (Array.isArray(w) ? w.includes(id) : w === id), c = middle(o);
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
      case "morph": { const into = p.objects.find((q) => q.id === a.into); if (into) { st.into = into; st.m = e; st.color = mix(st.color, ink(th, into.color), e); if ("fill" in into && into.fill !== "none") { st.fill = st.fill ? mix(st.fill, ink(th, into.fill), e) : ink(th, into.fill); st.fillA = Math.max(st.fillA, e); } } break; }
      case "recolor": st.color = mix(st.color, ink(th, a.color), e); break;
      case "fill": if (a.color === "none") st.fillA *= 1 - e; else { st.fill = st.fill ? mix(st.fill, ink(th, a.color), e) : ink(th, a.color); st.fillA = Math.max(st.fillA, e); } break;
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
/** The camera of a board: it frames the whole drawing by itself, and camera steps move it from there. */
const cameraOf = (c: Ctx) => {
  const p = c.params, cue = (a: any) => c.cue(a), auto = viewAt(c, (q) => drawObjects(q, 1), AREA, c.t), v = p.fit === "none" ? { ...auto, s: 1, x: B([0, 0])[0], y: B([0, 0])[1] } : { ...auto }; let moved = 0; if (p.focus) { const [fx, fy] = B([p.focus.x, p.focus.y]); v.s *= p.focus.zoom * (1 + Math.min(0.1, c.t * 0.03)); v.x = fx; v.y = fy; moved = 1; }
  for (const { s, a } of p.steps.filter((x) => x.do === "camera").map((a: any) => ({ a, s: cue(a.at) })).sort((x, y) => x.s - y.s)) { if (c.t < s) break; const e = ease(a.ease, ramp(c.t, s, a.dur)), [fx, fy] = B([a.x, a.y]);
    if (a.auto !== undefined) { const on = a.auto >= 0 ? middle(p.objects[a.auto]!) : null, st = on && stateAt(p, a.auto, c.t, cue, c.theme); v.s = Math.exp(lerp(Math.log(v.s), Math.log(auto.s * a.zoom), e)); v.x = lerp(v.x, on ? on[0] + st!.dx : auto.x, e); v.y = lerp(v.y, on ? on[1] + st!.dy : auto.y, e); moved = Math.max(moved, e); continue; } v.s = Math.exp(lerp(Math.log(v.s), Math.log(Math.max(1, v.s * 0.8) * a.zoom), e)); v.x = lerp(v.x, fx, e); v.y = lerp(v.y, fy, e); moved = Math.max(moved, e); }
  // however a script moves the camera, the drawing stays above the captions: no zooming out to a speck, no panning into empty board
  if (moved > 0 && v.box) { const b = v.box, w = b.x1 - b.x0, h = b.y1 - b.y0, aw = AREA.x1 - AREA.x0, ah = AREA.y1 - AREA.y0; v.s = Math.max(v.s, lerp(v.s, Math.min(aw / w, ah / h) * 0.7, moved)); const hold = (f: number, lo: number, hi: number, half: number) => { const a = Math.min(lo + half, hi - half), z = Math.max(lo + half, hi - half); return lerp(f, clamp(f, a, z), moved); }; v.x = hold(v.x, b.x0, b.x1, aw / v.s / 2); v.y = hold(v.y, b.y0, b.y1, ah / v.s / 2); }
  return v;
};
const signature = (o: Obj) => { const { draw: _d, dur: _u, how: _h, color: _c, id: _i, ...rest } = o as any; return JSON.stringify(rest); };
export const drawBoard = (c: Ctx) => {
  setting(c, c.params.board); let v = cameraOf(c);
  // the same drawing carried on from the last shot: start from where the camera was
  if (c.t < 1.1) { const from = c.memo("from", () => { const q = c.prior(1); if (q?.template !== "stage") return null; const mine = new Set(c.params.objects.map(signature)); return (q.params as BoardParams).objects.some((o) => mine.has(signature(o))) ? cameraOf({ ...q, g: c.g } as Ctx) : null; }); if (from) { const e = ease("smooth", ramp(c.t, 0, 1.1)); v = { s: Math.exp(lerp(Math.log(from.s), Math.log(v.s), e)), x: lerp(from.x, v.x, e), y: lerp(from.y, v.y, e) }; } }
  applyView(c, v, AREA); drawObjects(c, 1 / Math.sqrt(Math.max(1, v.s)));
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
const drawObjects = (c: Ctx, lw: number) => { objectsPass(c, lw, false); objectsPass(c, lw, true); };
const objectsPass = (c: Ctx, lw: number, writing: boolean) => {
  const { g, t, params: p, theme: th } = c, cue = (a: any) => c.cue(a);
  p.objects.forEach((o, i) => {
    if (writing ? !isText(o) && !("label" in o && o.label) : isText(o)) return;
    const s0 = startOf(p, i, c.dur, cue), raw = o.how === "hidden" ? (o.draw === undefined ? 0 : ramp(t, s0, o.dur)) : ramp(t, s0, o.dur), st = stateAt(p, i, t, cue, th); if (raw <= 0 || st.alpha <= 0 || st.erase >= 1) return;
    if (hand.probing && (st.dx || st.dy)) { const q = middle(o); if (Math.abs(q[0] + st.dx - 520) > 5.8 * U || Math.abs(q[1] + st.dy - 700) > 7 * U) return; } // sent off the board: the camera does not chase it
    const pr = o.how === "write" || o.how === "hidden" ? ease("smooth", raw) * (1 - st.erase) : 1 - st.erase, m = middle(o);
    saved(g, () => { hand.mute = writing && !isText(o); try {
      g.globalAlpha = st.alpha * (1 - st.dim * 0.82) * (o.how === "fade" ? raw : 1); const pop = o.how === "pop" ? Math.max(0.01, ease("back", raw)) : o.how === "grow" ? Math.max(0.001, ease("out", raw)) : 1;
      if (st.along) { const q = p.objects.find((x) => x.id === st.along!.id), line = q && (q.type === "graph" ? curveOf(parseExpr(q.fn), q.domain[0], q.domain[1], stateAt(p, p.objects.indexOf(q), t, cue, th).k, q.origin, q.scale[0], q.scale[1]).flat() : outline(q)[0]); if (line?.length) { const u = sampleN(line, 201)[Math.round(clamp(st.along.u) * 200)]!; st.dx = u[0] - m[0]; st.dy = u[1] - m[1]; } }
      g.translate(m[0] + st.dx, m[1] + st.dy); g.rotate(st.rot); const k = st.scale * pop * (1 + st.pulse * 0.14); g.scale(k, k); g.translate(-m[0], -m[1]);
      const w = ("width" in o && o.type !== "text" ? o.width : 8) * lw, glow = st.pulse;
      const lab = (tx: string | undefined, x: number, y: number) => { if (tx && writing) tex(g, tx, x, y, { size: 64, th, color: o.color, halo: true, p: clamp(raw * 2 - 1) }); };
      if (st.into) { const A = outline(o), Bq = outline(st.into), n = Math.max(A.length, Bq.length), end = middle(st.into); void end; for (let q = 0; q < n; q++) chalk(g, morph(A[q % Math.max(1, A.length)] ?? [m, m], Bq[q % Math.max(1, Bq.length)] ?? [m, m], st.m), { color: st.color, w, fill: st.fill, fillAlpha: st.fillA * 0.5, hatch: "hatch" in o && o.hatch }); return; }
      switch (o.type) {
        case "dot": disc(g, B(o.at), o.r * U * Math.min(1, pr * 1.4), st.color, 0.5 + glow); if (o.label) lab(o.label, B(o.at)[0] + o.r * U + 36, B(o.at)[1] - 40); break;
        case "line": { const a = B(o.from), b = B(o.to); if (o.arrow === "none") chalk(g, [a, b], { color: st.color, w, p: pr, dash: o.dashed, glow }); else arrow(g, a, b, { color: st.color, w, p: pr, dash: o.dashed, both: o.arrow === "both", glow }); const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; lab(o.label, m[0] + ((b[1] - a[1]) / L) * 46, m[1] - ((b[0] - a[0]) / L) * 46); break; }
        case "graph": { const f = parseExpr(o.fn), ls = curveOf(f, o.domain[0], o.domain[1], st.k, o.origin, o.scale[0], o.scale[1]); if (o.under !== "none") for (const l of ls) { const y0 = B(o.origin)[1], q = l.slice(0, Math.max(2, Math.ceil(l.length * pr))); chalk(g, [...q, [q[q.length - 1]![0], y0], [q[0]![0], y0]], { color: st.color, w: 0, fill: ink(th, o.under), fillAlpha: 0.38 }); } const tot = ls.reduce((s, l) => s + lengthOf(l), 0); let left = tot * pr; for (const l of ls) { const L = lengthOf(l); chalk(g, l, { color: st.color, w, p: clamp(left / L), glow }); left -= L; } break; }
        case "axes": { const O = B(o.origin), e = pr, l = o.left * U * e, r = o.right * U * e, u = o.up * U * e, d = o.down * U * e; if (o.left + o.right > 0) arrow(g, [O[0] - l, O[1]], [O[0] + r, O[1]], { color: st.color, w: 6 * lw, p: 1 }); if (o.up + o.down > 0) arrow(g, [O[0], O[1] + d], [O[0], O[1] - u], { color: st.color, w: 6 * lw, p: 1 }); if (o.step > 0) { for (let x = -Math.floor(o.left / o.step); x <= o.right / o.step - 0.2; x++) if (x) chalk(g, [[O[0] + x * o.step * U, O[1] - 9], [O[0] + x * o.step * U, O[1] + 9]], { color: st.color, w: 4 * lw, p: clamp(e * 3 - Math.abs(x) * 0.3) }); for (let y = -Math.floor(o.down / o.step); y <= o.up / o.step - 0.2; y++) if (y) chalk(g, [[O[0] - 9, O[1] - y * o.step * U], [O[0] + 9, O[1] - y * o.step * U]], { color: st.color, w: 4 * lw, p: clamp(e * 3 - Math.abs(y) * 0.3) }); } if (o.xLabel) words(g, o.xLabel, O[0] + o.right * U - 20, O[1] + 56, { size: 52, max: 300, color: st.color, p: raw }); if (o.yLabel) words(g, o.yLabel, O[0] + 10, O[1] - o.up * U - 40, { size: 52, max: 400, color: st.color, p: raw }); break; }
        case "dots": { const n = Math.round(o.rows) * Math.round(o.cols); for (let r = 0, q = 0; r < Math.round(o.rows); r++) for (let cc = 0; cc < (o.triangle ? r + 1 : Math.round(o.cols)); cc++, q++) disc(g, [m[0] + (o.triangle ? cc - r / 2 : cc - (Math.round(o.cols) - 1) / 2) * o.gap * U, m[1] + (r - (Math.round(o.rows) - 1) / 2) * o.gap * U * (o.triangle ? 0.87 : 1)], o.r * U * ease("back", clamp(pr * 3 - (q / n) * 2)), st.color); break; }
        case "math": if (st.tex) { const e = st.tex.p; if (e < 1) saved(g, () => { g.globalAlpha *= 1 - clamp(e * 2.5); tex(g, st.tex!.from, m[0], m[1] - e * 40, { size: o.size * U, th, color: o.color, max: 940 }); }); tex(g, st.tex.to, m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, max: 940, p: clamp(e * 1.3 - 0.3) }); } else tex(g, o.tex, m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, p: pr, max: 940 }); break;
        case "text": words(g, o.text, m[0], m[1], { size: o.size * U, max: o.width * U, color: st.color, back: th.board!, p: pr }); break;
        case "counter": { const v = lerp(o.from, o.to, ease("out", ramp(t, s0, o.run))); tex(g, `\\text{${(o.prefix ?? "").replace(/[{}\\]/g, "")}${v.toLocaleString("en-US", { minimumFractionDigits: o.decimals, maximumFractionDigits: o.decimals })}${(o.suffix ?? "").replace(/[{}\\]/g, "")}}`, m[0], m[1], { size: o.size * U, th, color: o.color, halo: true, max: 940 }); break; }
        case "brace": { const l = outline(o)[0]!; chalk(g, l, { color: st.color, w: 6 * lw, p: pr }); const tip = l[5]!, L = Math.hypot(tip[0] - m[0], tip[1] - m[1]) || 1; lab(o.label, tip[0] + ((tip[0] - m[0]) / L) * 54, tip[1] + ((tip[1] - m[1]) / L) * 46); break; }
        default: { const ls = outline(o), n = ls.length; ls.forEach((l, q) => chalk(g, l, { color: st.color, w: o.type === "prop" ? 5 * lw : w, p: n > 1 ? clamp(pr * (1 + n * 0.25) - q * 0.25) : pr, dash: "dashed" in o && o.dashed, close: o.type !== "arc" && !(o.type === "polygon" && !o.closed), fill: st.fill || undefined, fillAlpha: st.fillA * 0.5, hatch: "hatch" in o && o.hatch, glow })); if (ls[0]) construction(g, o, ls[0], st.color, pr, lw); if (o.type === "arc") { const a = (-(o.start + o.end) / 2) * (Math.PI / 180), r = o.r * U + 50; lab(o.label, m[0] + Math.cos(a) * r, m[1] + Math.sin(a) * r); } }
      }
    } finally { hand.mute = false; } });
  });
};
export const boardSounds = (c: SoundCtx<BoardParams & Record<string, unknown>>): Sfx[] => {
  const p = c.params, cue = (a: any) => c.cue(a);
  return [...p.objects.flatMap((o, i): Sfx[] => (o.how === "hidden" && o.draw === undefined ? [] : [{ at: startOf(p, i, c.dur, cue), id: o.how === "pop" || o.type === "dots" ? "pop" : o.type === "counter" ? "counter" : "chalk", gain: 0.7 }])), ...p.steps.map((s) => ({ at: cue(s.at), id: ({ move: "slide", morph: "slide", rotate: "slide", pulse: "ding", rewrite: "chalk", spotlight: "tap", erase: "whoosh" } as Record<string, string>)[s.do] ?? "tap", gain: 0.6 }))].slice(0, 40);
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
    if (free && !wrote && (end || turn++ % 3 !== 1 || !many)) { extra.push({ at, do: "camera", auto: i, x: 0, y: 0, zoom: big ? 1.17 : end ? 1.35 : 1.32 + r() * 0.16, dur: 0.4, ease: "smooth" }); near = true; } else if (many) extra.push({ at, do: "spotlight", target: `#${i}`, dur: 1.5 });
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

/** Layout trouble a script writer can fix: writing that a camera move cuts off, and writing on top of other writing. */
export const checkBoard = (c: Ctx): string[] => {
  const p = c.params, cue = (a: any) => c.cue(a), out: string[] = [], n = 8, cut = new Map<number, number>(), life = new Map<number, number>(), clash = new Map<string, number>();
  const name = (o: any) => `${o.type} "${o.id ?? o.text ?? o.tex ?? o.type}"`, m = canvas(4, 4).g;
  for (let k = 1; k <= n; k++) {
    const t = Math.min(c.dur, (k / n) * c.dur), at = { ...c, t }, v = cameraOf(at), boxes: { i: number; x0: number; x1: number; y0: number; y1: number }[] = [];
    p.objects.forEach((o, i) => {
      const s0 = startOf(p, i, c.dur, cue); if (t < s0 + 0.2 || (o.how === "hidden" && o.draw === undefined)) return; const st = stateAt(p, i, t, cue, c.theme); if (st.alpha < 0.3 || st.erase > 0.5) return;
      if (!isText(o)) { if (p.fit !== "none") return; const q = middle(o), y = (AREA.y0 + AREA.y1) / 2 + (q[1] + st.dy - v.y) * v.s, x = 520 + (q[0] + st.dx - v.x) * v.s; life.set(i, (life.get(i) ?? 0) + 1); if (x < 0 || x > W || y < 0 || y > H * 0.655) cut.set(i, (cut.get(i) ?? 0) + 1); return; }
      const size = (o as any).size * U; let w = 0, h = size; if (o.type === "math") { const l = layTex(m, st.tex?.to ?? o.tex, size); w = Math.min(940, l.w); h = (l.up + l.down) * (w / Math.max(1, l.w)); } else if (o.type === "text") { const f = fit(m, "BricB", o.text, o.width * U, size * 3.5, size, 34, 1.16); m.font = font("BricB", f.size); w = Math.max(...f.lines.map((l) => m.measureText(l).width)); h = f.lines.length * f.lh; } else w = size * 0.6 * Math.max(2, String(Math.round(o.to)).length + (o.prefix ?? "").length + (o.suffix ?? "").length);
      const q = middle(o), x = 520 + (q[0] + st.dx - v.x) * v.s, y = (AREA.y0 + AREA.y1) / 2 + (q[1] + st.dy - v.y) * v.s, hw = (w * st.scale * v.s) / 2, hh = (h * st.scale * v.s) / 2; boxes.push({ i, x0: x - hw, x1: x + hw, y0: y - hh, y1: y + hh });
      life.set(i, (life.get(i) ?? 0) + 1); const seen = (Math.max(0, Math.min(W, x + hw) - Math.max(0, x - hw)) * Math.max(0, Math.min(H * 0.655, y + hh) - Math.max(0, y - hh))) / Math.max(1, 4 * hw * hh); if (seen < 0.8) cut.set(i, (cut.get(i) ?? 0) + 1);
    });
    for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) { const A = boxes[a]!, Q = boxes[b]!, ov = Math.max(0, Math.min(A.x1, Q.x1) - Math.max(A.x0, Q.x0)) * Math.max(0, Math.min(A.y1, Q.y1) - Math.max(A.y0, Q.y0)); if (ov / Math.max(1, Math.min((A.x1 - A.x0) * (A.y1 - A.y0), (Q.x1 - Q.x0) * (Q.y1 - Q.y0))) > 0.35) { const key = `${A.i},${Q.i}`; clash.set(key, (clash.get(key) ?? 0) + 1); } }
  }
  for (const [i, k] of cut) if (k >= 2 && k / life.get(i)! > 0.3) { const o = p.objects[i]!, cam = p.steps.some((s) => s.do === "camera"); out.push(`${name(o)} is cut off or under the captions for part of the shot; ${cam ? "use a smaller camera zoom, aim the camera nearer to it, or fade it out before the camera moves" : p.fit === "none" ? 'leave out fit: "none", or place it inside x -4.6..4.4, y -4..5' : "move it closer to the rest of the drawing"}`); }
  for (const [key, k] of clash) if (k >= 2) { const [a, b] = key.split(",").map((q) => p.objects[+q]!) as [Obj, Obj]; out.push(`${name(a)} and ${name(b)} are written on top of each other; move one at least ${(((("size" in a ? a.size : 1) + ("size" in b ? b.size : 1)) as number) * 0.6).toFixed(1)} units up or down, or fade the first out before the second appears`); }
  return out;
};
