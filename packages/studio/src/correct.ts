import { SceneSpec, type ChannelConfig, type Script, type Store, type Video } from "@pan/core";
import { z } from "zod";
import { judge, judgedPart, similarityChecks, type Check, type Judgement } from "./checks.ts";
import type { StudioDeps } from "./deps.ts";
import { applyFixes, toPlace } from "./places.ts";
import { correctPrompt, flagText, type Flag } from "./prompts.ts";
import { lengthRange, predictSeconds } from "./text.ts";
import { accepted, unspoiled, viewingKey, watch, type Viewing } from "./viewer.ts";
import { isLayout, problemsWith, repair, writeContext } from "./write.ts";

export const MAX_ROUNDS = 3;
/** Kept with the video, so a crash neither repeats a paid judgement nor grants extra rounds. */
export interface Correcting { judged?: Judgement & { key: string }; /** what a first-time viewer made of the ending */ watched?: Viewing; /** no rewrite is left, so small flaws in an explanation are only recorded */ lenient?: boolean; /** targeted rounds used on this text */ rounds?: number; /** the text that carries the checker's own wording */ final?: string }
/** `structural`: only a rewrite helps. `ending`: the story does not land and has to be rebuilt. `refused`: corrections did not make it accurate and within the rules. */
export interface Settled { script: Script; checks: Check[]; outcome: "ok" | "structural" | "ending" | "refused" }

const Fixes = z.object({
  fixes: z.array(z.object({ where: z.string(), onScreen: z.string().optional(), text: z.string() })).default([]),
  scenes: z.array(z.object({ id: z.string(), scene: SceneSpec })).default([]), drop: z.array(z.string()).default([]),
});
const reach = (s: Script, flags: Flag[]) => { const w = new Set(flags.flatMap((f) => f.where)); return w.size ? w : new Set(["title", "description", ...s.beats.map((b) => b.id)]); };

/** One round: only flagged places can change. */
async function correct(store: Store, c: ChannelConfig, s: Script, flags: Flag[], d: StudioDeps): Promise<Script> {
  const allowed = reach(s, flags), pictures = flags.some((f) => f.kind === "rule");
  const r = await d.ask({ ...correctPrompt(c, s, flags, [...allowed], pictures ? await d.describeStyle(c.style) : null), schema: Fixes, timeoutMs: 900_000 });
  let out = applyFixes(s, r.fixes, allowed);
  if (pictures) out = { ...out, beats: out.beats.map((b) => { const n = allowed.has(b.id) && r.scenes.find((x) => x.id === b.id); return n ? { ...b, scene: n.scene } : b; }) };
  for (const id of r.drop) {
    const less = { ...out, beats: out.beats.filter((b) => b.id !== toPlace(out, id)) };
    if (allowed.has(toPlace(out, id) ?? "") && less.beats.length >= 3 && predictSeconds(store, c, less) >= lengthRange(c).min) out = less;
  }
  return out;
}

const at = (s: Script, p: string) => JSON.stringify(p === "title" ? s.title : p === "description" ? s.description : s.beats.find((b) => b.id === p));
/** The checker's own words, for when only mild overstatement is left. Null when they leave any flagged place as it was. */
export function applySafe(s: Script, flags: Flag[]): Script | null {
  let out = s;
  for (const f of flags) out = applyFixes(out, f.safe, new Set(f.where));
  return flags.every((f) => f.where.length && f.where.every((p) => at(out, p) !== at(s, p))) ? out : null;
}

/**
 * Judges the text and repairs what the judges flag, a few words at a time, until it passes or the rounds are used up.
 * `keep` stores each new version before the next call is made.
 */
export async function settle(store: Store, c: ChannelConfig, video: Video, script: Script, d: StudioDeps, state: { get(): Correcting; save(p: Correcting): void; keep(s: Script): void; say(m: string): void }): Promise<Settled> {
  let s = script;
  for (;;) {
    const similar = similarityChecks(store, c, video.id, s), key = judgedPart(c, s);
    if (similar.some((x) => !x.passed)) return { script: s, checks: similar, outcome: "structural" };
    if (state.get().watched?.key !== viewingKey(c, video.traits, s)) state.save({ watched: await watch(c, video.traits, s, d) });
    const seen = state.get().watched!, viewed = state.get().lenient && !seen.blocked ? accepted(seen) : seen.checks;
    if (viewed.some((x) => !x.passed)) return { script: s, checks: [...similar, ...viewed], outcome: "ending" };
    const quiet = unspoiled(seen, s);
    if (quiet !== s) {
      state.say(`The title or description of "${s.title}" gave the answer away; now "${quiet.title}": ${quiet.description}`);
      state.keep(quiet);
      s = quiet;
      continue;
    }
    if (state.get().judged?.key !== key) state.save({ judged: { key, ...await judge(c, s, d) } });
    const { checks, flags } = state.get().judged!, all = [...similar, ...viewed, ...checks];
    if (!flags.length) return { script: s, checks: all, outcome: "ok" };
    const mild = flags.every((f) => f.grade === "overstated"), rounds = state.get().rounds ?? 0;

    if (state.get().final === key) return mild
      ? { script: s, outcome: "ok", checks: all.map((x) => x.name === "Facts" ? { ...x, passed: true, detail: `Nothing wrong; uses the checker's own cautious wording. Still a little strong: ${x.detail}` } : x) }
      : { script: s, checks: all, outcome: "refused" };

    let next: Script | null;
    if (rounds < MAX_ROUNDS) {
      state.say(`Correcting "${s.title}" (round ${rounds + 1} of ${MAX_ROUNDS}): ${flags.map(flagText).join(" ")}`);
      next = await correct(store, c, s, flags, d);
    } else next = mild ? applySafe(s, flags) : null;
    if (!next) return { script: s, checks: all, outcome: "refused" };

    if (next !== s) {
      const known = (await problemsWith(store, c, s, d, false)).filter(isLayout), problems = await problemsWith(store, c, next, d, false);
      next = await repair(store, c, await writeContext(store, c, video, d), next, problems, d, { withLength: false, known });
    }
    // Order matters for crashes: the round is spent first, then the new text is stored.
    state.save(rounds < MAX_ROUNDS ? { rounds: rounds + 1 } : { final: judgedPart(c, next) });
    if (next !== s) state.keep(next);
    s = next;
  }
}
