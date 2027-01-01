import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from "@napi-rs/canvas";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { P } from "./math.ts";

export type G = SKRSContext2D;
export type { Canvas };
export const W = 1080, H = 1920, FPS = 30;
/** x/y stage units (percent of frame) to pixels. */
export const X = (p: number) => (p / 100) * W;
export const Y = (p: number) => (p / 100) * H;

export const canvas = (w: number, h: number): { c: Canvas; g: G } => { const c = createCanvas(Math.ceil(w), Math.ceil(h)); return { c, g: c.getContext("2d") }; };

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../assets/fonts");
const FONTS: Record<string, [string, string]> = {
  GrenzeM: ["grenze", "500"], GrenzeB: ["grenze", "700"], GrenzeX: ["grenze", "800"],
  Gotisch: ["grenze-gotisch", "600"], GotischX: ["grenze-gotisch", "800"],
  Bric: ["bricolage-grotesque", "500"], BricB: ["bricolage-grotesque", "700"], BricX: ["bricolage-grotesque", "800"],
  Mali: ["mali", "500"], MaliB: ["mali", "700"],
};
const KATEX = { KMain: "Main-Regular", KMainB: "Main-Bold", KMath: "Math-Italic", KSize: "Size2-Regular", KAms: "AMS-Regular" };
let loaded = false;
export const loadFonts = () => {
  if (loaded) return;
  loaded = true;
  const reg = (file: string, name: string) => { if (!existsSync(file) || !GlobalFonts.registerFromPath(file, name)) throw new Error(`font missing: ${file}`); };
  for (const [name, [dir, w]] of Object.entries(FONTS)) for (const [sub, sfx] of [["latin", ""], ["latin-ext", "Ext"]]) reg(join(DIR, dir, `${dir}-${sub}-${w}-normal.woff2`), name + sfx);
  for (const [name, f] of Object.entries(KATEX)) reg(join(DIR, "katex", `KaTeX_${f}.ttf`), name);
};
export const font = (name: string, px: number) => (FONTS[name] ? `${px}px ${name}, ${name}Ext, KMain` : `${px}px ${name}, KMain`);

export const trace = (g: G, p: P[], close = false) => {
  g.beginPath();
  for (let i = 0; i < p.length; i++) i ? g.lineTo(p[i]![0], p[i]![1]) : g.moveTo(p[0]![0], p[0]![1]);
  if (close) g.closePath();
};
/** Counts pieces of writing made of many strokes of text, so that a test reading the pictures can tell them apart. */
export const lettering = { piece: 0 };
export const saved = (g: G, f: () => void) => { g.save(); try { f(); } finally { g.restore(); } };

export const wrap = (g: G, text: string, maxW: number): string[] => {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${w}` : w;
      if (line && g.measureText(next).width > maxW) { out.push(line); line = w; } else line = next;
    }
    out.push(line);
  }
  return out;
};
/** Largest font size (<= max) at which the text wraps inside the box. Leaves g.font set. */
export const fit = (g: G, name: string, text: string, maxW: number, maxH: number, max: number, min = 18, lh = 1.12) => {
  let size = max, lines: string[] = [];
  for (; size >= min; size = size * 0.94 - 0.5) {
    g.font = font(name, size);
    lines = wrap(g, text, maxW);
    if (lines.length * size * lh <= maxH && lines.every((l) => g.measureText(l).width <= maxW)) break;
  }
  return { size, lines, lh: size * lh };
};
