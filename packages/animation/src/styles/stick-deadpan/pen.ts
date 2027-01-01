import { canvas, fit, font, saved, trace, H, W, type Canvas, type G } from "../../engine/canvas.ts";
import { clamp, mix, noise, rng, type P } from "../../engine/math.ts";
import { bounds, ellipse, lengthOf, partial, resample } from "../../engine/paths.ts";
import type { Theme } from "../../engine/style.ts";

/** Everything here is drawn by someone confident and bad at drawing. Poses change in steps; lines wobble five times a second. */
export const step = (t: number) => Math.floor(t * 10 + 1e-6) / 10;
export const wob = (t: number) => Math.floor(t * 5 + 1e-6) % 3;
export const COLOURS = ["none", "white", "black", "red", "blue", "green", "yellow", "orange", "brown", "grey", "pink", "cream"] as const;
export type Colour = (typeof COLOURS)[number];
export const col = (th: Theme, c: string) => (c === "black" ? th.ink! : c === "white" ? "#ffffff" : (th[c] ?? th.ink!));

export interface Mark { w?: number; color: string; seed?: number; b?: number; wild?: number; p?: number }
/** A marker line: never straight, slightly past where it should stop. */
export const marker = (g: G, pts: P[], o: Mark) => {
  if (pts.length < 2 || (o.p ?? 1) <= 0) return;
  const w = o.w ?? 7, len = lengthOf(pts), s = (o.seed ?? 0) * 31 + (o.b ?? 0) * 7, k = (o.wild ?? 1) * Math.min(4.2, 0.6 + len / 130);
  let p = resample(pts, Math.max(7, Math.min(22, len / 14)), 260).map(([x, y], i): P => [x + noise(i * 0.42, s) * k, y + noise(i * 0.42, s + 5) * k]);
  if (o.p !== undefined && o.p < 1) p = partial(p, o.p);
  g.strokeStyle = o.color; g.lineWidth = w; g.lineCap = g.lineJoin = "round"; trace(g, p); g.stroke();
};
/** Colouring-in: a pale coat and hurried back-and-forth strokes that miss the outline on one side. */
export const colourIn = (g: G, shape: P[], color: string, o: { seed?: number; b?: number; th: Theme; off?: number }) => {
  const s = o.seed ?? 0, off = o.off ?? 5, bb = bounds([shape]);
  if (color.toLowerCase() === "#ffffff") { g.fillStyle = color; trace(g, shape, true); g.fill(); return; }
  saved(g, () => {
    const dx = off * (noise(s, 3) > 0 ? 1 : -1), dy = -off * 0.7; trace(g, shape.map(([x, y]): P => [x + dx, y + dy]), true); g.fillStyle = mix(color, o.th.paper!, 0.3); g.fill(); g.clip();
    const gap = Math.max(9, Math.min(17, bb.w / 9)), R = Math.hypot(bb.w, bb.h) / 2 + 20, cx = (bb.x0 + bb.x1) / 2, cy = (bb.y0 + bb.y1) / 2, a = -0.75 + noise(s, 1) * 0.4, ca = Math.cos(a), sa = Math.sin(a);
    g.beginPath(); let up = 1, first = true; for (let d = -R; d < R; d += gap) { const e = R * (1 + noise(d * 0.1, s) * 0.1), dd = d + noise(d * 0.13, s + (o.b ?? 0)) * gap * 0.5; for (const q of [up, -up]) { const x = cx + ca * e * q - sa * dd, y = cy + sa * e * q + ca * dd; if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y); } up = -up; }
    g.strokeStyle = color; g.lineWidth = gap * 0.78; g.lineJoin = "round"; g.stroke();
  });
};
export interface Shape { fill?: string | null; line?: string | null; w?: number; seed?: number; b?: number; th: Theme; wild?: number }
export const shape = (g: G, pts: P[], o: Shape) => {
  if (o.fill) colourIn(g, pts, o.fill, { seed: o.seed, b: 0, th: o.th });
  if (o.line !== null) { const f = pts[0]!, l = pts[pts.length - 1]!, c = Math.hypot(f[0] - l[0], f[1] - l[1]) > 2 ? [...pts, f] : pts; marker(g, [...c, c[Math.min(1, c.length - 1)]!].map((q, i, a): P => (i === a.length - 1 ? [a[i - 1]![0] + (q[0] - a[i - 1]![0]) * 0.2, a[i - 1]![1] + (q[1] - a[i - 1]![1]) * 0.2] : q)), { color: o.line ?? o.th.ink!, w: o.w ?? 7, seed: o.seed, b: o.b, wild: o.wild }); }
};
export const lump = (cx: number, cy: number, rx: number, ry: number, seed: number, k = 0.09): P[] => ellipse(0, 0, 1, 1, 22).map(([x, y], i): P => { const q = 1 + noise((i % 21) * 0.6, seed) * k; return [cx + x * rx * q, cy + y * ry * q]; });

