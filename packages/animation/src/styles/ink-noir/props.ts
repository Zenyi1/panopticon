import { canvas, fit, font, saved, type G } from "../../engine/canvas.ts";
import { mix, type P } from "../../engine/math.ts";
import { propOf } from "../../engine/props.ts";
import type { Theme } from "../../engine/style.ts";
import { blob, brush, hatch, lit, tone } from "./pen.ts";

const LIGHTS = new Set(["candle", "lantern", "campfire", "lamp-post", "table-lamp", "window", "house", "lighthouse", "radio", "television"]);
// middling greys would sink into the backgrounds, so push objects dark or pale
const T = (v: number) => (v < 0.62 ? v * 0.55 : v * 0.92);
/** Prop standing on 0,0. `u` = height of a person in pixels. `set` 0..1 opens a door. */
export const drawProp = (g: G, name: string, u: number, o: { b: number; th: Theme; rim: string; side: number; seed: number; set: number; label?: string }) => {
  const { size, parts } = propOf(name), s = (size * u) / 100, { b, th } = o, M = (p: P): P => [(p[0] - 50) * s, (p[1] - 100) * s];
  const paint = (q: G, from: number) => parts.forEach((part, i) => {
    if (i < from) return;
    const lines = part.lines.map((l) => l.map(M));
    if (part.tone === null) { for (const l of lines) brush(q, l, { w: Math.max(2.2, s * 2.2), color: tone(th, 0.03), seed: i + o.seed, b, from: 0.8, to: 0.7 }); return; }
    const glow = part.colour === "yellow" && part.tone > 0.85 && LIGHTS.has(name), fill = glow ? th.lamp! : part.colour === "red" && part.tone > 0.28 ? th.accent! : part.colour === "orange" && name === "campfire" ? mix(th.accent!, th.lamp!, 0.45) : tone(th, T(part.tone));
    for (const l of lines) { blob(q, l, { fill, seed: i + o.seed, b, rough: Math.min(1.2, s / 2.5) }); if (!glow && part.tone > 0.12 && size * u > 160 && i < 2) hatch(q, l, { angle: -1.05, gap: 13, w: 3, color: tone(th, T(part.tone) * 0.45), seed: i + o.seed, from: 0, to: 0.42 }); }
  });
  const box = { x: -75 * s - 20, y: -140 * s - 20, w: 135 * s + 40, h: 142 * s + 34 };
  if (name === "door" && o.set > 0.02) { // swings open onto darkness
    lit(g, box, { rim: o.rim, side: o.side, width: 2.5 }, (q) => { blob(q, parts[0]!.lines[0]!.map(M), { fill: tone(th, 0.06), seed: 1, b }); blob(q, [[-30 * s, -95 * s], [30 * s, -95 * s], [30 * s, 0], [-30 * s, 0]], { fill: "#000000", seed: 2, b }); });
    saved(g, () => { g.translate(-30 * s, 0); g.transform(1 - o.set * 0.72, -o.set * 0.1, 0, 1, 0, 0); g.translate(30 * s, 0); paint(g, 1); });
    return;
  }
  lit(g, box, { rim: o.rim, side: o.side, width: Math.max(1.6, Math.min(3.5, s * 0.9)) }, (q) => paint(q, 0));
  if (o.label) saved(g, () => { g.translate(0, -labelUp(name) * s); const f = fitLabel(g, o.label!, s); g.fillStyle = tone(th, name === "gravestone" ? 0.05 : 0.95); g.textAlign = "center"; f.lines.forEach((l, i) => g.fillText(l, 0, (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.33)); });
};
/** The lettering of a labelled prop: where its middle is above the foot, and how large it comes out. */
export const signBox = (name: string, label: string, u: number) => { const s = (propOf(name).size * u) / 100, g = canvas(4, 4).g, f = fitLabel(g, label, s); g.font = font("Gotisch", f.size); return { up: labelUp(name) * s, w: Math.max(...f.lines.map((l) => g.measureText(l).width)) + 8, h: f.lines.length * f.lh }; };
const labelUp = (name: string) => ({ sign: 73, gravestone: 58, door: 74 }[name] ?? 45);
const fitLabel = (g: G, label: string, s: number) => fit(g, "Gotisch", label, Math.min(74 * s, 780), 34 * s, 30 * s, 10);
export interface SketchStroke { lines: P[][]; fill: string | null; line: string | null; width: number }
/** Free-hand drawing supplied by the writer as path data in a 100x100 box. */
export const drawSketch = (g: G, strokes: SketchStroke[], px: number, o: { b: number; seed: number; reveal: number }) => {
  const s = px / 100, M = (p: P): P => [(p[0] - 50) * s, (p[1] - 100) * s], n = strokes.length;
  strokes.forEach((k, i) => {
    const v = Math.max(0, Math.min(1, o.reveal * n - i)); if (v <= 0) return;
    for (const line of k.lines) {
      const pts = line.map(M);
      if (k.fill && pts.length > 2) saved(g, () => { g.globalAlpha *= Math.max(0, v * 2 - 1); blob(g, pts, { fill: k.fill!, seed: o.seed + i, b: o.b }); });
      if (k.line && k.width > 0) brush(g, v < 1 ? pts.slice(0, Math.max(2, Math.ceil(pts.length * Math.min(1, v * 1.6)))) : pts, { w: Math.max(2, k.width * s), color: k.line, seed: o.seed + i, b: o.b, from: 0.7, to: 0.6 });
    }
  });
};
