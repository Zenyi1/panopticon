import { canvas, FPS } from "../src/engine/canvas.ts";
import type { Painter } from "../src/engine/frames.ts";

const w = 27, h = 48, lin = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
/**
 * The most flashes in any second between two times, by the usual photosensitivity rule: a flash is a pair of opposing
 * changes in relative luminance of 10% or more (the darker side below 0.8) over a quarter of the picture.
 */
export const flashesPerSecond = async (paint: Pick<Painter, "frame">, from: number, to: number) => {
  const s = canvas(w, h), n = w * h, ref = new Float64Array(n), dir = new Int8Array(n), moves: { f: number; d: number; cells: Set<number> }[] = []; s.g.imageSmoothingEnabled = true; s.g.imageSmoothingQuality = "high"; // a cell is an average, or fine hatching reads as flicker
  const F0 = Math.round(from * FPS), F1 = Math.round(to * FPS); let biggest = 0;
  for (let f = F0; f < F1; f++) {
    if (f % 8 === 0) await new Promise((r) => setImmediate(r)); // canvases are only freed between turns of the event loop
    s.g.drawImage(paint.frame(f / FPS), 0, 0, w, h); const d = s.g.getImageData(0, 0, w, h).data, up: number[] = [], down: number[] = [];
    for (let i = 0; i < n; i++) { const L = 0.2126 * lin[d[i * 4]!]! + 0.7152 * lin[d[i * 4 + 1]!]! + 0.0722 * lin[d[i * 4 + 2]!]!; if (f === F0) { ref[i] = L; continue; }
      const c = L - ref[i]!; if (dir[i]! !== 0 && Math.sign(c) === dir[i]) { ref[i] = L; continue; } if (Math.abs(c) >= 0.1 && Math.min(L, ref[i]!) < 0.8) { dir[i] = Math.sign(c); ref[i] = L; (c > 0 ? up : down).push(i); } }
    for (const [k, l] of [[1, up], [-1, down]] as const) if (l.length) moves.push({ f, d: k, cells: new Set(l) });
  }
  // changes of one direction within a tenth of a second belong together
  const events: { f: number; d: number }[] = [];
  for (const k of [1, -1]) { const l = moves.filter((m) => m.d === k); for (let i = 0; i < l.length; i++) { const u = new Set<number>(); let j = i; for (; j < l.length && l[j]!.f - l[i]!.f <= 3; j++) for (const q of l[j]!.cells) u.add(q); biggest = Math.max(biggest, u.size / n); if (u.size >= n * 0.25) { events.push({ f: l[i]!.f, d: k }); i = j - 1; } } }
  events.sort((a, b) => a.f - b.f); let worst = 0;
  for (const e of events) { const l = events.filter((q) => q.f >= e.f && q.f < e.f + FPS); worst = Math.max(worst, Math.min(l.filter((q) => q.d > 0).length, l.filter((q) => q.d < 0).length)); }
  return { worst, biggest };
};
