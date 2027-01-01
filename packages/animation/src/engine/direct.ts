import { camAt, frameCam, type Cam, type Frame, type ItemState } from "./acting.ts";
import { H, W, X, Y } from "./canvas.ts";
import type { Face } from "./faces.ts";
import { clamp, hash, type Rng } from "./math.ts";
import { QUIET } from "./frames.ts";
import type { DirectCtx, Directed } from "./style.ts";

export interface Coverage {
  c: DirectCtx<any>; /** the stage as it is now */ p: any; items: any[]; r: Rng; quiet?: number; cycle: readonly Frame[];
  /** where everything is at a moment */ at(t: number): { st: ItemState[] }; height(it: any, s: ItemState): number;
  /** lettering that must stay where it is relative to the picture */ locked: boolean; letters: { from: number; to: number }[];
  put(t: number, params: any, o?: Partial<Directed>): void; out: Directed[];
  /** ask for a small thing to happen about now */ stir(t: number): void; stirs: unknown[]; whip: number;
}
const rank = (it: any) => (it.kind === "creature" ? 3 : it.kind ? 2 : it.strokes ? 1.5 : 1);

/** Covers a stretch a..b of a described stage the way an editor would: closer on whoever does something, back out, in on something else, and never long without news. */
export const cover = (o: Coverage, a: number, b: number, after: { target: number } | null = null) => {
  if (b - a < 0.12) return;
  const { c, p, items, r, put, stir, stirs } = o, cue = (x: any) => c.cue(x), quiet = o.quiet ?? QUIET, master = { ...p, stirs }, closeOn = (i: number, f: Frame, extra: any = {}) => ({ ...p, camera: [], frame: f, onItem: i, stirs, ...extra });
  if (p.still || o.locked) { put(a, { ...master, punch: !p.still }); return; }
  const first = after && after.target >= 0 ? closeOn(after.target, "close", { shaken: true }) : p.reframe && !p.fresh?.some((k: string) => ["place", "setting", "actors", "props", "sketches", "words", "labels"].includes(k)) ? null : master, lettered = (t: number) => o.letters.some((w) => t > w.from - 0.3 && t < w.to);
  const show = (t: number, want: Frame, prefer = -1, not = -1): { i: number; f: Frame } | null => { // whoever is worth looking at now
    const { st } = o.at(Math.min(t + 0.25, c.dur)), ok = items.map((it, i) => ({ it, i, s: st[i]! })).filter(({ it, s }) => s.alpha * (1 - s.clip) > 0.5 && s.x > 3 && s.x < 97 && s.y < 80 && it.kind !== "eyes" && !(it.label && want !== "medium"));
    const pool = ok.filter((q) => q.i !== not), pick = ok.find((q) => q.i === prefer) ?? (pool.length ? pool : ok).sort((x, y) => rank(y.it) - rank(x.it) || x.i - y.i)[0]; if (!pick) return null;
    const h = o.height(pick.it, pick.s), person = pick.it.kind === "person" || pick.it.kind === "figure"; let f = want;
    if (!person && f === "close") f = "medium"; if (lettered(t) || !pick.it.kind) f = "medium"; else if (person && f === "medium" && p.props.some((x: any) => x.label)) f = "close"; if (h > 1100 && f !== "wide") f = "medium"; return { i: pick.i, f };
  };
  // what the script itself makes happen
  const moves: number[] = p.camera.map((m: any) => clamp(cue(m.at), 0, c.dur)).filter((t: number) => t > a + 0.15 && t < b), acts = items.flatMap((it: any, i) => it.actions.map((q: any) => ({ t: cue(q.at), q, i, it }))).filter((e) => e.t > a + 0.2 && e.t < b - 0.3).sort((x, y) => x.t - y.t);
  const cuts: { t: number; i: number; f: Frame | null }[] = [], marks: number[] = [a, ...moves, ...o.letters.map((w) => w.from).filter((t) => t > a && t < b)];
  for (const e of acts) {
    const k = e.q.do, strong = k === "appear" ? true : ["feel", "say", "pose", "set"].includes(k) && e.it.kind, seen = k === "move" || o.height(e.it, { scale: e.it.scale } as any) > 420; if (seen && ["move", "appear", "vanish", "topple"].includes(k)) marks.push(e.t); if (!strong) continue;
    if (e.t - (cuts[cuts.length - 1]?.t ?? a) < 1 || b - e.t < 0.7 || moves.some((m) => m > e.t - 0.9 && m < e.t + 0.7)) continue;
    const v = show(e.t + 0.1, k === "feel" ? "close" : k === "appear" && e.it.kind === "creature" ? "low" : "medium", e.i); if (v) cuts.push({ t: e.t, ...v });
  }
  // then fill the gaps
  const all = [...new Set([...marks, ...cuts.map((q) => q.t), b])].sort((x, y) => x - y); let k = c.seed % 3, lastI = -1, wide = first === master;
  const fill: typeof cuts = [];
  for (let j = 1; j < all.length; j++) {
    const from = all[j - 1]!, len = all[j]! - from, n = Math.ceil(len / quiet) - 1;
    for (let q = 1; q <= n; q++) {
      const raw = from + (len * q) / (n + 1), t = c.words.map((w) => w.start).filter((s) => Math.abs(s - raw) < 0.25).sort((x, y) => Math.abs(x - raw) - Math.abs(y - raw))[0] ?? raw; if (b - t < 0.7 || t - a < 0.6 || moves.some((m) => m > t - 0.9 && m < t + 0.6)) { stir(t); continue; }
      const near = cuts.filter((x) => x.t < t).pop(); if (near) { wide = false; lastI = near.i; }
      if (!wide) { fill.push({ t, i: -1, f: null }); wide = true; if (r.chance(0.6)) stir(t + 0.35); continue; }
      const v = show(t, o.cycle[k++ % o.cycle.length]!, -1, lastI); wide = false; if (v) { fill.push({ t, ...v }); lastI = v.i; } else { fill.push({ t, i: -2 - (k++ % 3), f: null }); stir(t + 0.3); }
    }
  }
  const list = [...cuts, ...fill].sort((x, y) => x.t - y.t);
  // the script's own camera moves are made from its own picture
  for (const m of moves) { const was = list.filter((q) => q.t < m).pop(); if (was ? was.f || was.i < -1 : first !== master) list.push({ t: Math.max(a, m - 0.04), i: -1, f: null }); } list.sort((x, y) => x.t - y.t);
  if (first) put(a, first); else { const v = show(a, p.reframe % 2 ? "close" : "low"); put(a, v ? closeOn(v.i, v.f) : { ...master, spot: 1 }); }
  for (const q of list) { if (q.t - o.out[o.out.length - 1]!.t < 0.6) { stir(q.t); continue; } put(q.t, q.f ? closeOn(q.i, q.f) : q.i < -1 ? { ...p, camera: [], stirs, spot: -q.i - 1 } : { ...master, settle: r.chance(0.5) ? 1 : -1 }, { transition: r.chance(o.whip) ? "whip" : "cut" }); }
  if (!list.length && b - a > 1.4) stir(a + (b - a) * 0.55);
};

