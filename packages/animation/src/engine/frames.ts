import type { Narration, SceneSpec, Script, WordTiming } from "@pan/core";
import { canvas, loadFonts, saved, W, H, type Canvas } from "./canvas.ts";
import { chunkWords, drawCaptions, type CaptionChunk } from "./captions.ts";
import { cueResolver } from "./cues.ts";
import { clamp, hash } from "./math.ts";
import { explain } from "./schema.ts";
import type { SceneCtx, SceneDef, StyleDef, Theme } from "./style.ts";

export interface Shot {
  index: number; start: number; end: number; dur: number; scene: SceneDef; params: any; seed: number;
  words: WordTiming[]; narration: string; captions: CaptionChunk[]; transition: string; cue: SceneCtx<unknown>["cue"];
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
export const buildShots = (style: StyleDef, script: Script, narration: Narration, seed: string): Shot[] => {
  const total = narration.durationSec;
  let last = "";
  return script.beats.map((b, i) => {
    const timing = narration.beats.find((x) => x.beatId === b.id) ?? narration.beats[i];
    const next = script.beats[i + 1], nt = next && (narration.beats.find((x) => x.beatId === next.id) ?? narration.beats[i + 1]);
    if (!timing || (next && !nt)) throw new Error(`narration has no timing for beat "${(timing ? next : b)!.id}"`);
    const start = i === 0 ? 0 : timing.start, end = Math.max(start + 1 / 30, nt ? nt.start : total), dur = end - start;
    const { scene, params } = sceneOf(style, b.scene);
    const s = hash(seed, i, b.id), words = timing.words.map((w) => ({ text: w.text, start: w.start - start, end: w.end - start }));
    // vary cuts, but never the same decorated transition twice running
    let tr: string = params.transition ?? "";
    if (!tr) { const pool = style.defaultTransitions.filter((x) => x === "cut" || x !== last); tr = pool[s % pool.length] ?? "cut"; }
    last = tr;
    return { index: i, start, end, dur, scene, params, seed: s, words, narration: b.narration, captions: params.captions === "off" ? [] : chunkWords(timing.words, end), transition: i ? tr : "cut", cue: cueResolver(dur, words, b.narration, params) };
  });
};

export const contextOf = (shots: Shot[], shot: Shot, theme: Theme, videoSeed: number, t: number, memo: SceneCtx<any>["memo"]): Omit<SceneCtx<any>, "g"> & { template: string } => ({
  t, dur: shot.dur, params: shot.params, seed: shot.seed, theme, words: shot.words, narration: shot.narration, cue: shot.cue, memo, template: shot.scene.id, index: shot.index, videoSeed,
  prior: (back) => { const q = back > 0 ? shots[shot.index - back] : undefined; return q && contextOf(shots, q, theme, videoSeed, q.dur, (_k, make) => make()); },
});
/** Draws any frame of a video. Holds caches for the current and previous shot only. */
export class Painter {
  private a = canvas(W, H); private b = canvas(W, H); private out = canvas(W, H);
  private caches = new Map<number, Map<string, unknown>>();
  private style: StyleDef; private shots: Shot[]; private theme: Theme; private seed: number;
  constructor(style: StyleDef, shots: Shot[], theme: Theme, seed: number) { loadFonts(); this.style = style; this.shots = shots; this.theme = theme; this.seed = seed; }
  private scene(target: { c: Canvas; g: any }, shot: Shot, t: number) {
    let m = this.caches.get(shot.index);
    if (!m) { m = new Map(); this.caches.set(shot.index, m); for (const k of this.caches.keys()) if (k < shot.index - 1 || k > shot.index) this.caches.delete(k); }
    const memo = <T>(key: string, make: () => T): T => { if (!m!.has(key)) m!.set(key, make()); return m!.get(key) as T; };
    const g = target.g;
    g.reset?.();
    saved(g, () => shot.scene.draw({ g, ...contextOf(this.shots, shot, this.theme, this.seed, clamp(t, 0, shot.dur), memo) }));
  }
  frame(time: number, captions = true): Canvas {
    const shot = this.shots.find((s) => time < s.end) ?? this.shots[this.shots.length - 1]!, t = time - shot.start;
    const tr = this.style.transitions[shot.transition], prev = this.shots[shot.index - 1], { g } = this.out;
    const len = tr ? Math.min(tr.sec, shot.dur * 0.4) : 0;
    if (tr && prev && t < len) {
      this.scene(this.a, prev, prev.dur); this.scene(this.b, shot, t);
      saved(g, () => tr.draw({ g, prev: this.a.c, next: this.b.c, p: clamp(t / len), theme: this.theme, seed: shot.seed }));
    } else this.scene(this.out, shot, t);
    saved(g, () => this.style.overlay(g, time, this.theme, this.seed));
    if (captions) drawCaptions(g, shot.captions, time, this.style.captions, this.theme);
    return this.out.c;
  }
}
