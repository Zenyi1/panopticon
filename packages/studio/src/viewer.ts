/** A stranger who meets the finished story once, with no idea what it was meant to say. */
import type { ChannelConfig, Script, Traits } from "@pan/core";
import { z } from "zod";
import type { Check } from "./checks.ts";
import type { StudioDeps } from "./deps.ts";
import { givesAway, isExplainer, type Planned } from "./explainer.ts";
import { childPrompt, explainPrompt, needsFacts, viewerPrompt } from "./prompts.ts";
import { hashOf } from "./text.ts";

const Spot = z.object({ beat: z.string(), why: z.string() });
const View = z.object({
  ending: z.string().min(1), heard: z.boolean(), sure: z.boolean(), shown: z.boolean(), biggest: z.boolean(), complete: z.boolean(),
  problem: z.string().default(""), swipe: Spot.nullable().default(null), explain: z.string().default(""), answer: z.string().default(""), because: z.string().default(""), lost: z.array(Spot).default([]), hard: z.array(Spot).default([]),
});
export interface Viewing {
  key: string; checks: Check[]; /** for the writer, when something fails */ notes: string[];
  /** too unclear to publish even when no rewrite is left */ blocked: boolean;
  /** how badly it was followed, to choose between drafts; 0 is perfect */ trouble: number;
  /** wording that no longer gives the answer away, with the wording it replaces */ retitle?: { title?: [was: string, now: string]; description?: [was: string, now: string] };
}
/** Applies that wording where the old one still stands. */
export const unspoiled = (v: Viewing, s: Script): Script => {
  const pick = (k: "title" | "description") => v.retitle?.[k]?.[0] === s[k] ? v.retitle[k]![1] : s[k], title = pick("title"), description = pick("description");
  return title === s.title && description === s.description ? s : { ...s, title, description };
};
/** An explanation that still loses a viewer here is not published, however often it was rewritten. */
const BLOCKING_LOST = 2;
/** With no rewrite left, a small flaw in an explanation is written down instead of stopping the channel. */
export const accepted = (v: Viewing): Check[] => v.checks.map((c) => c.passed ? c : { ...c, passed: true, detail: `Accepted with a remark after the last rewrite. ${c.detail}` });
/** The draft that was followed best; the newer one when they are equal. */
export const clearer = <T extends { viewing: Viewing }>(old: T | undefined, now: T): T => old && old.viewing.trouble < now.viewing.trouble ? old : now;
/** In a true story one step that needs a second hearing is a flaw and two are too many. In an explanation every step carries the next. */
const maxLost = (c: ChannelConfig) => isExplainer(c) ? 0 : 1;

/** Only a format that says so may leave its story open. */
export const isSeries = (c: ChannelConfig, t: Traits) => {
  const f = c.formats.find((x) => x.id === t.format)?.description ?? "";
  return /\b(series|serial|multi-?part|to be continued|cliffhanger)\b/i.test(f) && !/\b(not|never|no)\b[^.]{0,20}\b(series|serial|multi-?part|cliffhanger)/i.test(f);
};

/**
 * Small corrections early in a story cannot break its ending, so there only the last part decides whether to ask again.
 * In an explanation every spoken step counts.
 */
export const viewingKey = (c: ChannelConfig, t: Traits, s: Script) => hashOf([isSeries(c, t), s.beats.slice(Math.floor(s.beats.length * 0.6)).map((b) => [b.narration, b.scene]), (isExplainer(c) || needsFacts(c)) && s.beats.map((b) => b.narration)]);

