import type { Narration, SceneSpec, Script, WordTiming } from "@pan/core";
import { canvas, loadFonts, saved, W, H, type Canvas } from "./canvas.ts";
import { chunkWords, drawCaptions, type CaptionChunk } from "./captions.ts";
import { cueResolver, fixed, mapCues, punctual, type At } from "./cues.ts";
import { clamp, ease, hash, lerp, ramp } from "./math.ts";
import { explain } from "./schema.ts";
import type { SceneCtx, SceneDef, Sfx, StyleDef, Theme } from "./style.ts";

/** One picture. A beat is one or several of them: cuts the script asks for, and cuts made to keep it moving. */
export interface Shot {
  index: number; beat: number; /** seconds from the start of the beat */ t0: number; start: number; end: number; dur: number; scene: SceneDef; params: any; seed: number;
  words: WordTiming[]; narration: string; captions: CaptionChunk[]; transition: string; cue: SceneCtx<unknown>["cue"];
  /** shots with the same key are the same set seen from elsewhere and share cached layers */ cache: string;
  punches: number[]; cast: unknown;
}
export const themeFor = (style: StyleDef, theme: Theme): Theme => {
  const out = { ...style.theme };
  for (const k of Object.keys(out)) if (/^#[0-9a-fA-F]{6}$/.test(theme[k] ?? "")) out[k] = theme[k]!;
  return out;
};
export const sceneOf = (style: StyleDef, spec: SceneSpec): { scene: SceneDef; params: any } => {
  const scene = style.scenes.find((s) => s.id === spec.template);
  if (!scene) throw new Error(`"${spec.template}" is not a scene in ${style.id}; use one of ${style.scenes.map((s) => s.id).join(", ")}`);
  const r = scene.schema.safeParse(spec.params ?? {});
  if (!r.success) throw new Error(`${spec.template}: ${explain(scene.schema, spec.params, r.error.issues).join("; ")}`);
  return { scene, params: r.data };
};
/** The longest a picture may go without something new, in seconds. */
export const QUIET = 1.9;
/** Times inside long gaps between `events`, near word starts, so that nothing stands still for more than about two seconds. */
export const gaps = (events: number[], dur: number, words: WordTiming[] = [], max = QUIET): number[] => {
  const ev = [0, ...events.filter((e) => e > 0.1 && e < dur), dur].sort((a, b) => a - b), out: number[] = [];
  for (let i = 1; i < ev.length; i++) { const len = ev[i]! - ev[i - 1]!, n = Math.ceil(len / max) - 1; for (let k = 1; k <= n; k++) { const t = ev[i - 1]! + (len * k) / (n + 1), w = words.map((q) => q.start).filter((s) => Math.abs(s - t) < 0.22).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0]; const at = w ?? t; if (dur - at > 0.55) out.push(at); } }
  return out;
};
interface Piece { t0: number; scene: SceneDef; params: any; transition: string; key: string }
/** `plain` leaves out everything the engine adds, to judge the script alone. */
export const buildShots = (style: StyleDef, script: Script, narration: Narration, seed: string, plain = false): Shot[] => {
  loadFonts(); // directing measures lettering
  const total = narration.durationSec, out: Shot[] = [], specs = script.beats.map((b) => sceneOf(style, b.scene)), cast = style.cast?.(specs.map((s) => ({ template: s.scene.id, params: s.params })));
  let last = "";
  script.beats.forEach((b, i) => {
    const timing = narration.beats.find((x) => x.beatId === b.id) ?? narration.beats[i];
    const next = script.beats[i + 1], nt = next && (narration.beats.find((x) => x.beatId === next.id) ?? narration.beats[i + 1]);
    if (!timing || (next && !nt)) throw new Error(`narration has no timing for beat "${(timing ? next : b)!.id}"`);
    const start = i === 0 ? 0 : timing.start, end = Math.max(start + 1 / 30, nt ? nt.start : total), dur = end - start;
    const { scene, params } = specs[i]!, s = hash(seed, i, b.id), words = timing.words.map((w) => ({ text: w.text, start: w.start - start, end: w.end - start }));
    const captions = params.captions === "off" ? [] : chunkWords(timing.words, end), spoken = cueResolver(dur, words, b.narration, params);
    const cueAt = (t0: number, len: number) => (at: At | undefined, fallback = 0): number => (at === undefined ? fallback * len : typeof at === "number" ? clamp(at) * len : at[0] === "@" ? Number(at.slice(1)) - t0 : spoken(at) - t0);
    // vary cuts, but never the same decorated transition twice running
    let tr: string = params.transition ?? "";
    if (!tr) { const pool = style.defaultTransitions.filter((x) => x === "cut" || x !== last); tr = pool[s % pool.length] ?? "cut"; }
    last = tr;
    // 1. cuts written in the script
    const { shots: cuts = [], ...base } = params, pinned = cuts.length ? mapCues(base, (n) => fixed(n * dur)) : base; let pieces: Piece[] = [{ t0: 0, scene, params: pinned, transition: i ? tr : "cut", key: `${i}` }];
    let carry: Record<string, unknown> = {}; // what earlier cuts changed stays changed
    for (const { c, t } of cuts.map((c: any) => ({ c, t: cueAt(0, dur)(c.at) })).sort((a: any, q: any) => a.t - q.t)) {
      if (t - pieces[pieces.length - 1]!.t0 < (pieces.length > 1 ? 0.35 : 0.3) || dur - t < 0.3) continue;
      const was = pieces[pieces.length - 1]!; carry = mapCues(carry, (n) => fixed(was.t0 + n * (t - was.t0)));
      const { at: _at, transition, scene: other, ...given } = c, set = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)), key = `${i}/${pieces.length}`;
      if (other) { const o = sceneOf(style, other); pieces.push({ t0: t, scene: o.scene, params: { ...o.params, mood: params.mood, sounds: [...pinned.sounds, ...o.params.sounds] }, transition, key }); }
      else { pieces.push({ t0: t, scene, params: { ...pinned, ...carry, ...(set.camera || set.frame ? { camera: [], frame: undefined, on: undefined } : {}), ...(set.camera || set.frame || set.still ? {} : { reframe: pieces.length }), fresh: Object.keys(set), ...set }, transition, key }); const { frame: _f, on: _o, camera: _c, still: _s, focus: _x, ...stays } = set as any; carry = { ...carry, ...stays }; }
    }
    pieces = pieces.map((p) => ({ ...p, params: punctual(p.params, words, cueAt(0, dur)) }));
    // 2. shots that direct themselves
    if (!plain) pieces = pieces.flatMap((p, k): Piece[] => {
      if (!p.scene.enliven) return [p];
      const len = (pieces[k + 1]?.t0 ?? dur) - p.t0, list = p.scene.enliven({ params: mapCues(p.params, (n) => fixed(p.t0 + n * len)), dur: len, seed: s, index: out.length + k, last: i === script.beats.length - 1 && k === pieces.length - 1, words: words.map((w) => ({ ...w, start: w.start - p.t0, end: w.end - p.t0 })), cast, cue: cueAt(p.t0, len), abs: (t) => fixed(p.t0 + t) });
      return list.map((d, j): Piece => ({ t0: p.t0 + d.t, scene: d.scene ? style.scenes.find((q) => q.id === d.scene)! : p.scene, params: d.params, transition: j ? d.transition ?? "cut" : p.transition, key: p.key }));
    });
    pieces.forEach((p, k) => {
      const to = pieces[k + 1]?.t0 ?? dur, len = to - p.t0, cue = cueAt(p.t0, len), mine = words.map((w) => ({ ...w, start: w.start - p.t0, end: w.end - p.t0 }));
      const shot: Shot = { index: out.length, beat: i, t0: p.t0, start: start + p.t0, end: start + to, dur: len, scene: p.scene, params: p.params, seed: s, words: mine, narration: b.narration, captions, transition: p.transition, cue, cache: p.key, punches: [], cast };
      // 3. a template that goes quiet is pushed in on, and out again
      if (!plain && !p.params.still && (!p.scene.enliven || p.params.punch)) shot.punches = gaps(p.scene.quiet ? [] : (p.scene.sounds?.(shot) ?? []).map((e) => e.at), len, mine);
      out.push(shot);
    });
  });
  return out;
};
/** The sounds of a shot, each once even when its action carries across a cut. */
export const soundsOf = (shots: Shot[], s: Shot): Sfx[] => {
  const final = shots[s.index + 1]?.beat !== s.beat, own = s.params.sounds ?? [];
  return [...(s.scene.sounds?.(s) ?? []), ...own.map((x: any) => ({ at: s.cue(x.at), id: x.sfx, gain: x.gain }))].filter((e) => Number.isFinite(e.at) && (s.t0 === 0 || (e.at >= -0.001 && !(e.at < 0.02 && e.id === "gust"))) && (final || e.at < s.dur));
};

