import { cover } from "../../engine/direct.ts";
import { rng } from "../../engine/math.ts";
import type { DirectCtx, Directed } from "../../engine/style.ts";
import { blocking, hOf, STIRS, type Stir } from "./stage.ts";

const INSIDE = ["room", "throne-room", "office", "library", "kitchen", "tavern", "lab", "prison", "church", "court", "bedroom", "cellar"];
/** Covers a stage deadpan: the joke's own pictures stay, with looks at faces, odd details and passers-by between them. The video ends on somebody looking at us. */
export const direct = (c: DirectCtx<any>): Directed[] => {
  const p = c.params, dur = c.dur, r = rng("stick-direct", c.seed, c.index), cue = (a: any) => c.cue(a), at = (t: number) => blocking(c as any, t), { items, st } = at(dur) as any, out: Directed[] = [], stirs: Stir[] = [], put = (t: number, params: any, o: Partial<Directed> = {}) => { out.push({ t, params, ...o }); };
  const pool = STIRS.filter((k) => (INSIDE.includes(p.setting) ? k !== "birds" && k !== "roll" : ["blank", "line", "space"].includes(p.setting) ? k === "plop" || k === "passer" : true)), busy = items.length > 6;
  const stir = (t: number) => { if (busy || stirs.length >= 2 || stirs.some((s) => Math.abs(cue(s.at) - t) < 1.6)) return; stirs.push({ at: c.abs(t), kind: pool[(c.seed + c.index * 3 + stirs.length) % pool.length]!, side: r.chance(0.5) ? 1 : -1 }); };
  const who = items.findIndex((x: any, i: number) => x.kind === "figure" && st[i].alpha > 0.5 && st[i].x > 5 && st[i].x < 95 && Math.abs(st[i].rot) < 30), stare = c.last && !p.still && who >= 0 && dur > 2.6 ? dur - 1.15 : dur;
  cover({ c, p, items, r, quiet: 1.95, cycle: ["close", "medium", "close", "low"], at, height: hOf as any, locked: false, letters: p.labels.map((l: any) => ({ from: cue(l.at), to: l.until === undefined ? dur + 1 : cue(l.until) })), put, out, stir, stirs, whip: p.mood === "busy" ? 0.35 : 0 }, 0, stare);
  if (stare < dur) put(stare, { ...p, camera: [], labels: [], stirs: [], frame: "close", onItem: who, turned: true });
  return out.sort((a, b) => a.t - b.t);
};
