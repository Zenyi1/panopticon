import { z } from "zod";
import type { WordTiming } from "@pan/core";
import type { Canvas, G } from "./canvas.ts";
import type { At } from "./cues.ts";
import { AtSchema, list, num, one, optNum, optOne } from "./schema.ts";

export type Theme = Record<string, string>;
export interface Sfx { at: number; id: string; gain?: number }
export interface SceneCtx<P> {
  g: G;
  /** seconds into the shot */ t: number;
  /** shot length in seconds */ dur: number;
  params: P; seed: number; theme: Theme; words: WordTiming[]; narration: string;
  cue(at: At | undefined, fallback?: number): number;
  /** Compute once per shot (layouts, cached layers). */
  memo<T>(key: string, make: () => T): T;
  /** place of the shot in the video, and a seed all its shots share */ index: number; videoSeed: number;
  /** The shot `back` places earlier (1 = the one before), for results and framing that carry over. */
  prior(back: number): (Omit<SceneCtx<any>, "g"> & { template: string }) | undefined;
}
export type SoundCtx<P> = Pick<SceneCtx<P>, "params" | "dur" | "seed" | "cue">;
export interface SceneDef<P = any> {
  id: string; summary: string; schema: z.ZodType<P>;
  examples: Record<string, unknown>[];
  draw(c: SceneCtx<P>): void;
  /** Things on screen the viewer would not be able to see or read, in words the script writer can act on. */
  check?(c: SceneCtx<P>): string[];
  /** Sounds that belong to what is drawn, timed with it. */
  sounds?(c: SoundCtx<P>): Sfx[];
}
export const scene = <S extends z.ZodType>(d: { id: string; summary: string; schema: S; examples: Record<string, unknown>[]; draw(c: SceneCtx<z.output<S>>): void; check?(c: SceneCtx<z.output<S>>): string[]; sounds?(c: SoundCtx<z.output<S>>): Sfx[] }): SceneDef => d as unknown as SceneDef;

export interface CaptionLook {
  font: string; size: number; upper?: boolean;
  color(t: Theme): string; active(t: Theme): string; edge(t: Theme): string;
  /** Drawn behind the active word when present. */
  box?(t: Theme): string;
  wobble?: number;
}
export interface TransitionCtx { g: G; prev: Canvas; next: Canvas; p: number; theme: Theme; seed: number }
export interface MusicCtx { dur: number; seed: number; /** 0..1 strength of a mood at time t */ mood(name: string, t: number): number; shots: { start: number; end: number; mood: string }[] }
export interface StyleDef {
  id: string; name: string; description: string;
  /** Written guidance on how to direct this style. */
  guide: string;
  theme: Theme; themeHelp: string;
  scenes: SceneDef[];
  captions: CaptionLook;
  transitions: Record<string, { sec: number; sfx?: string; draw(c: TransitionCtx): void }>;
  defaultTransitions: string[];
  /** paper, grain, vignette: drawn over the scene and under the captions */
  overlay(g: G, time: number, theme: Theme, seed: number): void;
  moods: readonly [string, ...string[]];
  music(c: MusicCtx): [Float32Array, Float32Array];
  /** Scene ids that make the best thumbnail, best first, with the moment to grab. */
  thumbnail: [string, number][];
}

/** Every template of every style also accepts these. */
export const common = (moods: readonly [string, ...string[]], transitions: readonly [string, ...string[]], sfx: readonly [string, ...string[]]) => ({
  mood: one(moods, moods[0]),
  transition: optOne(transitions),
  sounds: list(z.strictObject({ at: AtSchema, sfx: one(sfx), gain: num(0, 2, 1) }), 10),
  captions: one(["on", "off"], "on"),
});
export { optNum };
