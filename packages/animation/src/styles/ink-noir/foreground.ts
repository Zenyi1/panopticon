import { saved, H, W } from "../../engine/canvas.ts";
import { alpha, hash, lerp, noise, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import type { SceneCtx } from "../../engine/style.ts";
import { isInside, type Place } from "./places.ts";
import { blob, boil, brush, tone } from "./pen.ts";

const INDOORS = ["none", "none", "boards", "candles", "glass", "papers"] as const, OUTDOORS = ["none", "ground", "briars", "graves", "roots", "railings", "ground"] as const, WET = ["water", "water", "none", "roots"] as const, NOWHERE = ["none", "ground", "candles", "roots", "glass", "water", "railings", "papers"] as const;
export type Dressing = (typeof INDOORS | typeof OUTDOORS | typeof WET | typeof NOWHERE)[number];
/** What lies at the bottom of a picture: follows from the episode, the place and the kind of scene, so that it changes through an episode and from one to the next. */
export const dressing = (videoSeed: number, place: Place | undefined, template: string): Dressing => {
  const pool: readonly Dressing[] = !place || place === "void" ? NOWHERE : place === "shore" || place === "swamp" ? WET : isInside(place) ? INDOORS : OUTDOORS;
  return pool[hash("strip", videoSeed, place ?? "", template) % pool.length]!;
};
/** What lies in front of the picture, below the captions: mist, and sometimes ground with something on it. `out` 0..1 puts candles out. Nothing here matters to the story. */
export const drawForeground = (c: SceneCtx<any>, out = 0) => {
  const { g, t, theme: th } = c, b = boil(t), kind = dressing(c.videoSeed, c.params.place, c.template), videoSeed = hash(c.videoSeed, kind, c.template), r = rng("front", videoSeed), dir = videoSeed % 2 ? 1 : -1;
  saved(g, () => {
    for (let i = 0; i < 6; i++) { const x = ((i * 260 + dir * t * (14 + i * 5) + 9999) % (W + 700)) - 350, y = H * (0.86 + 0.02 * (i % 3)) + noise(t * 0.2, i) * 18, rx = 430; saved(g, () => { g.translate(x, y); g.scale(1, 0.24); const q = g.createRadialGradient(0, 0, 0, 0, 0, rx); q.addColorStop(0, alpha(tone(th, 0.5), 0.34 * (1 - out * 0.6))); q.addColorStop(1, alpha(tone(th, 0.5), 0)); g.fillStyle = q; g.fillRect(-rx, -rx, rx * 2, rx * 2); }); }
    if (kind === "none") return;
    const ink = tone(th, 0.02), rim = tone(th, 0.34), ground = (x: number) => H * 0.945 + noise(x * 0.006, videoSeed % 97) * (c.params.place && isInside(c.params.place) ? 5 : 34);
    blob(g, [[-60, H + 80], ...Array.from({ length: 24 }, (_, i): P => { const x = lerp(-60, W + 60, i / 23); return [x, ground(x)]; }), [W + 60, H + 80]], { fill: ink, seed: 3, b, rough: 1.4 });
    const lot = 3 + (videoSeed % 7); if (kind === "candles") for (let i = 0; i < lot; i++) { // candles left burning on the floor
      const x = (W * (i + 0.5)) / lot + r.range(-50, 50), h = r.range(46, 190) * r.range(0.5, 1), y = ground(x) + 24, w = r.range(26, 40), fl = noise(t * 8 + i * 3, i), glow = (1 - out) * (0.9 + fl * 0.1), top = y - h;
      if (glow > 0.02) { const q = g.createRadialGradient(x, top - 20, 4, x, top - 20, 150); q.addColorStop(0, alpha(th.lamp!, 0.42 * glow)); q.addColorStop(1, alpha(th.lamp!, 0)); g.fillStyle = q; g.fillRect(x - 150, top - 170, 300, 300); }
      blob(g, [[x - w / 2, top + 6], [x, top], [x + w / 2, top + 4], [x + w * 0.62, y], [x - w * 0.62, y]], { fill: tone(th, 0.8), seed: i, b, rough: 1 }); brush(g, [[x + w * 0.3, top + 12], [x + w * 0.34, y]], { w: w * 0.36, color: tone(th, 0.5), seed: i, b }); brush(g, [[x, top], [x + 2, top - 13]], { w: 5, color: ink, seed: i });
      if (glow > 0.05) blob(g, spline([[x, top - 5], [x - 10, top - 19], [x + fl * 8, top - 50 * glow], [x + 10, top - 19]], true), { fill: th.lamp!, seed: i, b, rough: 0.6 });
      else brush(g, spline([[x, top - 12], [x + 9 + fl * 6, top - 50], [x - 5, top - 90]]), { w: 5, color: tone(th, 0.4), seed: i, b });
    }
    else if (kind === "briars") for (let i = 0; i < 4; i++) { // briars
      const s = i % 2 ? -1 : 1, x0 = s > 0 ? -40 : W + 40, len = r.range(480, 760), lift = r.range(90, 250), pts = spline([[x0, H * 0.985], [x0 + s * len * 0.4, H * 0.955 - lift], [x0 + s * len * 0.8, H * 0.95 - lift * 0.35], [x0 + s * len, H * 0.965 - lift * 0.55]]).map(([x, y]): P => [x, y + noise(t * 0.5 + x * 0.004, i) * 7]);
      brush(g, pts.map(([x, y]): P => [x - 2, y - 6]), { w: 27, color: rim, seed: i, b, from: 1, to: 0.15 }); brush(g, pts, { w: 25, color: ink, seed: i, b, from: 1, to: 0.15 }); for (let j = 3; j < pts.length - 2; j += 3) { const p = pts[j]!, k = j % 2 ? 1 : -1; brush(g, [p, [p[0] + 13, p[1] + k * 36]], { w: 13, color: ink, seed: j, b, from: 1, to: 0.05 }); }
    }
    else if (kind === "graves") { // leaning markers in long grass
      for (let i = 0; i < 4; i++) { const x = 110 + i * 270 + r.range(-50, 50), h = r.range(110, 190), w = r.range(80, 116), y = ground(x) + 40, a = r.range(-0.16, 0.16); saved(g, () => { g.translate(x, y); g.rotate(a); const slab = (d: number): P[] => [[-w / 2 - d, 0], ...ellipse(0, -h, w / 2 + d, w / 2.6 + d, 16, -Math.PI, 0), [w / 2 + d, 0]]; blob(g, slab(4), { fill: rim, seed: i, b }); blob(g, slab(0).map(([u, v]): P => [u - 4, v + 6]), { fill: tone(th, 0.07), seed: i, b }); }); }
      for (let i = 0; i < 40; i++) { const x = (i / 39) * W + r.range(-14, 14), h = r.range(34, 110), y = ground(x) + 20, s = noise(t * 0.8 + x * 0.004, 3) * 16; brush(g, spline([[x, y], [x + s * 0.4, y - h * 0.6], [x + s + r.range(-18, 18), y - h]]), { w: 11, color: i % 3 ? ink : tone(th, 0.16), seed: i, b, from: 1, to: 0.05 }); }
    }
    else if (kind === "ground") for (let i = 0; i < 5 + (videoSeed % 5); i++) { const x = r.range(30, W - 30), z = r.range(16, 54), y = ground(x) + z * 0.3; blob(g, spline([[x - z, y], [x - z * 0.6, y - z * 0.7], [x + z * 0.3, y - z * 0.8], [x + z, y]], true), { fill: tone(th, 0.07), seed: i, b }); brush(g, spline([[x - z * 0.6, y - z * 0.66], [x + z * 0.3, y - z * 0.78], [x + z * 0.8, y - z * 0.2]]), { w: 4, color: rim, seed: i, b }); }
    else if (kind === "boards") { // floorboards running away from us, one of them lifted
      const vx = W * r.range(0.3, 0.7), y0 = H * 0.9, up = r.int(2, 6); blob(g, [[-60, y0], [W + 60, y0], [W + 60, H + 80], [-60, H + 80]], { fill: tone(th, 0.05), seed: 5, b, rough: 1 });
      for (let i = 0; i < 9; i++) { const u = (i - 4) * 210, x0 = vx + u * 0.72, x1 = vx + u * 1.25; brush(g, [[x0, y0 + 2], [x1, H + 30]], { w: 7, color: ink, seed: i, b, from: 0.5, to: 1 }); brush(g, [[x0 + 7, y0 + 2], [x1 + 10, H + 30]], { w: 3, color: rim, seed: i, b, from: 0.4, to: 1 }); if (i === up) blob(g, [[x0 + 8, y0 - 26], [x0 + 148, y0 - 34], [x0 + 190, H + 30], [x1 + 10, H + 30]], { fill: tone(th, 0.1), seed: 7, b }); for (const q of [0.3, 0.75]) { g.fillStyle = rim; g.beginPath(); g.arc(lerp(x0, x1, q) + 40, lerp(y0, H, q), 4, 0, TAU); g.fill(); } }
    }
    else if (kind === "glass") for (let i = 0; i < 16; i++) { const x = r.range(20, W - 20), z = r.range(16, 62), y = H * r.range(0.935, 0.985), a = r() * TAU, pts = [0, 1, 2].map((k): P => [x + Math.cos(a + k * 2.1) * z * r.range(0.6, 1.2), y + Math.sin(a + k * 2.1) * z * 0.45]); blob(g, [...pts, pts[0]!], { fill: tone(th, 0.16), seed: i, b }); brush(g, [pts[0]!, pts[1]!], { w: 3.5, color: tone(th, noise(t * 0.7 + i, 2) > 0.45 ? 0.85 : 0.45), seed: i, b }); }
    else if (kind === "papers") for (let i = 0; i < 6 + (videoSeed % 4); i++) { const x = r.range(40, W - 40), y = H * r.range(0.925, 0.985), a = r.range(-0.7, 0.7), w = r.range(70, 120); saved(g, () => { g.translate(x, y); g.scale(1, 0.5); g.rotate(a); blob(g, [[-w / 2, -w * 0.7], [w / 2, -w * 0.66], [w / 2, w * 0.7], [-w / 2, w * 0.66]], { fill: tone(th, r.range(0.34, 0.55)), seed: i, b }); for (let k = -2; k < 3; k++) brush(g, [[-w * 0.35, k * w * 0.22], [w * r.range(0, 0.36), k * w * 0.22]], { w: 5, color: tone(th, 0.16), seed: k + i, b }); }); }
    else if (kind === "roots") for (let i = 0; i < 7; i++) { // bare roots groping up out of the ground
      const s = i % 2 ? 1 : -1, x = (W * (i + 0.5)) / 7 + r.range(-50, 50), h = r.range(70, 240), y = H * 0.985, k = noise(t * 0.4 + i, 5) * 12, p = spline([[x, y], [x + s * 40, y - h * 0.5], [x + s * 10 + k, y - h * 0.85], [x + s * 90 + k, y - h]]); brush(g, p.map(([u, v]): P => [u - 2, v - 5]), { w: 25, color: rim, seed: i, b, from: 1, to: 0.1 }); brush(g, p, { w: 24, color: ink, seed: i, b, from: 1, to: 0.1 }); const q = p[Math.floor(p.length * 0.55)]!; brush(g, spline([q, [q[0] - s * 40, q[1] - h * 0.2], [q[0] - s * 52 + k, q[1] - h * 0.42]]), { w: 13, color: ink, seed: i + 9, b, from: 1, to: 0.1 });
    }
    else if (kind === "railings") { const gap = r.range(74, 104), miss = r.int(2, 8); for (let i = 0; i < 16; i++) { const x = i * gap - 20, y = H * 0.9 + noise(i, 3) * 14; if (x > W + 30 || i === miss) continue; const lean = i === miss + 1 ? 0.2 : 0; saved(g, () => { g.translate(x, H); g.rotate(lean); const l = H - y; brush(g, [[0, 20], [0, -l]], { w: 15, color: ink, seed: i, b, from: 1, to: 1 }); brush(g, [[5, 10], [5, -l]], { w: 3, color: rim, seed: i, b, from: 1, to: 1 }); blob(g, spline([[0, -l - 52], [15, -l - 16], [0, -l + 6], [-15, -l - 16]], true), { fill: ink, seed: i, b }); }); } brush(g, [[-20, H * 0.935], [W + 20, H * 0.938]], { w: 15, color: ink, seed: 3, b, from: 1, to: 1 }); brush(g, [[-20, H * 0.931], [W + 20, H * 0.934]], { w: 3, color: rim, seed: 4, b, from: 1, to: 1 }); }
    else { // still water with rings spreading in it
      for (let i = 0; i < 4; i++) { const u = (t * 0.22 + i * 0.27 + r()) % 1, x = r.range(120, W - 120), y = H * (0.955 + i * 0.011); saved(g, () => { g.globalAlpha = 1 - u; g.strokeStyle = tone(th, 0.5); g.lineWidth = 4; g.beginPath(); g.ellipse(x, y, 30 + u * 190, 6 + u * 24, 0, 0, TAU); g.stroke(); }); }
      for (let i = 0; i < 13; i++) { const s = i % 2 ? 1 : -1, x = (s > 0 ? W - 20 : 20) - s * r() * 250, h = r.range(130, 330), y = H * 0.985, q = noise(t * 0.6 + i, 4) * 14; brush(g, spline([[x, y], [x + q * 0.5, y - h * 0.5], [x + q, y - h]]), { w: 11, color: ink, seed: i, b, from: 1, to: 0.4 }); if (i % 3 === 0) brush(g, [[x + q, y - h + 4], [x + q + 2, y - h - 62]], { w: 26, color: tone(th, 0.1), seed: i, b, from: 0.8, to: 0.7 }); }
    }
  });
};
