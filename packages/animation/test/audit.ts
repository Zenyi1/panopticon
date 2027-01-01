// Looks through the finished pictures of a script, automatic cuts included, for lettering on faces and for faces cut off.
import type { Narration, Script } from "@pan/core";
import { onScreen } from "../src/engine/acting.ts";
import { canvas } from "../src/engine/canvas.ts";
import { faceLost, shared, type Box } from "../src/engine/faces.ts";
import { buildShots, contextOf } from "../src/engine/frames.ts";
import type { StyleDef } from "../src/engine/style.ts";
import * as ink from "../src/styles/ink-noir/stage.ts";
import * as stick from "../src/styles/stick-deadpan/stage.ts";

const size = (b: Box) => (b.x1 - b.x0) * (b.y1 - b.y0);
export const audit = (style: StyleDef, script: Script, narration: Narration, seed = "audit") => {
  const shots = buildShots(style, script, narration, seed), g = canvas(16, 16).g, covered: string[] = [], cut: string[] = []; let pictures = 0, lettered = 0;
  for (const s of shots) {
    if (!["stage", "ending"].includes(s.scene.id) || !s.params.actors) continue; pictures++;
    const kept = new Map<string, unknown>(), at = (t: number): any => contextOf(shots, s, style.theme, 1, t, (k, make) => { if (!kept.has(k)) kept.set(k, make()); return kept.get(k) as any; }), c = { g, ...at(0) }, look = style.id === "ink-noir" ? ink : stick, where = `beat ${s.beat + 1} shot ${s.index}${s.params.frame ? ` ${s.params.frame}` : ""}`;
    const text: { box: Box; s: number; e: number; text: string }[] = style.id === "ink-noir" ? (({ words, says }) => [...words, ...says.values()].map((q) => ({ box: { x0: q.x - q.w / 2, x1: q.x + q.w / 2, y0: q.y - q.h / 2, y1: q.y + q.h / 2 }, s: q.from, e: q.to, text: q.text })))(ink.layText(c)) : (({ placed, says }) => [...placed.map((q, i) => ({ ...q, text: s.params.labels[i].text })), ...says.values()])(stick.layText(c));
    if (text.length) lettered++; let n = 0, lost = 0; const hit = new Set<string>();
    for (let t = 0.02; t < s.dur; t += 0.07) {
      const v = (look.blocking as any)(c, t); for (const q of text) if (t >= q.s && t <= q.e) for (const f of v.faces) if (f.alpha > 0.3) { const b = onScreen(v.cam, f), k = shared(q.box, b) / Math.min(size(q.box), size(b)); if (k > 0.04) hit.add(`${where}: "${q.text}" covers ${Math.round(k * 100)}% of ${f.name || "a face"}`.replace(/\d+%/, "part")); }
      if (v.main && v.main.x > 120 && v.main.x < 960 && s.params.frame) { n++; if (faceLost(v.cam, v.main) > 0.05) lost++; }
    }
    covered.push(...hit); if (n && lost / n > 0.1) cut.push(`${where}: ${lost}/${n}`);
  }
  return { pictures, lettered, covered, cut };
};
