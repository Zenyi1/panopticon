import type { WordTiming } from "@pan/core";
import { font, saved, W, H, type G } from "./canvas.ts";
import { clamp, ease, hash } from "./math.ts";
import type { CaptionLook, Theme } from "./style.ts";

export interface CaptionChunk { start: number; end: number; words: WordTiming[] }
/** Short phrases: at most 4 words / 24 letters, broken at punctuation and pauses. */
export const chunkWords = (words: WordTiming[], shotEnd: number): CaptionChunk[] => {
  const out: CaptionChunk[] = [];
  let cur: WordTiming[] = [];
  const flush = () => { if (cur.length) out.push({ start: cur[0]!.start, end: cur[cur.length - 1]!.end, words: cur }); cur = []; };
  for (const w of words.filter((w) => /[\p{L}\p{N}]/u.test(w.text))) {
    const last = cur[cur.length - 1], len = cur.reduce((s, x) => s + x.text.length + 1, 0);
    if (last && (cur.length >= 4 || len + w.text.length > 24 || /[.!?;:…]["”’)]*$/.test(last.text) || (/,$/.test(last.text) && cur.length >= 2) || w.start - last.end > 0.45)) flush();
    cur.push(w);
  }
  flush();
  out.forEach((c, i) => { c.end = Math.min(out[i + 1]?.start ?? shotEnd, c.end + 0.7); });
  return out;
};
/** Captions sit centred at 71% of the height: above the bottom 20% and left of the right-hand buttons. */
export const CAPTION = { y: H * 0.71, maxW: 820, cx: W / 2 - 10, top: H * 0.655, bottom: H * 0.775 };
export const drawCaptions = (g: G, chunks: CaptionChunk[], time: number, look: CaptionLook, theme: Theme) => {
  const c = chunks.find((k) => time >= k.start - 0.04 && time < k.end);
  if (!c) return;
  const words = c.words.map((w) => (look.upper ? w.text.toUpperCase() : w.text));
  let live = -1; c.words.forEach((w, i) => { if (time >= w.start - 0.03 && time < w.end + 0.25) live = i; });
  let size = look.size, rows: number[][] = [], widths: number[] = [], space = 0;
  for (; size > 44; size -= 4) {
    g.font = font(look.font, size); space = size * 0.3; widths = words.map((w) => g.measureText(w).width);
    rows = [[]]; let x = 0;
    widths.forEach((w, i) => { if (rows[rows.length - 1]!.length && x + w > CAPTION.maxW) { rows.push([]); x = 0; } rows[rows.length - 1]!.push(i); x += w + space; });
    if (rows.length <= 2 && widths.every((w) => w <= CAPTION.maxW)) break;
  }
  saved(g, () => {
    g.textBaseline = "alphabetic"; g.textAlign = "left"; g.lineJoin = "round";
    const lh = size * 1.16, pop = 0.9 + 0.1 * ease("back", clamp((time - c.start + 0.04) / 0.16));
    g.translate(CAPTION.cx, CAPTION.y); g.scale(pop, pop);
    rows.forEach((row, r) => {
      const w = row.reduce((s, i) => s + widths[i]!, 0) + space * (row.length - 1);
      let x = -w / 2; const y = (r - (rows.length - 1) / 2) * lh + size * 0.34;
      for (const i of row) {
        const word = c.words[i]!, on = i === live, k = ease("out", clamp((time - word.start + 0.03) / 0.1));
        saved(g, () => {
          g.translate(x + widths[i]! / 2, y);
          if (look.wobble) g.rotate((((hash(word.text, i) % 100) - 50) / 50) * look.wobble);
          if (on) g.scale(1 + 0.05 * k, 1 + 0.05 * k);
          if (on && look.box) { g.fillStyle = look.box(theme); g.beginPath(); g.roundRect(-widths[i]! / 2 - size * 0.12, -size * 0.8, widths[i]! + size * 0.24, size * 1.08, size * 0.16); g.fill(); }
          else { g.strokeStyle = look.edge(theme); g.lineWidth = size * 0.24; g.strokeText(words[i]!, -widths[i]! / 2, 0); }
          g.fillStyle = on ? look.active(theme) : look.color(theme);
          g.fillText(words[i]!, -widths[i]! / 2, 0);
        });
        x += widths[i]! + space;
      }
    });
  });
};
