import { z } from "zod";
import { canvas, fit, font, saved, trace, H, W, type Canvas, type G } from "../../engine/canvas.ts";
import { clamp, ease, mix, noise, ramp, rng, TAU, type P } from "../../engine/math.ts";
import { bounds, lengthOf, partial } from "../../engine/paths.ts";
import { one } from "../../engine/schema.ts";
import type { Theme } from "../../engine/style.ts";
import { drawGlyph, layTex, parseTex, type Laid } from "../../engine/tex.ts";

/** Board coordinates: 0,0 is the middle of the picture area, x right, y UP, one unit = 94 px. Visible: x -5..5, y -5.2..5.4. */
export const U = 94, OX = 520, OY = 700;
export const B = (p: readonly [number, number] | P): P => [OX + p[0] * U, OY - p[1] * U];
export const COLORS = ["chalk", "yellow", "coral", "blue", "green", "pink", "dim"] as const;
export type Color = (typeof COLORS)[number];
export const ink = (th: Theme, c: string): string => (c === "dim" ? mix(th.board!, th.chalk!, 0.42) : (th[c] ?? th.chalk!));
export const colorOf = (def: Color) => one(COLORS, def);
export const PAIR = z.tuple([z.number().min(-60).max(60), z.number().min(-60).max(60)]);
export const texStr = (max = 120) => z.string().trim().min(1).max(max).superRefine((s, c) => { try { parseTex(s); } catch (e) { c.addIssue({ code: "custom", message: `is not usable maths: ${(e as Error).message}` }); } });