export interface Letter { size: number; max: number; color?: string; font?: string; lines?: number; align?: "center" | "left"; tilt?: number; p?: number; back?: string | null; th: Theme }
/** Handwriting, centred on y. */
export const write = (g: G, text: string, x: number, y: number, o: Letter) => {
  const p = o.p ?? 1; if (p <= 0) return { size: 0, w: 0, h: 0 };
  const f = fit(g, o.font ?? "MaliB", text, o.max, o.size * 1.12 * (o.lines ?? 2) + 2, o.size, 22, 1.12);
  let w = 0;
  saved(g, () => {
    g.translate(x, y); g.rotate(o.tilt ?? 0); g.font = font(o.font ?? "MaliB", f.size); g.textAlign = o.align ?? "center"; g.textBaseline = "alphabetic"; g.lineJoin = "round"; const full = f.lines.join("\n"); let left = Math.ceil(full.length * p);
    f.lines.forEach((l, i) => { const s = l.slice(0, Math.max(0, left)); left -= l.length + 1; const ww = g.measureText(l).width; w = Math.max(w, ww); if (!s) return; const yy = (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.34, xx = p < 1 && (o.align ?? "center") === "center" ? (g.measureText(s).width - ww) / 2 : 0; if (o.back !== null) { g.strokeStyle = o.back ?? o.th.paper!; g.lineWidth = f.size * 0.26; g.strokeText(s, xx, yy); } g.fillStyle = o.color ?? o.th.ink!; g.fillText(s, xx, yy); });
  });
  return { size: f.size, w, h: f.lines.length * f.lh };
};
/** A curved arrow. */
export const arrow = (g: G, a: P, b: P, o: Mark & { bend?: number }) => {
  const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * (o.bend ?? 0.2), my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * (o.bend ?? 0.2), pts = Array.from({ length: 17 }, (_, i): P => { const u = i / 16, v = 1 - u; return [v * v * a[0] + 2 * u * v * mx + u * u * b[0], v * v * a[1] + 2 * u * v * my + u * u * b[1]]; });
  marker(g, pts, o); if ((o.p ?? 1) < 0.95) return; const an = Math.atan2(b[1] - my, b[0] - mx), s = 34; for (const e of [-1, 1]) marker(g, [[b[0] - Math.cos(an + e * 0.55) * s, b[1] - Math.sin(an + e * 0.55) * s], b], { ...o, p: 1, seed: (o.seed ?? 0) + 9 });
};
/** Where a speech bubble goes: its middle and half its size. */
const bubbleAt = (g: G, text: string, tip: P, size = 66) => { const f = fit(g, "MaliB", text, 440, 330, size, 34, 1.1); g.font = font("MaliB", f.size); const w = Math.max(...f.lines.map((l) => g.measureText(l).width)) / 2 + 48, h = (f.lines.length * f.lh) / 2 + 30, x = clamp(tip[0] + (tip[0] < W / 2 ? 90 : -90), w + 40, W - w - 60), y = Math.max(h + 150, tip[1] - h - 72); return { f, w, h, x, y }; };
/** Its middle and full size, outline included. */
export const bubbleSize = (g: G, text: string, tip: P, size?: number) => { const { w, h, x, y } = bubbleAt(g, text, tip, size); return { x, y, w: w * 2.16, h: h * 2.3 }; };
export const bubble = (g: G, text: string, tip: P, k: number, th: Theme, b: number, seed: number, spot?: { x: number; y: number; size: number }) => {
  if (k <= 0) return; const { f, w, h, ...own } = bubbleAt(g, text, tip, spot?.size), { x, y } = spot ?? own, d = tip[1] >= y ? 1 : -1;
  saved(g, () => { g.translate(tip[0], tip[1]); g.scale(k, k); g.translate(-tip[0], -tip[1]); const base = clamp(tip[0], x - w * 0.55, x + w * 0.55), out = lump(x, y, w * 1.06, h * 1.12, seed, 0.05), tail: P[] = [[base - 26, y + h * 0.82 * d], [tip[0], tip[1] - 8 * d], [base + 26, y + h * 0.82 * d]]; shape(g, out, { fill: "#ffffff", th, b, seed, w: 6 }); g.fillStyle = "#ffffff"; trace(g, tail, true); g.fill(); marker(g, tail, { color: th.ink!, w: 6, seed, b }); g.textAlign = "center"; g.fillStyle = th.ink!; g.font = font("MaliB", f.size); f.lines.forEach((l, i) => g.fillText(l, x, y + (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.34)); });
};

/** Cheap paper: faint fibres, a fold or two and a coffee ring that is never mentioned. */
const sheets = new Map<string, Canvas>();
export const paper = (g: G, _t: number, th: Theme, seed: number) => {
  const key = `${th.paper}${seed % 5}`; let c = sheets.get(key);
  if (!c) {
    const s = canvas(W, H), q = s.g, r = rng("paper", seed % 5); c = s.c;
    for (let i = 0; i < 900; i++) { q.globalAlpha = r.range(0.03, 0.12); q.strokeStyle = r.chance(0.5) ? "#6b5b3a" : "#ffffff"; q.lineWidth = r.range(1, 2.4); const x = r() * W, y = r() * H, a = r() * 6; q.beginPath(); q.moveTo(x, y); q.lineTo(x + Math.cos(a) * 16, y + Math.sin(a) * 16); q.stroke(); }
    q.globalAlpha = 0.09; q.strokeStyle = "#7a5a2e"; q.lineWidth = 13; q.beginPath(); q.arc(W * r.pick([0.06, 0.96]), H * r.range(0.84, 0.94), 120, 0.4, 5.9); q.stroke();
    q.globalAlpha = 0.05; q.fillStyle = "#000"; q.fillRect(0, H * 0.497, W, 4); q.fillStyle = "#fff"; q.globalAlpha = 0.14; q.fillRect(0, H * 0.499, W, 4);
    if (sheets.size > 6) sheets.clear(); sheets.set(key, c);
  }
  g.drawImage(c, 0, 0);
};
