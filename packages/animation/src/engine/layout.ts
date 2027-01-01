import type { Narration, Script } from "@pan/core";
import { canvas, loadFonts, W, H } from "./canvas.ts";
import { buildShots, contextOf } from "./frames.ts";
import type { StyleDef } from "./style.ts";

/** Believable word timings from the text alone, for checks made before there is a voice. */
export const estimateNarration = (script: Script): Narration => {
  let t = 0.1; const beats = script.beats.map((b) => { const start = t, words = b.narration.split(/\s+/).filter(Boolean).map((text) => { const d = Math.min(0.75, 0.12 + text.length * 0.045), w = { text, start: t, end: t + d }; t += d + (/[.!?]$/.test(text) ? 0.42 : /[,:;]$/.test(text) ? 0.22 : 0.05); return w; }); const end = t; t += (b.holdSeconds ?? 0) + 0.12; return { beatId: b.id, start, end, words }; });
  return { wavPath: "", durationSec: t + 0.3, beats };
};
/** What a viewer could not see or read, beat by beat, found by staging the script without painting it. */
export const layoutProblems = (style: StyleDef, script: Script): string[] => {
  loadFonts(); const shots = buildShots(style, script, estimateNarration(script), "layout", true), g = canvas(W / 8, H / 8).g;
  return shots.flatMap((s) => { if (!s.scene.check) return []; const kept = new Map<string, unknown>(); return s.scene.check({ g, ...contextOf(shots, s, style.theme, 1, s.dur, (k, make) => { if (!kept.has(k)) kept.set(k, make()); return kept.get(k) as any; }) }).slice(0, 3).map((m) => `beat ${s.beat + 1} (${script.beats[s.beat]!.id}) ${s.scene.id}: ${m}`); });
};