/** What a director adds to a described stage; none of it can be written in a script. */
export interface Directions { /** frame this item */ onItem?: number; /** look at a part of the set */ spot?: number; settle?: number; shaken?: boolean }
const DEPTH = { back: 0.82, mid: 1, front: 1.18 } as Record<string, number>;
/** The camera of a stage: framed on someone, on a part of the set, or as the script moves it. */
export const framing = (c: { params: any; dur: number; seed: number; cue(a: any): number }, items: any[], st: ItemState[], t: number, find: (id: string) => ItemState | null, o: { frame?: Frame; i?: number; height(it: any, s: ItemState): number; letters: { at: any; until?: any }[]; broad?(it: any): boolean; drift?: string; /** the face of an item, in world pixels */ face?(i: number): Face | undefined; /** who is carried by what */ lead?: number[] }): { cam: Cam; near: boolean; i: number } => {
  const p = c.params, frame = o.frame; let i = o.i ?? p.onItem ?? (p.on ? items.findIndex((x) => x.id === p.on) : -1); if (i < 0) i = items.findIndex((x, k) => x.kind && x.kind !== "eyes" && st[k]!.alpha > 0.5); if (i < 0 && frame) i = items.findIndex((_, k) => st[k]!.alpha > 0.5);
  if (o.lead && o.lead[i]! >= 0) { const j = o.lead[i]!; if (o.height(items[j], st[j]!) > o.height(items[i], st[i]!)) i = j; } // a passenger is shown with what carries them
  const q = st[i], it = items[i], face = o.face?.(i), near = frame === "close" || frame === "extreme", size = it && q ? o.height(it, { ...q, scale: q.size ?? q.scale }) : 0, flat = it && !it.kind, beast = it?.kind === "creature"; let base: Cam | undefined;
  if (frame && it && q && size > 20) {
    const h = o.broad?.(it) ? size * 1.25 : size, zoom = flat ? clamp(Math.min((W * 0.74) / size, (H * 0.42) / size) * (it.strokes || !near ? 1 : 1.2), 1.04, 3) : undefined;
    const toFace = near && face; base = frameCam(frame, { x: toFace ? face.x : X(q.x), y: Y(q.y), h, depth: DEPTH[it.layer]!, look: toFace ? (Y(q.y) - face.y) / h : ((flat ? 0.5 : beast ? 0.62 : 0.88) * size) / h }, t, { zoom, ty: flat ? 0.38 : beast && !near ? 0.35 : undefined, low: o.letters.some((w) => t > c.cue(w.at) - 0.3 && (w.until === undefined || t < c.cue(w.until))), side: q.flip * (near ? -0.6 : -1) });
  } else if (p.spot) { const k = (p.spot + hash(c.seed)) % 3; base = { x: [30, 66, 48][k]! + t * [2, -2, 0][k]!, y: [40, 47, 34][k]!, zoom: 1.5 + t * 0.07, tilt: [2, -2, 0][k]!, shake: 0 }; }
  const cam = camAt(p.camera, p.drift ?? o.drift, t, c.dur, (a) => c.cue(a), c.seed, find, base);
  if (!base && p.settle) cam.zoom += p.settle > 0 ? 0.1 + t * 0.03 : 0.16 * Math.exp(-t * 2); else if (!base && p.camera.length) cam.zoom += Math.min(0.1, t * 0.025);
  return { cam, near, i };
};
