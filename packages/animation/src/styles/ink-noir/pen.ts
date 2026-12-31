import { canvas, saved, trace, W, H, type Canvas, type G } from "../../engine/canvas.ts";
import { clamp, fbm, lerp, mix, noise, rng, TAU, type P } from "../../engine/math.ts";
import { bounds, lengthOf, resample } from "../../engine/paths.ts";
import type { Theme } from "../../engine/style.ts";

/** Characters move on twelves and the line re-draws itself about eight times a second. */
export const tick = (t: number) => Math.floor(t * 12 + 1e-6) / 12;
export const boil = (t: number) => Math.floor(t * 8 + 1e-6) % 4;
/** 0 = ink, 0.5 = wash, 1 = paper */
export const tone = (th: Theme, v: number) => (v < 0.5 ? mix(th.ink!, th.wash!, clamp(v) * 2) : mix(th.wash!, th.paper!, (clamp(v) - 0.5) * 2));

export interface Brush { w: number; color: string; seed?: number; b?: number; from?: number; to?: number; rough?: number }
/** A brush stroke whose width swells and thins: from/to are the relative widths at its two ends. */
export const brush = (g: G, pts: P[], o: Brush) => {
  if (pts.length < 2) return;
  const p = resample(pts, Math.max(5, Math.min(16, o.w * 1.2)), 220), n = p.length, seed = (o.seed ?? 0) * 13 + (o.b ?? 0) * 101, r = o.rough ?? 1, a = o.from ?? 0.35, z = o.to ?? 0.25;
  const L: P[] = [], R: P[] = [];
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1), q = p[Math.max(0, i - 1)]!, s = p[Math.min(n - 1, i + 1)]!, dx = s[0] - q[0], dy = s[1] - q[1], l = Math.hypot(dx, dy) || 1;
    const nx = -dy / l, ny = dx / l, body = Math.sin(Math.PI * clamp(u, 0.001, 0.999)) ** 0.6, w = (o.w / 2) * (lerp(a, z, u) + (1 - lerp(a, z, u)) * body) * (1 + noise(i * 0.55, seed) * 0.28 * r);
    const jx = noise(i * 0.32, seed + 3) * r * 1.3, jy = noise(i * 0.32, seed + 4) * r * 1.3;
    L.push([p[i]![0] + nx * w + jx, p[i]![1] + ny * w + jy]); R.push([p[i]![0] - nx * w + jx, p[i]![1] - ny * w + jy]);
  }
  g.fillStyle = o.color; trace(g, [...L, ...R.reverse()], true); g.fill();
};
export interface Fill { fill: string; seed?: number; b?: number; rough?: number; step?: number }
/** Path of a closed shape cut by an unsteady hand. */
export const roughen = (pts: P[], o: { seed?: number; b?: number; rough?: number; step?: number }): P[] => {
  const len = lengthOf(pts), p = resample(pts, o.step ?? Math.max(1.2, Math.min(14, len / 34)), 400), r = (o.rough ?? 1) * Math.min(2.4, len / 140), s = (o.seed ?? 0) * 17 + (o.b ?? 0) * 101;
  return p.map(([x, y], i) => [x + noise(i * 0.45, s) * r, y + noise(i * 0.45, s + 7) * r]);
};
export const blob = (g: G, pts: P[], o: Fill) => { if (pts.length < 3) return; g.fillStyle = o.fill; trace(g, roughen(pts, o), true); g.fill(); };
/** Parallel tapering strokes clipped to a shape: the style's shading. */
export const hatch = (g: G, shape: P[], o: { angle: number; gap: number; w: number; color: string; seed: number; from?: number; to?: number }) => saved(g, () => {
  trace(g, shape, true); g.clip();
  const bb = bounds([shape]), c: P = [(bb.x0 + bb.x1) / 2, (bb.y0 + bb.y1) / 2], R = Math.hypot(bb.w, bb.h) / 2, r = rng("hatch", o.seed), ca = Math.cos(o.angle), sa = Math.sin(o.angle);
  const a = o.from ?? 0, z = o.to ?? 1, n = Math.min(260, Math.ceil((2 * R) / o.gap));
  for (let i = 0; i < n * z; i++) {
    if (i < n * a) continue;
    const d = -R + i * o.gap + r.range(-0.3, 0.3) * o.gap, u0 = -R * r.range(0.7, 1), u1 = R * r.range(0.1, 1);
    brush(g, [[c[0] + ca * u0 - sa * d, c[1] + sa * u0 + ca * d], [c[0] + ca * u1 - sa * d, c[1] + sa * u1 + ca * d]], { w: o.w, color: o.color, seed: o.seed + i, from: 0.5, to: 0.05 });
  }
});
/** Uneven watery wash across a rectangle. */
export const wash = (g: G, x: number, y: number, w: number, h: number, top: string, bottom: string, seed: number, streak = 0.05) => {
  const gr = g.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, top); gr.addColorStop(1, bottom); g.fillStyle = gr; g.fillRect(x, y, w, h);
  saved(g, () => {
    g.beginPath(); g.rect(x, y, w, h); g.clip();
    const r = rng("wash", seed);
    for (let i = 0; i < 46; i++) {
      const cy = y + r() * h, l = w * r.range(0.25, 0.9), cx = x + r() * w - l / 2, up = r.chance(0.5);
      g.globalAlpha = r.range(0.3, 1) * streak;
      brush(g, Array.from({ length: 9 }, (_, k): P => [cx + (l * k) / 8, cy + fbm(k * 0.7 + i, seed) * 26]), { w: r.range(20, 120), color: up ? "#ffffff" : "#000000", seed: i + seed, rough: 6 });
    }
  });
};

