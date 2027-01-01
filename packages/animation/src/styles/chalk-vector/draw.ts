import { z } from "zod";
import { canvas, fit, font, lettering, saved, trace, H, W, type Canvas, type G } from "../../engine/canvas.ts";
import { clamp, ease, mix, noise, ramp, rng, TAU, type P } from "../../engine/math.ts";
import { bounds, lengthOf, partial } from "../../engine/paths.ts";
import { propOf } from "../../engine/props.ts";
import { one } from "../../engine/schema.ts";
import type { SceneCtx, Theme } from "../../engine/style.ts";
import { drawGlyph, layTex, parseTex, type Laid } from "../../engine/tex.ts";

/** Board coordinates: 0,0 is the middle of the picture area, x right, y UP, one unit = 94 px. Visible: x -5..5, y -5.2..5.4. */
export const U = 94, OX = 520, OY = 700;
export const B = (p: readonly [number, number] | P): P => [OX + p[0] * U, OY - p[1] * U];
export const COLORS = ["chalk", "yellow", "coral", "blue", "green", "pink", "dim"] as const;
export type Color = (typeof COLORS)[number];
/** Colours of real things. They are painted solid, and only as fills: most are too dark to write with on the board. */
export const SOLIDS = ["chocolate", "wood", "bread", "dark"] as const;
export const FILLS = ["none", ...COLORS, ...SOLIDS] as const;
/** How thickly a fill colour is laid on. */
export const bodyOf = (c: string) => ((SOLIDS as readonly string[]).includes(c) ? 0.84 : 0.5);
export const ink = (th: Theme, c: string): string => (c === "dim" ? mix(th.board!, th.chalk!, 0.68) : (th[c] ?? th.chalk!));
export const colorOf = (def: Color) => one(COLORS, def);
export const PAIR = z.tuple([z.number().min(-60).max(60), z.number().min(-60).max(60)]);
export const texStr = (max = 120) => z.string().trim().min(1).max(max).superRefine((s, c) => { try { parseTex(s); } catch (e) { c.addIssue({ code: "custom", message: `is not usable maths: ${(e as Error).message}` }); } });

