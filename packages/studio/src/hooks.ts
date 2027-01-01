/** The first three seconds: several different openings are written, and a stranger picks one without knowing which is which. */
import type { ChannelConfig, Script } from "@pan/core";
import { z } from "zod";
import type { StudioDeps } from "./deps.ts";
import { hooksPrompt, pickPrompt, type WriteContext } from "./prompts.ts";
import { hashOf, spokenWords, words } from "./text.ts";

export const HOOK_TYPES = {
  "shocking-fact": "the single most startling true thing in the episode, said flat out",
  "impossible-question": "a question that seems to have no answer, or an obvious one that is wrong",
  "mid-action": "we arrive while something is already going wrong",
  "wrong-belief": "something the viewer believes, contradicted",
  "stakes": "what someone is about to lose, and how soon",
  "absurd-contrast": "two things that do not belong in one sentence, both true of this episode",
} as const;
/** What fits into two seconds at this pace. */
export const MAX_HOOK_WORDS = 6;

export const Hook = z.object({ type: z.string(), line: z.string().min(1), picture: z.string(), sound: z.string() });
export type Hook = z.infer<typeof Hook>;
export interface Chosen { hooks: Hook[]; winner: Hook; why: string }

/** The opening words are those of the hook, apart from punctuation. */
export const opensWith = (s: Script, line: string) => words(s.beats.map((b) => b.narration).join(" ")).join(" ").startsWith(words(line).join(" "));

export async function chooseHook(c: ChannelConfig, x: WriteContext, s: Script, d: StudioDeps): Promise<Chosen> {
  const types: Record<string, string> = { ...HOOK_TYPES };
  if (!(x.traits.hookType in types)) types[x.traits.hookType] = "the style this episode was planned with, as its name says";
  const short = (h: Hook) => spokenWords(h.line, c.language) <= MAX_HOOK_WORDS;
  const Hooks = z.object({ hooks: z.array(Hook.extend({ type: z.enum(Object.keys(types) as [string, ...string[]]) })) })
    .refine((r) => new Set(r.hooks.filter(short).map((h) => h.type)).size >= 4, `at least 4 lines of different types must have at most ${MAX_HOOK_WORDS} spoken words`);
  const r = await d.ask({ ...hooksPrompt(x, s, types, MAX_HOOK_WORDS), schema: Hooks, timeoutMs: 900_000 });
  const hooks = r.hooks.filter((h, i) => short(h) && r.hooks.findIndex((o) => short(o) && o.type === h.type) === i);
  // shuffled by content, so the order in which they were written says nothing and a repeat gives the same order
  const shown = [...hooks].sort((a, b) => hashOf(a.line).localeCompare(hashOf(b.line)));
  const Pick = z.object({ best: z.number().int().min(1).max(shown.length), why: z.string() });
  const p = await d.ask({ ...pickPrompt(shown), schema: Pick, timeoutMs: 900_000 });
  return { hooks, winner: shown[p.best - 1]!, why: p.why };
}