export const contextOf = (shots: Shot[], shot: Shot, theme: Theme, videoSeed: number, t: number, memo: SceneCtx<any>["memo"], from = 0): Omit<SceneCtx<any>, "g"> & { template: string } => ({
  t, dur: shot.dur, params: shot.params, seed: shot.seed, theme, words: shot.words, narration: shot.narration, cue: shot.cue, memo, template: shot.scene.id, index: shot.beat + from, videoSeed, cast: shot.cast,
  prior: (back) => { const q = back > 0 ? shots[shot.index - back] : undefined; return q && contextOf(shots, q, theme, videoSeed, q.dur, (_k, make) => make(), from); },
});
/** How far a shot is pushed in at a moment, and around which point of the width. */
export const punchAt = (style: StyleDef, shot: Shot, t: number) => { let z = 1, fx = 0.48; shot.punches.forEach((p, i) => { const e = ease("out", ramp(t, p, 0.2)); z = lerp(z, i % 2 ? 1.01 : (style.punch ?? 1.13) + 0.02 * ramp(t, p, 2), e); fx = lerp(fx, 0.48 + (((shot.seed >> i) % 3) - 1) * 0.12, e); }); return { z, fx }; };
/** Draws any frame of a video. Holds caches for the current and previous shot only. */
export class Painter {
  private a = canvas(W, H); private b = canvas(W, H); private out = canvas(W, H); private big = canvas(W, H);
  private caches = new Map<string, Map<string, unknown>>();
  private style: StyleDef; private shots: Shot[]; private theme: Theme; private seed: number; private from: number;
  constructor(style: StyleDef, shots: Shot[], theme: Theme, seed: number, from = 0) { loadFonts(); this.style = style; this.shots = shots; this.theme = theme; this.seed = seed; this.from = from; }
  private scene(target: { c: Canvas; g: any }, shot: Shot, t: number) {
    let m = this.caches.get(shot.cache);
    if (!m) { m = new Map(); this.caches.set(shot.cache, m); const keep = [shot.cache, this.shots[shot.index - 1]?.cache]; for (const k of this.caches.keys()) if (!keep.includes(k)) this.caches.delete(k); }
    const memo = <T>(key: string, make: () => T): T => { if (!m!.has(key)) m!.set(key, make()); return m!.get(key) as T; }, at = clamp(t, 0, shot.dur);
    // push-ins: a quick step closer, then back, around a point above the captions
    const { z, fx } = punchAt(this.style, shot, at);
    const draw = (g: any) => { g.reset?.(); saved(g, () => shot.scene.draw({ g, ...contextOf(this.shots, shot, this.theme, this.seed, at, memo, this.from) })); };
    if (z <= 1.001) return draw(target.g);
    draw(this.big.g); const g = target.g; g.reset?.(); saved(g, () => { g.imageSmoothingQuality = "high"; g.translate(W * fx, H * 0.36); g.scale(z, z); g.drawImage(this.big.c, -W * fx, -H * 0.36); });
  }
  frame(time: number, captions = true): Canvas {
    const shot = this.shots.find((s) => time < s.end) ?? this.shots[this.shots.length - 1]!, t = time - shot.start;
    const tr = this.style.transitions[shot.transition], prev = this.shots[shot.index - 1], { g } = this.out;
    const len = tr ? Math.min(tr.sec, shot.dur * 0.4) : 0;
    if (tr && prev && t < len) {
      this.scene(this.a, prev, prev.dur); this.scene(this.b, shot, t); g.reset?.();
      saved(g, () => tr.draw({ g, prev: this.a.c, next: this.b.c, p: clamp(t / len), theme: this.theme, seed: shot.seed + shot.index }));
    } else this.scene(this.out, shot, t);
    saved(g, () => this.style.overlay(g, time, this.theme, this.seed));
    if (captions) drawCaptions(g, shot.captions, time, this.style.captions, this.theme);
    return this.out.c;
  }
}