export interface Stroke { color: string; w?: number; p?: number; dash?: boolean; fill?: string; fillAlpha?: number; hatch?: boolean; close?: boolean; glow?: number }
/** A clean chalk line, drawn to `p` of its length, with an optional flat or hatched fill. */
export const chalk = (g: G, pts: P[], o: Stroke) => {
  const p = o.p ?? 1; if (p <= 0 || pts.length < 2) return;
  if (o.fill && (o.fillAlpha ?? 0.3) > 0) saved(g, () => {
    trace(g, pts, true); const a = (o.fillAlpha ?? 0.3) * clamp(p * 2 - 1);
    if (o.hatch) { g.clip(); const b = bounds([pts]); g.strokeStyle = o.fill!; g.globalAlpha *= clamp(a * 2.2); g.lineWidth = 5; for (let d = -b.h; d < b.w; d += 21) { g.beginPath(); g.moveTo(b.x0 + d, b.y1); g.lineTo(b.x0 + d + b.h, b.y0); g.stroke(); } }
    else { g.globalAlpha *= a; g.fillStyle = o.fill!; g.fill(); }
  });
  if ((o.w ?? 7) <= 0) return;
  g.lineCap = g.lineJoin = "round"; g.strokeStyle = o.color;
  if (o.glow) saved(g, () => { g.globalAlpha *= 0.28 * o.glow!; g.lineWidth = (o.w ?? 7) * 4; trace(g, partial(pts, p), p >= 1 && !!o.close); g.stroke(); });
  g.lineWidth = o.w ?? 7; if (o.dash) g.setLineDash([(o.w ?? 7) * 2.4, (o.w ?? 7) * 2.6]);
  trace(g, partial(pts, p), p >= 1 && !!o.close); g.stroke(); g.setLineDash([]);
  if (p > 0 && p < 1) { const q = partial(pts, p), e = q[q.length - 1]; if (e) { g.fillStyle = "#ffffff"; g.beginPath(); g.arc(e[0], e[1], (o.w ?? 7) * 0.95, 0, TAU); g.fill(); } }
};
export const arrow = (g: G, a: P, b: P, o: Stroke & { both?: boolean }) => {
  const p = o.p ?? 1; chalk(g, [a, b], o); const w = o.w ?? 7, head = (from: P, to: P, k: number) => { if (k <= 0) return; const an = Math.atan2(to[1] - from[1], to[0] - from[0]), s = w * 3.6 * k; g.fillStyle = o.color; trace(g, [[to[0] + Math.cos(an) * w, to[1] + Math.sin(an) * w], [to[0] - Math.cos(an - 0.45) * s, to[1] - Math.sin(an - 0.45) * s], [to[0] - Math.cos(an + 0.45) * s, to[1] - Math.sin(an + 0.45) * s]], true); g.fill(); };
  head(a, b, clamp(p * 5 - 4)); if (o.both) head(b, a, clamp(p * 5 - 4));
};
export const disc = (g: G, c: P, r: number, color: string, glow = 0) => { if (r <= 0) return; if (glow) saved(g, () => { g.globalAlpha *= 0.3 * glow; g.fillStyle = color; g.beginPath(); g.arc(c[0], c[1], r * 2.3, 0, TAU); g.fill(); }); g.fillStyle = color; g.beginPath(); g.arc(c[0], c[1], r, 0, TAU); g.fill(); };
/** Written maths centred on x, y. Returns its layout. */
export const tex = (g: G, src: string | Laid, x: number, y: number, o: { size: number; th: Theme; color?: string; p?: number; max?: number; align?: "left" | "center" }) => {
  let l = typeof src === "string" ? layTex(g, src, o.size, o.color ?? "chalk") : src;
  if (typeof src === "string" && o.max && l.w > o.max) l = layTex(g, src, (o.size * o.max) / l.w, o.color ?? "chalk");
  const n = l.glyphs.length, p = o.p ?? 1, x0 = o.align === "left" ? x : x - l.w / 2, y0 = y + (l.up - l.down) / 2;
  l.glyphs.forEach((q, i) => drawGlyph(g, q, x0 + q.x, y0 + q.y, ink(o.th, q.color), p >= 1 ? 1 : clamp((p * (n + 3) - i) / 3)));
  return { ...l, x0, y0 };
};
/** Plain lettering, wrapped and centred; appears word by word. */
export const words = (g: G, s: string, x: number, y: number, o: { size: number; max: number; color: string; p?: number; font?: string; lines?: number; align?: "center" | "left"; back?: string }) => {
  const f = fit(g, o.font ?? "BricB", s, o.max, o.size * 1.16 * (o.lines ?? 3), o.size, 24, 1.16), p = o.p ?? 1; let k = 0; const total = s.split(/\s+/).length;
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
    for (let i = 0; i < 26; i++) { const x = r() * W, y = r() * H, a = r.range(-0.7, 0.3), l = r.range(200, 700); q.save(); q.translate(x, y); q.rotate(a); q.globalAlpha = r.range(0.008, 0.03); q.fillStyle = th.chalk!; for (let k = 0; k < 7; k++) { q.beginPath(); q.roundRect(-l / 2 + r.range(-30, 30), k * 16 - 50, l, 13, 6); q.fill(); } q.restore(); }
    const gr = q.createRadialGradient(W / 2, H * 0.4, H * 0.2, W / 2, H * 0.45, H * 0.72); gr.addColorStop(0, "rgba(255,255,255,.035)"); gr.addColorStop(1, "rgba(0,0,0,.34)"); q.fillStyle = gr; q.fillRect(0, 0, W, H);
    q.strokeStyle = q.fillStyle = th.chalk!; q.lineWidth = 2;
    if (look !== "plain") for (let i = -6; i <= 6; i++) for (let k = -14; k <= 8; k++) { const [x, y] = B([i, k]); q.globalAlpha = 0.09; if (look === "dots") { q.globalAlpha = 0.22; q.beginPath(); q.arc(x, y, 3, 0, TAU); q.fill(); } else { if (k === 8) { q.beginPath(); q.moveTo(x, 0); q.lineTo(x, H); q.stroke(); } if (i === -6) { q.beginPath(); q.moveTo(0, y); q.lineTo(W, y); q.stroke(); } } }
    if (boards.size > 8) boards.clear(); boards.set(key, c);
  }
  g.drawImage(c, dx, dy);
};
/** Specks of board colour over everything: lines pick up a chalk tooth while the board stays clean. */
let tooth: { key: string; c: Canvas } | null = null;
export const toothOverlay = (g: G, _t: number, th: Theme) => {
  if (tooth?.key !== th.board) {
    const n = 540, s = canvas(n, n), im = s.g.createImageData(n, n), r = rng("tooth"), [cr, cg, cb] = [1, 3, 5].map((i) => parseInt(th.board!.slice(i, i + 2), 16)) as [number, number, number];
    for (let i = 0; i < n * n; i++) { const x = i % n, y = (i / n) | 0, v = r(), band = 0.5 + 0.5 * noise((x + y) * 0.11, 5) * noise((x - y) * 0.07, 9); im.data[i * 4] = cr; im.data[i * 4 + 1] = cg; im.data[i * 4 + 2] = cb; im.data[i * 4 + 3] = v > 0.86 ? 150 * band : v > 0.6 ? 40 : 0; }
    s.g.putImageData(im, 0, 0); const o = canvas(W, H); for (let y = 0; y < H; y += n) for (let x = 0; x < W; x += n) o.g.drawImage(s.c, x, y); tooth = { key: th.board!, c: o.c };
  }
  g.drawImage(tooth!.c, 0, 0);
};
export { lengthOf, ramp };