export async function watch(c: ChannelConfig, t: Traits, s: Planned, d: StudioDeps): Promise<Viewing> {
  const child = isExplainer(c), explains = child || needsFacts(c), series = isSeries(c, t);
  const v = await d.ask({ ...viewerPrompt(s, explains, child), schema: View, timeoutMs: 900_000 });
  const faults = [
    ...(v.heard ? [] : ["the narration alone does not tell a listener what happened"]),
    ...(v.sure ? [] : ["it leaves open what became of the person or thing the story is about"]),
    ...(v.shown ? [] : ["the climax is not shown as something happening in the picture"]),
    // true stories and explanations may close on a dry line after their peak; a made-up story has to end on it
    ...(v.biggest || explains ? [] : ["the end is not the biggest moment"]),
    ...(v.complete || series ? [] : ["it feels unfinished, like part one of something"]),
  ];
  const swipe = v.swipe ? `Would swipe away at ${v.swipe.beat}: ${v.swipe.why}` : "Would watch to the end.";
  const checks: Check[] = [{ name: "Ending", passed: !faults.length, detail: `A first-time viewer says: "${v.ending}" ${faults.length ? `Problem: ${faults.join("; ")}. ${v.problem} ` : ""}${swipe}`.replace(/\s+/g, " ") }];
  let retitle: Viewing["retitle"], blocked = faults.length > 0, trouble = faults.length * 3;
  const notes = faults.length ? [`The ending fails. Someone who saw it once, asked what happened at the end, said: "${v.ending}" Faults: ${faults.join("; ")}. ${v.problem} Rebuild the climax and whatever has to lead up to it: one big visible action, said plainly in the narration as it happens, then a last line that closes the story.`] : [];
  if (explains) {
    const said = child ? `${v.answer.trim()} Why: ${v.because.trim() || "no idea"}` : v.explain;
    const Right = z.object({ correct: z.boolean(), why: z.string() }), Both = z.object({ answer: z.boolean(), reason: z.boolean(), why: z.string(), spoilsTitle: z.boolean().default(false), spoilsDescription: z.boolean().default(false), title: z.string().max(100).default(""), description: z.string().default("") });
    const right = child ? v.answer.trim() && v.because.trim()
      ? await d.ask({ ...childPrompt(s, s.plan, v.answer, v.because), schema: Both, timeoutMs: 900_000 }).then((r) => {
        const safe = (spoils: boolean, was: string, now: string): [string, string] | undefined => spoils && now.trim() && now.trim() !== was && !(s.plan && givesAway(now, s.plan)) ? [was, now.trim()] : undefined;
        retitle = { title: safe(r.spoilsTitle, s.title, r.title), description: safe(r.spoilsDescription, s.description, r.description) };
        return { correct: r.answer && r.reason, why: `${r.answer ? "" : "Wrong answer. "}${r.reason ? "" : "No real reason. "}${r.why}` };
      })
      : { correct: false, why: "The viewer could not say both the answer and the reason." } : v.explain.trim() ? await d.ask({ ...explainPrompt(c, s, v.explain), schema: Right, timeoutMs: 900_000 }) : { correct: false, why: "The viewer could not say it at all." };
    const lost = v.lost.map((l) => `${l.beat}: ${l.why}`), clear = right.correct && lost.length <= maxLost(c);
    const hard = v.hard.map((l) => `${l.beat}: ${l.why}`);
    // for an explanation, understanding is what counts; an ending that could be stronger is a remark
    blocked = child ? !right.correct || lost.length >= BLOCKING_LOST : blocked || !clear;
    trouble += (right.correct ? 0 : 100) + lost.length * 10 + hard.length;
    checks.push({ name: "Understood", passed: clear, detail: `Explained back${child ? " by a distracted twelve-year-old" : ""} as: "${said}" ${right.correct ? "Correct." : `Not right: ${right.why}`} ${lost.length ? `Lost at ${lost.join("; ")}` : "Lost nowhere."}${hard.length ? ` Had to work at ${hard.join("; ")}` : ""}`.replace(/\s+/g, " ") });
    if (!clear) notes.push(`It is too hard to follow. Someone who heard it once explained it as: "${said}" ${right.correct ? "" : `That is not right: ${right.why} `}Make it simpler, not longer: cut side steps, use fewer and plainer words, one idea per sentence, and say the answer with its reason once in one plain sentence.${child ? " Where the viewer got lost, take something away: a step, an object, a word. Do not add an explanation of the explanation." : ""}`, ...lost.map((l) => `${l} (the viewer lost the thread here)`));
    // hard work alone never asks for a rewrite, but a rewrite that happens anyway should ease it
    if (notes.length) notes.push(...hard.map((l) => `${l} (the viewer followed, but had to work for it)`));
  }
  if (notes.length && v.swipe) notes.push(`${v.swipe.beat}: that viewer would have swiped away here: ${v.swipe.why}`);
  return { key: viewingKey(c, t, s), checks, notes, blocked, trouble, retitle };
}