export interface Stroke { color: string; w?: number; p?: number; dash?: boolean; fill?: string; fillAlpha?: number; hatch?: boolean; close?: boolean; glow?: number }
/** What the hand is doing right now: the clock drives the slow boil of the lines; while a drawing is being measured it leaves out dust and glow. */
export const hand = { t: 0, probing: false, recalling: false, mute: false };
const FAT = 1.4;
/** A line as a steady hand draws it: about a pixel off true, re-drawn four times a second. */
const wobble = (pts: P[], w: number): P[] => {
  if (hand.probing || w < 5) return pts; const k = Math.floor(hand.t * 4), out: P[] = [];
  for (let i = 0; i < pts.length; i++) { const a = pts[i]!, b = pts[i + 1]; const n = b ? Math.min(12, Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 70))) : 1; for (let j = 0; j < n; j++) { const x = b ? a[0] + ((b[0] - a[0]) * j) / n : a[0], y = b ? a[1] + ((b[1] - a[1]) * j) / n : a[1]; out.push([x + noise(x * 0.013 + y * 0.017, k % 7) * 1.1, y + noise(x * 0.015 - y * 0.012, 20 + (k % 7)) * 1.1]); } }
  return out;
};
/** A chalk line, drawn to `p` of its length, with an optional shaded or hatched fill. */
export const chalk = (g: G, pts: P[], o: Stroke) => {
  const p = o.p ?? 1; if (hand.mute || p <= 0 || pts.length < 2) return; const w = (o.w ?? 7) * FAT;
  if (o.fill && (o.fillAlpha ?? 0.3) > 0) saved(g, () => {
    trace(g, pts, true); const a = Math.min(1, (o.fillAlpha ?? 0.3) * 1.2) * clamp(p * 2 - 1), b = bounds([pts]), gap = o.hatch ? 24 : 17, solid = a > 0.9;
    if (!o.hatch) { g.save(); g.globalAlpha *= a; g.fillStyle = o.fill!; g.fill(); g.restore(); }
    if ((o.hatch || (b.w > 90 && b.h > 90)) && !hand.probing) { g.clip(); g.strokeStyle = solid && !o.hatch ? mix(o.fill!, "#ffe2b8", 0.16) : o.fill!; g.globalAlpha *= solid && !o.hatch ? 0.5 : clamp(a * (o.hatch ? 2.2 : 0.75)); g.lineWidth = o.hatch ? 7 : 9; g.beginPath(); for (let d = -b.h, i = 0; d < b.w; d += gap, i++) { const j = noise(i * 0.9, Math.floor(hand.t * 4) % 5) * 5; g.moveTo(b.x0 + d + j, b.y1); g.lineTo(b.x0 + d + b.h - j, b.y0); } g.stroke(); }
  });
  if (w <= 0) return;
  const q = partial(wobble(pts, w), p), shut = p >= 1 && !!o.close; g.lineCap = g.lineJoin = "round"; g.strokeStyle = o.color;
  if (o.glow && !hand.probing) saved(g, () => { g.globalAlpha *= 0.28 * o.glow!; g.lineWidth = w * 3.2; trace(g, q, shut); g.stroke(); });
  g.lineWidth = w; if (o.dash) g.setLineDash([w * 1.9, w * 2.1]);
  trace(g, q, shut); g.stroke(); g.setLineDash([]);
  const e = q[q.length - 1]; if (p >= 1 || !e || hand.probing) return;
  // the chalk itself: a bright tip shedding dust that falls behind it
  g.fillStyle = "#ffffff"; g.beginPath(); g.arc(e[0], e[1], w * 0.85, 0, TAU); g.fill();
  if (w > 6) saved(g, () => { g.fillStyle = o.color; for (let i = 1; i < 12; i++) { const s = partial(pts, Math.max(0.001, p - i * 0.016)), k = s[s.length - 1]; if (!k) continue; g.globalAlpha *= 0.9; g.beginPath(); g.arc(k[0] + noise(i * 3.7, 3) * 26, k[1] + 6 + i * i * 1.3, 2 + (i % 3), 0, TAU); g.fill(); } });
};
export const arrow = (g: G, a: P, b: P, o: Stroke & { both?: boolean }) => {
  if (hand.mute) return; const p = o.p ?? 1; chalk(g, [a, b], o); const w = (o.w ?? 7) * FAT, head = (from: P, to: P, k: number) => { if (k <= 0) return; const an = Math.atan2(to[1] - from[1], to[0] - from[0]), s = w * 3.6 * k; g.fillStyle = o.color; trace(g, [[to[0] + Math.cos(an) * w, to[1] + Math.sin(an) * w], [to[0] - Math.cos(an - 0.45) * s, to[1] - Math.sin(an - 0.45) * s], [to[0] - Math.cos(an + 0.45) * s, to[1] - Math.sin(an + 0.45) * s]], true); g.fill(); };
  head(a, b, clamp(p * 5 - 4)); if (o.both) head(b, a, clamp(p * 5 - 4));
};
export const disc = (g: G, c: P, r: number, color: string, glow = 0) => { if (hand.mute || r <= 0) return; if (glow && !hand.probing) saved(g, () => { g.globalAlpha *= 0.3 * glow; g.fillStyle = color; g.beginPath(); g.arc(c[0], c[1], r * 2.3, 0, TAU); g.fill(); }); g.fillStyle = color; g.beginPath(); g.arc(c[0], c[1], r, 0, TAU); g.fill(); };
/** Written maths centred on x, y. Returns its layout. */
export const tex = (g: G, src: string | Laid, x: number, y: number, o: { size: number; th: Theme; color?: string; p?: number; max?: number; align?: "left" | "center"; halo?: boolean }) => {
  lettering.piece++;
  let l = typeof src === "string" ? layTex(g, src, o.size, o.color ?? "chalk") : src;
  if (typeof src === "string" && o.max && l.w > o.max) l = layTex(g, src, Math.max(36, (o.size * o.max) / l.w), o.color ?? "chalk");
  const n = l.glyphs.length, p = hand.probing ? 1 : o.p ?? 1, x0 = o.align === "left" ? x : x - l.w / 2, y0 = y + (l.up - l.down) / 2;
  if (o.halo && !hand.probing) saved(g, () => { g.strokeStyle = o.th.board!; g.lineJoin = "round"; const base = g.globalAlpha; l.glyphs.forEach((q, i) => { const k = p >= 1 ? 1 : clamp((p * (n + 3) - i) / 3); if (k <= 0 || q.rule) return; g.globalAlpha = base * k * 0.85; g.font = font(q.f, q.size); g.lineWidth = q.size * 0.24; g.strokeText(q.s, x0 + q.x, y0 + q.y); }); });
  l.glyphs.forEach((q, i) => drawGlyph(g, q, x0 + q.x, y0 + q.y, ink(o.th, q.color), p >= 1 ? 1 : clamp((p * (n + 3) - i) / 3)));
  return { ...l, x0, y0 };
};
/** Plain lettering, wrapped and centred; appears word by word. */
export const words = (g: G, s: string, x: number, y: number, o: { size: number; max: number; color: string; p?: number; font?: string; lines?: number; align?: "center" | "left"; back?: string }) => {
  lettering.piece++;
  const f = fit(g, o.font ?? "BricB", s, o.max, o.size * 1.16 * (o.lines ?? 3), o.size, 34, 1.16), p = o.p ?? 1; let k = 0; const total = s.split(/\s+/).length;
  g.textAlign = "left"; g.textBaseline = "alphabetic"; g.font = font(o.font ?? "BricB", f.size);
  f.lines.forEach((l, i) => { const w = g.measureText(l).width; let cx = o.align === "left" ? x : x - w / 2; const cy = y + (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.35; for (const word of l.split(" ")) { const q = p >= 1 ? 1 : ease("out", clamp((p * (total + 2) - k) / 2)); k++; if (q > 0) saved(g, () => { g.globalAlpha *= q; if (o.back) { g.strokeStyle = o.back; g.lineWidth = f.size * 0.3; g.lineJoin = "round"; g.strokeText(word, cx, cy + (1 - q) * 18); } g.fillStyle = o.color; g.fillText(word, cx, cy + (1 - q) * 18); }); cx += g.measureText(word + " ").width; } });
  return f;
};

/** The board itself: old wipes and dust, and a faint construction grid. */
const boards = new Map<string, Canvas>();
export const board = (g: G, th: Theme, seed: number, look: "plain" | "grid" | "dots" | "paper-grid" = "plain", dx = 0, dy = 0) => {
  const key = `${th.board}${seed % 6}${look}`; let c = boards.get(key);
  if (!c) {
    const s = canvas(W, H), r = rng("board", seed % 6), q = s.g; c = s.c; q.fillStyle = th.board!; q.fillRect(0, 0, W, H);
    for (let i = 0; i < 26; i++) { const x = r() * W, y = r() * H, a = r.range(-0.7, 0.3), l = r.range(200, 700); q.save(); q.translate(x, y); q.rotate(a); q.globalAlpha = r.range(0.012, 0.045); q.fillStyle = th.chalk!; for (let k = 0; k < 7; k++) { q.beginPath(); q.roundRect(-l / 2 + r.range(-30, 30), k * 16 - 50, l, 13, 6); q.fill(); } q.restore(); }
    const gr = q.createRadialGradient(W / 2, H * 0.4, H * 0.2, W / 2, H * 0.45, H * 0.72); gr.addColorStop(0, "rgba(255,255,255,.075)"); gr.addColorStop(0.6, "rgba(255,255,255,.01)"); gr.addColorStop(1, "rgba(0,0,0,.3)"); q.fillStyle = gr; q.fillRect(0, 0, W, H);
    q.strokeStyle = q.fillStyle = th.chalk!; q.lineWidth = 2;
    if (look !== "plain") for (let i = -6; i <= 6; i++) for (let k = -14; k <= 8; k++) { const [x, y] = B([i, k]); q.globalAlpha = 0.13; if (look === "dots") { q.globalAlpha = 0.3; q.beginPath(); q.arc(x, y, 4, 0, TAU); q.fill(); } else { if (k === 8) { q.beginPath(); q.moveTo(x, 0); q.lineTo(x, H); q.stroke(); } if (i === -6) { q.beginPath(); q.moveTo(0, y); q.lineTo(W, y); q.stroke(); } } }
    if (boards.size > 8) boards.clear(); boards.set(key, c);
  }
  g.drawImage(c, dx, dy);
};
/** Specks of board colour over everything: lines pick up a chalk tooth while the board stays clean. */
let tooth: { key: string; c: Canvas } | null = null;
export const toothOverlay = (g: G, t: number, th: Theme) => {
  if (tooth?.key !== th.board) {
    const n = 540, s = canvas(n, n), im = s.g.createImageData(n, n), r = rng("tooth"), [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(th.board!.slice(i, i + 2), 16)) as [number, number, number];
    for (let i = 0; i < n * n; i++) { const x = i % n, y = (i / n) | 0, v = r(), band = 0.5 + 0.5 * noise((x + y) * 0.11, 5) * noise((x - y) * 0.07, 9); im.data[i * 4] = cr; im.data[i * 4 + 1] = cg; im.data[i * 4 + 2] = cb; im.data[i * 4 + 3] = v > 0.86 ? 150 * band : v > 0.6 ? 40 : 0; }
    s.g.putImageData(im, 0, 0); const o = canvas(W, H); for (let y = 0; y < H; y += n) for (let x = 0; x < W; x += n) o.g.drawImage(s.c, x, y); tooth = { key: th.board!, c: o.c };
  }
  g.drawImage(tooth!.c, 0, 0);
  // dust hanging in the light in front of the board
  g.fillStyle = th.chalk!; for (let i = 0; i < 46; i++) { const k = 0.4 + ((i * 7) % 10) / 12, x = ((i * 397.3 + noise(t * 0.22 + i, 1) * 160 + t * 9 * k) % (W + 60)) - 30, y = ((((i * 611.9 + t * 24 * k + noise(t * 0.3, i) * 50) % (H + 60)) + H + 60) % (H + 60)) - 30; g.globalAlpha = (0.1 + 0.22 * k) * (0.6 + 0.4 * Math.sin(t * 1.3 + i)); g.beginPath(); g.arc(x, y, 1.6 + 3.4 * k * k, 0, TAU); g.fill(); }
};
// ------------------------------------------------------------------ framing
export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface View { s: number; x: number; y: number; box?: Box }
/** Where the subject goes: inside the safe width, above the captions. */
export const AREA: Box = { x0: 72, x1: 968, y0: H * 0.085, y1: H * 0.635 };
type Ctx = SceneCtx<any>;
export const inked = (c: Ctx, t: number, draw: (c: Ctx) => void): Box | null => {
  const K = 10, w = (W * 3) / K, h = (H * 2) / K, s = canvas(w, h), was = hand.probing; hand.probing = true;
  try { s.g.scale(1 / K, 1 / K); s.g.translate(W, H / 2); saved(s.g, () => draw({ ...c, g: s.g, t })); } finally { hand.probing = was; }
  const d = s.g.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3]! > 60) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return x1 < 0 ? null : { x0: x0 * K - W, x1: (x1 + 1) * K - W, y0: y0 * K - H / 2, y1: (y1 + 1) * K - H / 2 };
};
const join = (a: Box | null, b: Box | null): Box | null => (a && b ? { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) } : a ?? b);
/** Watches the drawing over the shot and frames it to fill `area`, easing in and out as it grows and shrinks. */
export const viewAt = (c: Ctx, /** the box to frame at a moment */ look: (t: number) => Box | null, area: Box, t: number, max = 2.3, closer = 1.35, /** seconds between looks */ every = 1.1): View => {
  const n = Math.min(every < 1 ? 14 : 8, Math.max(3, Math.round(c.dur / every))), keys = c.memo(`view${area.y0 | 0},${area.y1 | 0}`, () => {
    const bs = Array.from({ length: n + 1 }, (_, i) => look(Math.max((i / n) * c.dur, Math.min(0.7, c.dur * 0.3)))), all = bs.reduce(join, null);
    const fitTo = (b: Box, top: number) => Math.min(top, (area.x1 - area.x0) / (b.x1 - b.x0), (area.y1 - area.y0) / (b.y1 - b.y0)); if (!all) return [{ s: 1, x: OX, y: OY, box: AREA }];
    const whole = fitTo(all, max); return bs.map((b, i): View => { const q = join(b, bs[i + 1] ?? null) ?? all; return { s: Math.max(0.35, fitTo(q, Math.min(max, whole * closer))), x: (q.x0 + q.x1) / 2, y: (q.y0 + q.y1) / 2, box: q }; }).map((k, i, all) => (every < 1 ? { ...k, s: Math.min(k.s, 1.6 * Math.min(...all.slice(i, i + 3).map((x) => x.s))) } : k)); // no closing in just before it has to pull back
  });
  let W0 = 0, ls = 0, x = 0, y = 0; const box: Box = { x0: 0, y0: 0, x1: 0, y1: 0 }; keys.forEach((k, i) => { const w = Math.exp(-(((t / c.dur) * n - i) ** 2) / 0.5); W0 += w; ls += w * Math.log(k.s); x += w * k.x; y += w * k.y; for (const e of ["x0", "y0", "x1", "y1"] as const) box[e] += w * k.box![e]; });
  for (const e of ["x0", "y0", "x1", "y1"] as const) box[e] /= W0; return { s: Math.exp(ls / W0), x: x / W0, y: y / W0, box };
};
/** Puts a view on screen, with the slow drift of a hand-held camera. */
export const applyView = (c: Ctx, v: View, area: Box) => {
  const { g, t } = c, sway = 1 + 0.02 * Math.sin((t / c.dur) * Math.PI - Math.PI / 2) * (c.seed % 2 ? 1 : -1);
  g.translate((area.x0 + area.x1) / 2 + noise(t * 0.35, c.videoSeed % 50) * 9, (area.y0 + area.y1) / 2 + noise(t * 0.3, 60) * 11); g.rotate(noise(t * 0.25, 61) * 0.006); g.scale(v.s * 0.975 * sway, v.s * 0.975 * sway); g.translate(-v.x, -v.y);
};
export const figure = (c: Ctx, area: Box, draw: (c: Ctx) => void, max?: number, closer?: number) => { const v = viewAt(c, (t) => inked(c, t, draw), area, c.t, max, closer); saved(c.g, () => { applyView(c, v, area); draw(c); }); };
/** The heading at the top of a shot. Returns the area left for the figure; `foot` reserves a line of maths under it. */
export const heading = (c: Ctx, title: string | undefined, o: { foot?: boolean; color?: string; dur?: number } = {}): Box => {
  const y1 = o.foot ? H * 0.553 : AREA.y1; if (!title || hand.recalling) return { ...AREA, y1 };
  const f = c.memo(`head${title}`, () => fit(c.g, "BricX", title, 890, 230, 92, 60, 1.1)), y = AREA.y0 + (f.lines.length * f.lh) / 2;
  words(c.g, title, OX, y, { size: 92, max: 890, lines: 2, color: o.color ?? c.theme.chalk!, p: ramp(c.t, 0, o.dur ?? 0.8), font: "BricX" });
  return { ...AREA, y0: AREA.y0 + f.lines.length * f.lh + 34, y1 };
};
export const footing = (c: Ctx, src: string, p: number, color = "chalk") => tex(c.g, src, OX, H * 0.598, { size: 100, th: c.theme, color, max: 890, p });

