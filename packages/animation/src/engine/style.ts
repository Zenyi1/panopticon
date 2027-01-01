import { z } from "zod";
import type { WordTiming } from "@pan/core";
import type { Mood } from "../audio/plan.ts";
import type { Palette } from "../audio/score.ts";
import type { Canvas, G } from "./canvas.ts";
import type { At } from "./cues.ts";
import { AtSchema, flag, list, num, one, optNum, optOne } from "./schema.ts";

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
  /** place of the shot in the video, and a seed all its shots share */ index: number; videoSeed: number; /** id of the template drawing now */ template: string; /** what the style picked out of the whole script, such as its monster */ cast?: any;
  /** The shot `back` places earlier (1 = the one before), for results and framing that carry over. */
  prior(back: number): (Omit<SceneCtx<any>, "g"> & { template: string }) | undefined;
}
/** What a scene needs to direct itself: times are seconds into this shot; `abs` pins one so it survives a cut. */
export interface DirectCtx<P> { params: P; dur: number; seed: number; index: number; last: boolean; words: WordTiming[]; cast: unknown; cue(at: At | undefined, fallback?: number): number; abs(t: number): string }
export interface Directed { t: number; params: any; /** another scene to use */ scene?: string; transition?: string }
export type SoundCtx<P> = Pick<SceneCtx<P>, "params" | "dur" | "seed" | "cue">;
export interface SceneDef<P = any> {
  id: string; summary: string; schema: z.ZodType<P>;
  examples: Record<string, unknown>[];
  draw(c: SceneCtx<P>): void;
  /** Fills quiet stretches with cuts, moves and things happening, or expands a shorthand into shots. Numeric cues arrive pinned. */
  enliven?(c: DirectCtx<P>): Directed[];
  /** Its own events are too small to carry the picture, so the camera works through them. */
  quiet?: boolean;
  /** Things on screen the viewer would not be able to see or read, in words the script writer can act on. */
  check?(c: SceneCtx<P>): string[];
  /** Sounds that belong to what is drawn, timed with it. */
  sounds?(c: SoundCtx<P>): Sfx[];
}
export const scene = <S extends z.ZodType>(d: { id: string; summary: string; schema: S; examples: Record<string, unknown>[]; draw(c: SceneCtx<z.output<S>>): void; quiet?: boolean; check?(c: SceneCtx<z.output<S>>): string[]; enliven?(c: DirectCtx<z.output<S>>): Directed[]; sounds?(c: SoundCtx<z.output<S>>): Sfx[] }): SceneDef => d as unknown as SceneDef;

export interface CaptionLook {
  font: string; size: number; upper?: boolean;
  color(t: Theme): string; active(t: Theme): string; edge(t: Theme): string;
  /** Drawn behind the active word when present. */
  box?(t: Theme): string;
  wobble?: number;
}
export interface TransitionCtx { g: G; prev: Canvas; next: Canvas; p: number; theme: Theme; seed: number }
/** What a style's own mood names mean to the music, and its band; `room` is how much space its sounds stand in. */
export interface ScoreDef { palette: Palette; moods: Record<string, [Mood, number]>; room: number }
export interface StyleDef {
  id: string; name: string; description: string;
  /** Written guidance on how to direct this style. */
  guide: string;
  theme: Theme; themeHelp: string;
  scenes: SceneDef[];
  captions: CaptionLook;
  transitions: Record<string, { sec: number; sfx?: string; draw(c: TransitionCtx): void }>;
  defaultTransitions: string[];
  /** Something every shot may want to know about the script, such as its monster. */
  cast?(beats: { template: string; params: any }[]): unknown;
  /** how far a push-in goes when a template falls quiet; 1.13 unless given */ punch?: number;
  /** paper, grain, vignette: drawn over the scene and under the captions */
  overlay(g: G, time: number, theme: Theme, seed: number): void;
  moods: readonly [string, ...string[]];
  score: ScoreDef;
  /** Scene ids that make the best thumbnail, best first, with the moment to grab. */
  thumbnail: [string, number][];
}

/** Every template of every style also accepts these. */
export const common = (moods: readonly [string, ...string[]], transitions: readonly [string, ...string[]], sfx: readonly [string, ...string[]]) => ({
  mood: one(moods, moods[0]),
  transition: optOne(transitions),
  sounds: list(z.strictObject({ at: AtSchema, sfx: one(sfx), gain: num(0, 2, 1) }), 10),
  captions: one(["on", "off"], "on"),
  still: flag(false),
});
export { optNum };