/** Draw onto a transparent sheet, then stamp it with a thin lit edge so black figures separate from dark rooms. */
export const lit = (g: G, box: { x: number; y: number; w: number; h: number }, o: { rim: string; side: number; width: number; alpha?: number }, draw: (g: G) => void, details?: (g: G) => void) => {
  const k = 1, s = canvas(box.w * k, box.h * k); s.g.translate(-box.x, -box.y); draw(s.g);
  const e = canvas(s.c.width, s.c.height); e.g.drawImage(s.c, 0, 0); e.g.globalCompositeOperation = "source-in"; e.g.fillStyle = o.rim; e.g.fillRect(0, 0, e.c.width, e.c.height);
  saved(g, () => { g.globalAlpha *= o.alpha ?? 0.9; g.drawImage(e.c, box.x + o.side * o.width, box.y - o.width * 0.7); });
  g.drawImage(s.c, box.x, box.y);
  details?.(g);
};

/** Paper grain, specks and vignette. Three sheets cycle slowly so the page breathes. */
const sheets = new Map<string, Canvas[]>();
export const paperOverlay = (g: G, time: number, th: Theme, seed: number) => {
  const key = `${th.ink}${th.paper}${seed}`;
  let s = sheets.get(key);
  if (!s) {
    s = [0, 1, 2].map((k) => {
      const n = 360, small = canvas(n, n), img = small.g.createImageData(n, n), r = rng("grain", seed, k);
      for (let i = 0; i < n * n; i++) { const v = r() - 0.5, up = v > 0 ? 235 : 0; img.data[i * 4] = up; img.data[i * 4 + 1] = up * 0.95; img.data[i * 4 + 2] = up * 0.84; img.data[i * 4 + 3] = Math.abs(v) ** 1.6 * 58; }
      small.g.putImageData(img, 0, 0);
      const { c, g: q } = canvas(W, H);
      for (let y = 0; y < H; y += n * 1.5) for (let x = 0; x < W; x += n * 1.5) q.drawImage(small.c, x, y, n * 1.5, n * 1.5);
      for (let i = 0; i < 26; i++) { q.globalAlpha = r.range(0.05, 0.3); q.fillStyle = r.chance(0.6) ? th.ink! : th.paper!; q.beginPath(); q.arc(r() * W, r() * H, r.range(0.8, 3.4), 0, TAU); q.fill(); }
      for (let i = 0; i < 4; i++) { q.globalAlpha = 0.1; const x = r() * W, y = r() * H; brush(q, [[x, y], [x + r.range(-60, 60), y + r.range(80, 300)]], { w: 2, color: th.paper!, seed: i }); }
      q.globalAlpha = 1;
      const v = q.createRadialGradient(W / 2, H * 0.42, H * 0.28, W / 2, H * 0.46, H * 0.66); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,0.42)"); q.fillStyle = v; q.fillRect(0, 0, W, H);
      return c;
    });
    sheets.clear(); sheets.set(key, s);
  }
  g.drawImage(s[Math.floor(time * 6) % 3]!, 0, 0);
};
