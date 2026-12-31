import { saved, H, W } from "../../engine/canvas.ts";
import { alpha, lerp, noise, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import type { SceneCtx } from "../../engine/style.ts";
import { blob, boil, brush, tone } from "./pen.ts";

/** What lies in front of the picture, below the captions: drifting mist and one of four dressings that stays the same through a video. `out` 0..1 puts candles out. Nothing here matters to the story. */
export const drawForeground = (c: SceneCtx<any>, out = 0) => {
  const { g, t, theme: th, videoSeed } = c, b = boil(t), r = rng("front", videoSeed), kind = videoSeed % 4;
  saved(g, () => {
    for (let i = 0; i < 6; i++) { const x = ((i * 260 + t * (14 + i * 5) + 9999) % (W + 700)) - 350, y = H * (0.86 + 0.02 * (i % 3)) + noise(t * 0.2, i) * 18, rx = 430; saved(g, () => { g.translate(x, y); g.scale(1, 0.24); const q = g.createRadialGradient(0, 0, 0, 0, 0, rx); q.addColorStop(0, alpha(tone(th, 0.5), 0.34 * (1 - out * 0.6))); q.addColorStop(1, alpha(tone(th, 0.5), 0)); g.fillStyle = q; g.fillRect(-rx, -rx, rx * 2, rx * 2); }); }
    const ink = tone(th, 0.02), rim = tone(th, 0.34), ground = (x: number) => H * 0.945 + noise(x * 0.006, videoSeed % 97) * 34;
    blob(g, [[-60, H + 80], ...Array.from({ length: 24 }, (_, i): P => { const x = lerp(-60, W + 60, i / 23); return [x, ground(x)]; }), [W + 60, H + 80]], { fill: ink, seed: 3, b, rough: 1.4 });
    if (kind === 0) for (let i = 0; i < 9; i++) { // candles left burning on the floor
      const x = 50 + i * 118 + r.range(-34, 34), h = r.range(46, 190) * (Math.abs(i - 4) / 6 + 0.45), y = ground(x) + 24, w = r.range(26, 40), fl = noise(t * 8 + i * 3, i), glow = (1 - out) * (0.9 + fl * 0.1), top = y - h;
      if (glow > 0.02) { const q = g.createRadialGradient(x, top - 20, 4, x, top - 20, 150); q.addColorStop(0, alpha(th.lamp!, 0.42 * glow)); q.addColorStop(1, alpha(th.lamp!, 0)); g.fillStyle = q; g.fillRect(x - 150, top - 170, 300, 300); }
      blob(g, [[x - w / 2, top + 6], [x, top], [x + w / 2, top + 4], [x + w * 0.62, y], [x - w * 0.62, y]], { fill: tone(th, 0.8), seed: i, b, rough: 1 }); brush(g, [[x + w * 0.3, top + 12], [x + w * 0.34, y]], { w: w * 0.36, color: tone(th, 0.5), seed: i, b }); brush(g, [[x, top], [x + 2, top - 13]], { w: 5, color: ink, seed: i });
      if (glow > 0.05) blob(g, spline([[x, top - 5], [x - 10, top - 19], [x + fl * 8, top - 50 * glow], [x + 10, top - 19]], true), { fill: th.lamp!, seed: i, b, rough: 0.6 });
      else brush(g, spline([[x, top - 12], [x + 9 + fl * 6, top - 50], [x - 5, top - 90]]), { w: 5, color: tone(th, 0.4), seed: i, b });
    }
    else if (kind === 1) for (let i = 0; i < 4; i++) { // briars
      const s = i % 2 ? -1 : 1, x0 = s > 0 ? -40 : W + 40, len = r.range(480, 760), lift = r.range(90, 250), pts = spline([[x0, H * 0.985], [x0 + s * len * 0.4, H * 0.955 - lift], [x0 + s * len * 0.8, H * 0.95 - lift * 0.35], [x0 + s * len, H * 0.965 - lift * 0.55]]).map(([x, y]): P => [x, y + noise(t * 0.5 + x * 0.004, i) * 7]);
      brush(g, pts.map(([x, y]): P => [x - 2, y - 6]), { w: 27, color: rim, seed: i, b, from: 1, to: 0.15 }); brush(g, pts, { w: 25, color: ink, seed: i, b, from: 1, to: 0.15 }); for (let j = 3; j < pts.length - 2; j += 3) { const p = pts[j]!, k = j % 2 ? 1 : -1; brush(g, [p, [p[0] + 13, p[1] + k * 36]], { w: 13, color: ink, seed: j, b, from: 1, to: 0.05 }); }
    }
    else if (kind === 2) { // leaning markers in long grass
      for (let i = 0; i < 4; i++) { const x = 110 + i * 270 + r.range(-50, 50), h = r.range(110, 190), w = r.range(80, 116), y = ground(x) + 40, a = r.range(-0.16, 0.16); saved(g, () => { g.translate(x, y); g.rotate(a); const slab = (d: number): P[] => [[-w / 2 - d, 0], ...ellipse(0, -h, w / 2 + d, w / 2.6 + d, 16, -Math.PI, 0), [w / 2 + d, 0]]; blob(g, slab(4), { fill: rim, seed: i, b }); blob(g, slab(0).map(([u, v]): P => [u - 4, v + 6]), { fill: tone(th, 0.07), seed: i, b }); }); }
      for (let i = 0; i < 40; i++) { const x = (i / 39) * W + r.range(-14, 14), h = r.range(34, 110), y = ground(x) + 20, s = noise(t * 0.8 + x * 0.004, 3) * 16; brush(g, spline([[x, y], [x + s * 0.4, y - h * 0.6], [x + s + r.range(-18, 18), y - h]]), { w: 11, color: i % 3 ? ink : tone(th, 0.16), seed: i, b, from: 1, to: 0.05 }); }
    }
    else { // still water with rings spreading in it
      for (let i = 0; i < 4; i++) { const u = (t * 0.22 + i * 0.27 + r()) % 1, x = r.range(120, W - 120), y = H * (0.955 + i * 0.011); saved(g, () => { g.globalAlpha = 1 - u; g.strokeStyle = tone(th, 0.5); g.lineWidth = 4; g.beginPath(); g.ellipse(x, y, 30 + u * 190, 6 + u * 24, 0, 0, TAU); g.stroke(); }); }
      for (let i = 0; i < 13; i++) { const s = i % 2 ? 1 : -1, x = (s > 0 ? W - 20 : 20) - s * r() * 250, h = r.range(130, 330), y = H * 0.985, q = noise(t * 0.6 + i, 4) * 14; brush(g, spline([[x, y], [x + q * 0.5, y - h * 0.5], [x + q, y - h]]), { w: 11, color: ink, seed: i, b, from: 1, to: 0.4 }); if (i % 3 === 0) brush(g, [[x + q, y - h + 4], [x + q + 2, y - h - 62]], { w: 26, color: tone(th, 0.1), seed: i, b, from: 0.8, to: 0.7 }); }
    }
  });
};
