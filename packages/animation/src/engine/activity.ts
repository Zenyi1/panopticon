import type { Narration, Script } from "@pan/core";
import { canvas } from "./canvas.ts";
import { buildShots, Painter, themeFor } from "./frames.ts";
import type { StyleDef } from "./style.ts";

export interface Activity { /** longest stretch in which nothing visibly new happens */ longestStaticSec: number; avgShotSec: number; changesPerMinute: number; /** where the longest stretch is */ quietestAt: number }
const GW = 27, GH = 48, FPS = 6;
/** Looks at the finished pictures, without captions or paper grain: a change is at least 1.5% of the frame turning visibly different within half a second. */
export const activityOf = async (style: StyleDef, script: Script, narration: Narration, seed = "0"): Promise<Activity> => {
  const shots = buildShots(style, script, narration, seed), paint = new Painter({ ...style, overlay: () => {} }, shots, themeFor(style, {}), 1), s = canvas(GW, GH), n = GW * GH, past: Float32Array[] = [], dur = narration.durationSec, marks: number[] = [0];
  s.g.imageSmoothingEnabled = true; s.g.imageSmoothingQuality = "high";
  for (let f = 0; f <= dur * FPS; f++) {
    if (f % 6 === 0) await new Promise((r) => setImmediate(r)); // canvases are only freed between turns of the event loop
    const t = Math.min(dur - 0.01, f / FPS); s.g.drawImage(paint.frame(t, false), 0, 0, GW, GH); const d = s.g.getImageData(0, 0, GW, GH).data, now = new Float32Array(n * 3); for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) now[i * 3 + k] = d[i * 4 + k]!;
    const was = past[past.length - 3]; if (was) { let c = 0; for (let i = 0; i < n; i++) if (Math.abs(now[i * 3]! - was[i * 3]!) + Math.abs(now[i * 3 + 1]! - was[i * 3 + 1]!) + Math.abs(now[i * 3 + 2]! - was[i * 3 + 2]!) > 42) c++; if (c >= n * 0.015) marks.push(t); }
    past.push(now); if (past.length > 3) past.shift();
  }
  let longest = 0, at = 0, changes = 0; [...marks, dur].forEach((m, i, a) => { if (!i) return; const gap = m - a[i - 1]!; if (gap > longest) { longest = gap; at = a[i - 1]!; } if (gap > 0.4 && i < a.length - 1) changes++; });
  // continuous movement counts as something new every second and a half
  for (let i = 1, from = 0; i < marks.length; i++) { if (marks[i]! - marks[i - 1]! > 0.4) from = marks[i]!; else if (marks[i]! - from >= 1.5) { changes++; from = marks[i]!; } }
  const r = (v: number) => Math.round(v * 100) / 100, cuts = shots.length; return { longestStaticSec: r(longest), avgShotSec: r(dur / cuts), changesPerMinute: r((changes / dur) * 60), quietestAt: r(at) };
};
