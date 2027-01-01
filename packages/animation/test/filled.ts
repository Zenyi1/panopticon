// How much of the picture a chalk drawing fills: its width against the frame, or its height against the space above the captions, whichever is larger.
import type { Narration, Script } from "@pan/core";
import { canvas, H, loadFonts, W } from "../src/engine/canvas.ts";
import { buildShots, contextOf } from "../src/engine/frames.ts";
import { subject, viewOf } from "../src/styles/chalk-vector/board.ts";
import { AREA } from "../src/styles/chalk-vector/draw.ts";
import { chalkVector } from "../src/styles/chalk-vector/index.ts";

export const filled = (script: Script, narration: Narration) => {
  loadFonts(); const shots = buildShots(chalkVector, script, narration, "filled"), g = canvas(W, H).g, out: { where: string; fill: number; middle: number; aimed: boolean; jump: number }[] = [];
  for (const s of shots) {
    if (s.scene.id !== "stage") continue; const kept = new Map<string, unknown>(), memo = <T>(k: string, make: () => T): T => { if (!kept.has(k)) kept.set(k, make()); return kept.get(k) as T; }; let last = 0;
    for (let t = 0.05; t < s.dur; t += 0.1) {
      const c = { g, ...contextOf(shots, s, chalkVector.theme, 1, t, memo) } as any, b = subject(c, t), { v } = viewOf(c), jump = last ? Math.abs(Math.log(v.s / last)) : 0; last = v.s; if (!b) continue;
      const cam = s.params.focus || s.params.steps.some((q: any) => q.do === "camera" && t >= s.cue(q.at)), k = v.s * 0.975;
      out.push({ where: `beat ${s.beat + 1} shot ${s.index} at ${t.toFixed(1)}`, fill: Math.max(((b.x1 - b.x0) * k) / W, ((b.y1 - b.y0) * k) / (H * 0.655)), middle: ((AREA.y0 + AREA.y1) / 2 + ((b.y0 + b.y1) / 2 - v.y) * k) / (H * 0.655), aimed: !!cam, jump });
    }
  }
  return out;
};