// ------------------------------------------------------------------ the rest of the board
const ring = (n: number, f: (a: number) => P): P[] => Array.from({ length: n + 1 }, (_, i) => f((i / n) * TAU));
/** Things people sketch in the margin while thinking, in a -50..50 box. */
const DOODLES: (() => P[][])[] = [
  () => [[[-30, 20], [30, 20], [-30, -25], [-30, 20]], [[-30, 8], [-18, 8], [-18, 20]], [[-30, 20], [-48, 20], [-48, -25], [-30, -25]], [[-30, 20], [-30, 48], [30, 48], [30, 20]]],
  () => [Array.from({ length: 70 }, (_, i): P => { const a = i * 0.29; return [Math.cos(a) * i * 0.68, Math.sin(a) * i * 0.68]; })],
  () => [[[-50, 0], [50, 0]], [[-42, 42], [-42, -42]], Array.from({ length: 50 }, (_, i): P => [-42 + i * 1.85, -Math.sin(i * 0.26) * 30])],
  () => [0, 1, 2, 3, 4, 5].map((k) => ring(26, (a) => [Math.cos((k * TAU) / 6) * 22 + Math.cos(a) * 22, Math.sin((k * TAU) / 6) * 22 + Math.sin(a) * 22])),
  () => [[[-40, -15], [15, -15], [15, 40], [-40, 40], [-40, -15]], [[-15, -40], [40, -40], [40, 15]], [[-40, -15], [-15, -40]], [[15, -15], [40, -40]], [[15, 40], [40, 15]]],
  () => [ring(60, (a) => [(Math.cos(a) * 48) / (1 + Math.sin(a) ** 2), (Math.sin(a) * Math.cos(a) * 60) / (1 + Math.sin(a) ** 2)])],
  () => [ring(40, (a) => [Math.cos(a) * 42, Math.sin(a) * 42]), [[0, 0], [42, 0]], [[0, 0], [21, -36]], Array.from({ length: 9 }, (_, i): P => [Math.cos(-i * 0.131) * 16, Math.sin(-i * 0.131) * 16])],
  () => [[[-45, 40], [45, 40], [0, -38], [-45, 40]], [[-22, 1], [22, 1], [0, 40], [-22, 1]], [[-11, -18], [11, -18], [0, 1], [-11, -18]]],
  () => [ring(5, (a) => [Math.sin(a * 2) * 44, -Math.cos(a * 2) * 44])],
  () => [Array.from({ length: 41 }, (_, i): P => { const u = i / 20 - 1; return [u * 42, 40 - 78 * (1 - u * u)]; }), [[-50, 40], [50, 40]], [[0, 40], [0, -38]]],
  () => [0, 1, 2].map((k) => ring(30, (a) => { const x = Math.cos(a) * 46, y = Math.sin(a) * 17, t = (k * Math.PI) / 3; return [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)]; })),
  () => [[[-40, 40], [-40, -40], [40, 40], [-40, 40]], [[-40, 28], [-28, 28], [-28, 40]], [[-8, -14], [6, -28]]],
  () => [-32, 0, 32].flatMap((y) => [[[-32, y], [32, y]], [[y, -32], [y, 32]]] as P[][]).concat([ring(12, (a) => [-16 + Math.cos(a) * 9, -16 + Math.sin(a) * 9]), [[8, 8], [24, 24]], [[24, 8], [8, 24]]]),
  () => [[[0, 46], [0, 6]], [[0, 6], [-26, -18]], [[0, 6], [26, -18]], [[-26, -18], [-40, -42]], [[-26, -18], [-12, -42]], [[26, -18], [12, -42]], [[26, -18], [40, -42]]],
  () => [ring(6, (a) => [Math.cos(a) * 42, Math.sin(a) * 42]), ...[0, 1, 2].map((k): P[] => [[Math.cos(k * 1.0472) * 42, Math.sin(k * 1.0472) * 42], [-Math.cos(k * 1.0472) * 42, -Math.sin(k * 1.0472) * 42]])],
  () => [[[-34, -26], [36, -30]], [[-14, -27], [-18, 34]], [[14, -28], [12, 22], [18, 34], [30, 28]]],
];
const shuffled = <Q>(r: () => number, a: Q[]): Q[] => a.map((v) => [r(), v] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
/** The conclusion a finished shot leaves behind, if it had one. */
const resultOf = (template: string, p: any): string | null => {
  const last = <Q>(a: Q[] | undefined) => a?.[a.length - 1]; let s: unknown;
  if (template === "equation") s = (last(p.lines) as any)?.tex; else if (template === "tiles") s = (last(p.layouts) as any)?.caption; else if (template === "dot-proof") s = (last(p.arrangements) as any)?.caption; else if (template === "circle-lab") s = p.caption;
  else if (template === "stage") { const m = last((p.objects as any[]).filter((o) => o.type === "math" && /[=<>]|\\(le|ge|approx|to)/.test(o.tex))) as any, w = last((p.steps as any[]).filter((q) => q.do === "rewrite")) as any; s = w?.tex ?? m?.tex; }
  return typeof s === "string" && s.length <= 70 ? s : null;
};
/** Paints the board and what lives on it: conclusions of earlier shots, sketches that pile up through the video, and the chalk tray. */
export const setting = (c: Ctx, look: Parameters<typeof board>[3] = "plain", /** 0 wipes the strip under the captions, when a close-up reaches down there */ strip = 1) => {
  const { g, t, theme: th } = c; hand.t = t; if (hand.recalling) return; board(g, th, c.videoSeed, look);
  const kept = c.memo("kept", () => { const own = resultOf((c as any).template ?? "", c.params), out: { s: string; k: number }[] = []; for (let k = 1; k <= 10 && out.length < 2; k++) { const q = c.prior(k); if (!q) break; const s = resultOf(q.template, q.params); if (s && s !== own && !out.some((o) => o.s === s)) out.push({ s, k }); } return out; });
  const picks = c.memo("doodles", () => shuffled(rng("doodles", c.videoSeed), DOODLES.map((_, i) => i)));
  if (strip > 0) saved(g, () => {
    g.globalAlpha *= strip; g.translate(noise(t * 0.3, 71) * 6, noise(t * 0.26, 72) * 6);
    kept.forEach((q, i) => saved(g, () => { g.globalAlpha *= 0.72; const l = tex(g, q.s, i ? 760 : 285, H * 0.822, { size: 66, th, color: "chalk", max: 420, p: q.k === 1 ? ramp(t, 0.2, 0.9) : 1 }); chalk(g, [[l.x0, H * 0.822 + 58], [l.x0 + l.w, H * 0.822 + 53]], { color: th.yellow!, w: 4, p: q.k === 1 ? ramp(t, 0.9, 0.5) : 1 }); }));
    // three sketches at most; every new shot one of them is wiped and something else is drawn in another spot, sometimes a thing the last shot was about
    const spots = c.memo("spots", () => shuffled(rng("spots", c.videoSeed), ([[150, 0.9], [420, 0.908], [690, 0.898], [960, 0.902], ...(kept.length < 2 ? [[820, 0.824]] : []), ...(kept.length ? [] : [[250, 0.824]])] as [number, number][]))), N = Math.min(3, c.index + 1), fresh = c.cue("@0") > -0.01;
    const sketch = (i: number, born: number, p: number, fade: number) => {
      const r = rng("dd", c.videoSeed, born), [x, y] = spots[born % spots.length]!, size = r.range(1.15, 1.55), a = r.range(-0.2, 0.2), lines = c.memo(`dd${born}`, () => { const q = born % 4 === 1 ? c.prior(c.index - born + 1) : undefined, own = (q?.params?.objects as any[] | undefined)?.find((o) => o.type === "prop"); return own ? propOf(own.prop).parts.flatMap((k) => k.lines).map((l) => l.map(([u, v]): P => [u - 50, v - 50])) : DOODLES[picks[born % picks.length]!]!(); });
      const said = c.words.filter((w) => w.text.length > 6 && w.start <= t).pop(), hop = said && Math.round(said.start * 10) % N === i ? Math.exp(-(t - said.start) * 5) * Math.sin(Math.min(1, (t - said.start) * 5) * Math.PI) : 0;
      saved(g, () => { g.globalAlpha *= 0.5 * fade; g.translate(x + r.range(-26, 26), H * y - hop * 46); g.rotate(a + noise(t * 0.4, i) * 0.03 + hop * 0.5); lines.forEach((l, k) => chalk(g, l.map(([u, v]): P => [u * size, v * size]), { color: ink(th, ["blue", "chalk", "coral", "green", "yellow", "pink"][(born * 5 + c.videoSeed) % 6]!), w: 3.6, p: clamp(p * lines.length - k) })); });
    };
    for (let i = 0; i < N; i++) { const born = c.index - ((c.index - i) % 3 + 3) % 3; sketch(i, born, born === c.index && fresh ? ramp(t, 0.4, 1.3) : 1, 1); if (born === c.index && born >= 3 && fresh && t < 0.4) sketch(i, born - 3, 1, 1 - ramp(t, 0, 0.35)); }
  });
  // the tray along the bottom edge
  const ty = H * 0.958; g.fillStyle = mix(th.board!, "#000000", 0.45); g.fillRect(0, ty, W, H - ty); g.fillStyle = mix(th.board!, th.chalk!, 0.3); g.fillRect(0, ty, W, 9);
  const r = rng("tray", c.videoSeed); let x = 60; for (const k of shuffled(r, ["yellow", "coral", "blue", "chalk", "green", "pink"])) { const w = r.range(60, 130); g.fillStyle = ink(th, k); g.beginPath(); g.roundRect(x, ty - 17, w, 20, 7); g.fill(); g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(x + 5, ty - 5, w - 10, 6); x += w + r.range(24, 80); if (x > 900) break; }
};
export { lengthOf, ramp };
