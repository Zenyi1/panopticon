// Reads the lettering off finished pictures, as it is painted: what the frame cuts off, and what is written over something else.
import type { Narration, Script } from "@pan/core";
import { H, W } from "../src/engine/canvas.ts";
import { buildShots, Painter, punchAt, themeFor } from "../src/engine/frames.ts";
import { hash } from "../src/engine/math.ts";
import type { StyleDef } from "../src/engine/style.ts";
import { lettering } from "../src/engine/canvas.ts";

interface Piece { key: string; text: string; x0: number; x1: number; y0: number; y1: number }
export const readLettering = async (style: StyleDef, script: Script, narration: Narration, o: { seed?: string; gap?: number } = {}) => {
  /* fonts are left to the engine, as in a render worker */ const seed = o.seed ?? "lettering", shots = buildShots(style, script, narration, seed), P = new Painter(style, shots, themeFor(style, {}), hash(seed)) as any, cut = new Map<string, number>(), over = new Map<string, number>(); let pieces: Piece[] = [], read = 0, drawn = 0;
  for (const g of [P.a.g, P.big.g]) { const fill = g.fillText.bind(g); g.fillText = (s: string, x: number, y: number, ...rest: unknown[]) => {
    fill(s, x, y, ...rest); if (g.globalAlpha < 0.35 || !s.trim()) return; const m = g.getTransform(), q = g.measureText(s), xs: number[] = [], ys: number[] = [];
    for (const u of [x - q.actualBoundingBoxLeft, x + q.actualBoundingBoxRight]) for (const v of [y - q.actualBoundingBoxAscent, y + q.actualBoundingBoxDescent]) { xs.push(m.a * u + m.c * v + m.e); ys.push(m.b * u + m.d * v + m.f); }
    const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }, key = `${lettering.piece}|${[m.a, m.b, m.e, m.f].map((n) => n.toFixed(2))}|${g.font}`, last = pieces[pieces.length - 1];
    if (last && (last.key === key || (lettering.piece && last.key.startsWith(`${lettering.piece}|`)))) { last.text += s.length > 1 || last.text.endsWith(" ") ? ` ${s}` : s; last.x0 = Math.min(last.x0, b.x0); last.x1 = Math.max(last.x1, b.x1); last.y0 = Math.min(last.y0, b.y0); last.y1 = Math.max(last.y1, b.y1); } else pieces.push({ key, text: s, ...b });
  }; }
  for (const s of shots) for (let t = 0.05; t < s.dur; t += o.gap ?? 0.15) {
    if (++drawn % 12 === 0) await new Promise((ok) => setImmediate(ok)); /* lets finished pictures go */ pieces = []; P.scene(P.a, s, t); const { z, fx } = punchAt(style, s, t), at = `beat ${s.beat + 1} shot ${s.index} ${s.scene.id}`; read += pieces.length;
    if (z > 1.001) for (const q of pieces) { q.x0 = (q.x0 - W * fx) * z + W * fx; q.x1 = (q.x1 - W * fx) * z + W * fx; q.y0 = (q.y0 - H * 0.36) * z + H * 0.36; q.y1 = (q.y1 - H * 0.36) * z + H * 0.36; }
    const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
    for (const q of pieces) if ((q.x0 < 0 || q.x1 > W || q.y0 < 0) && q.x1 > 0 && q.x0 < W && q.y1 > 0) add(cut, `${at}: "${q.text}"`);
    pieces.forEach((a, i) => pieces.slice(i + 1).forEach((b) => { const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0); if (w > 3 && h > 3 && (w * h) / Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) > 0.04) add(over, `${at}: "${a.text}" and "${b.text}"`); }));
  }
  const list = (m: Map<string, number>) => [...m].map(([k, n]) => `${k} x${n}`); return { read, cut: list(cut), over: list(over) };
};
