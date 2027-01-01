import { canvas, trace, saved, W, H, type Canvas, type G } from "./canvas.ts";
import { ease, fbm, noise, rng, TAU, type P } from "./math.ts";
import type { StyleDef, TransitionCtx } from "./style.ts";

type T = StyleDef["transitions"][string];
const both = (c: TransitionCtx, a: number) => { c.g.drawImage(c.prev, 0, 0); c.g.globalAlpha = a; c.g.drawImage(c.next, 0, 0); c.g.globalAlpha = 1; };
const masked = (g: G, img: Canvas, shape: () => void) => saved(g, () => { shape(); g.clip(); g.drawImage(img, 0, 0); });
export const fade = (sec = 0.5): T => ({ sec, draw: (c) => both(c, ease("smooth", c.p)) });
export const dip = (key: string, sec = 0.7, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme }) => { g.drawImage(p < 0.5 ? prev : next, 0, 0); g.globalAlpha = 1 - Math.abs(p - 0.5) * 2; g.fillStyle = theme[key]!; g.fillRect(0, 0, W, H); } });
/** One soft swell of light over the cut: a jolt, never a white-out. */
export const flash = (key: string, sec = 0.36, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme }) => { g.drawImage(prev, 0, 0); g.globalAlpha = Math.min(1, p * 6); g.drawImage(next, 0, 0); g.globalAlpha = 0.3 * Math.min(1, p * 6) * (1 - p) ** 1.4; g.fillStyle = theme[key]!; g.fillRect(0, 0, W, H); } });
export const iris = (key: string, sec = 0.8, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme, seed }) => {
  g.fillStyle = theme[key]!; g.fillRect(0, 0, W, H);
  const r = ease("in", Math.abs(p - 0.5) * 2) * 1150 + 1, img = p < 0.5 ? prev : next;
  masked(g, img, () => trace(g, Array.from({ length: 60 }, (_, i): P => { const a = (i / 60) * TAU, q = r * (1 + noise(i * 0.7, seed) * 0.03); return [W / 2 + Math.cos(a) * q, H * 0.42 + Math.sin(a) * q]; }), true));
} });
/** Ink floods in from random drops until the next shot fills the page. */
export const bleed = (key: string, sec = 0.75, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme, seed }) => {
  g.drawImage(prev, 0, 0);
  const r = rng("bleed", seed), blobs = Array.from({ length: 11 }, (_, i) => ({ x: r() * W, y: r() * H, d: r() * 0.3, s: i }));
  const shape = (grow: number) => { g.beginPath(); for (const b of blobs) { const q = Math.max(0, ease("in", p * 1.25 - b.d) * 1500 + grow * Math.min(1, p * 6)); if (q <= 1) continue; for (let i = 0; i <= 48; i++) { const a = (i / 48) * TAU, k = q * (1 + fbm(Math.cos(a) * 2.2 + b.s * 9, seed + b.s) * 0.35 + noise(Math.sin(a) * 5 + b.s, seed) * 0.1); const x = b.x + Math.cos(a) * k, y = b.y + Math.sin(a) * k; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.closePath(); } };
  g.fillStyle = theme[key]!; shape(46); g.fill();
  if (p > 0.12) masked(g, next, () => shape(-10));
  if (p > 0.92) { g.globalAlpha = (p - 0.92) / 0.08; g.drawImage(next, 0, 0); }
} });
export const whip = (sec = 0.28, sfx = "whoosh"): T => ({ sec, sfx, draw: ({ g, prev, next, p, seed }) => {
  const e = ease("smooth", p), d = seed & 1 ? 1 : -1;
  for (let i = 0; i < 4; i++) { g.globalAlpha = 1 / (i + 1); const o = i * 34 * Math.sin(Math.PI * p); g.drawImage(prev, -d * e * W - d * o, 0); g.drawImage(next, d * (1 - e) * W - d * o, 0); }
} });
/** Sideways, so nothing readable slides through the captions. */
export const push = (sec = 0.45, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p }) => { const e = ease("smooth", p); g.drawImage(prev, -e * W, 0); g.drawImage(next, (1 - e) * W, 0); } });
/** The page is lifted and dropped away to show the next one. */
export const pageDrop = (key: string, sec = 0.5, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme, seed }) => {
  g.drawImage(next, 0, 0); const e = ease("in", p);
  g.translate(W / 2, H * 1.1); g.rotate((seed & 1 ? 1 : -1) * e * 0.5); g.translate(-W / 2, -H * 1.1 + e * H * 1.35);
  g.shadowColor = theme[key]!; g.shadowBlur = 30; g.drawImage(prev, 0, 0);
} });
/** Zig-zag wipe, like a cloth or a scribble crossing the board. */
export const wipe = (key: string | null, sec = 0.6, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p, theme, seed }) => {
  g.drawImage(prev, 0, 0);
  const n = 7, bw = H / n, pts: P[] = [], d = seed & 1;
  for (let i = 0; i < n; i++) { const y = bw * (i + 0.5); pts.push(i % 2 === d ? [-200, y - bw * 0.2] : [W + 200, y - bw * 0.2], i % 2 === d ? [W + 200, y + bw * 0.2] : [-200, y + bw * 0.2]); }
  const m = canvas(W, H), k = Math.min(1, p * 1.15) * pts.length;
  m.g.lineWidth = bw * 1.7; m.g.lineCap = m.g.lineJoin = "round"; m.g.beginPath(); m.g.moveTo(...pts[0]!);
  for (let i = 1; i < pts.length && i <= k; i++) m.g.lineTo(...pts[i]!);
  const i = Math.floor(k), a = pts[i], b = pts[i + 1]; if (a && b) m.g.lineTo(a[0] + (b[0] - a[0]) * (k - i), a[1] + (b[1] - a[1]) * (k - i));
  m.g.stroke();
  if (key) { m.g.globalCompositeOperation = "source-in"; m.g.fillStyle = theme[key]!; m.g.fillRect(0, 0, W, H); g.globalAlpha = 0.25; g.drawImage(m.c, 14, 10); g.globalAlpha = 1; }
  m.g.globalCompositeOperation = "source-in"; m.g.drawImage(next, 0, 0); g.drawImage(m.c, 0, 0);
  if (p > 0.9) { g.globalAlpha = (p - 0.9) * 10; g.drawImage(next, 0, 0); }
} });
/** A punch into the next picture: quick, loud, and no change of light. */
export const slam = (sec = 0.2, sfx?: string): T => ({ sec, sfx, draw: ({ g, prev, next, p }) => { g.drawImage(prev, 0, 0); const e = ease("out", p), z = 1.5 - 0.5 * e; g.globalAlpha = Math.min(1, 0.35 + p * 2); g.translate(W / 2, H * 0.4); g.scale(z, z); g.drawImage(next, -W / 2, -H * 0.4); } });
export const cut: T = { sec: 0, draw: ({ g, next }) => { g.drawImage(next, 0, 0); } };
