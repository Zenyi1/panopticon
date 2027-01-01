import { Script, type ChannelConfig, type Idea, type Store, type Video } from "@pan/core";
import { z } from "zod";
import type { StudioDeps } from "./deps.ts";
import { critiquePrompt, repairPrompt, revisePrompt, shotsPrompt, writePrompt, type WriteContext } from "./prompts.ts";
import { activityProblems, MAX_BEAT_WORDS, MAX_HOLD, plannedNarration } from "./pacing.ts";
import { applyPatch, lengthRange, narrationOf, pace, predictSeconds, spokenWords, type Patch } from "./text.ts";

/** Something about the content itself is not good enough. Handled by a rewrite, not by trying the same thing again. */
export class QualityError extends Error { constructor(readonly reasons: string[]) { super(reasons.join("; ")); } }

const LLM = { timeoutMs: 900_000 };
const MAX_REPAIRS = 3;
const Beat = Script.shape.beats.element;
const PatchSchema = z.object({ title: z.string().max(100).optional(), description: z.string().optional(), remove: z.array(z.string()).default([]), beats: z.array(Beat.extend({ after: z.string().optional() })).default([]) });
const Notes = z.object({ notes: z.array(z.object({ beat: z.string().default("whole script"), problem: z.string(), fix: z.string() })).max(12), hook: z.boolean(), rises: z.array(z.string()), flat: z.array(z.string()) });
const MIN_RISES = 3;

export async function writeContext(store: Store, c: ChannelConfig, video: Video, d: StudioDeps): Promise<WriteContext> {
  const idea: Idea | undefined = video.ideaId ? store.get("ideas", { id: video.ideaId }) : undefined;
  const seconds = lengthRange(c), wps = pace(store, c), span = seconds.max - seconds.min;
  const recent = previousScripts(store, c.id, video.id).slice(0, 6);
  return {
    channel: c, traits: video.traits, idea: { title: idea?.title ?? video.title, premise: idea?.premise ?? "", feedback: idea?.feedback ?? null },
    rules: store.latestPlaybook(c.id)?.rules ?? "", styleGuide: await d.describeStyle(c.style), recent, seconds,
    // aim for the middle, leaving room for the pauses a script asks for
    words: { min: Math.ceil((seconds.min + span * 0.2) * wps), max: Math.floor((seconds.max - span * 0.25) * wps) },
  };
}

/** Scripts of this channel that a viewer may see or have seen, newest first. */
export const previousScripts = (store: Store, channelId: string, except: string): { title: string; script: Script }[] =>
  store.list("videos", { channelId }, { orderBy: "createdAt", desc: true, limit: 200 })
    .filter((v) => v.id !== except && v.script && v.status !== "failed" && v.status !== "rejected").map((v) => ({ title: v.title, script: v.script! }));

export function tidy(s: Script, c: ChannelConfig): Script {
  const tag = (t: string) => t.replace(/^#+/, "").replace(/\s+/g, "").toLowerCase();
  return {
    ...s, title: s.title.trim(), description: s.description.trim(),
    hashtags: [...new Set([...c.hashtags, ...(s.hashtags ?? [])].map(tag).filter(Boolean))].slice(0, 8),
    beats: s.beats.map((b) => ({ ...b, narration: b.narration.replace(/\s+/g, " ").trim(), holdSeconds: b.holdSeconds ?? 0 })),
  };
}

/** Everything a script must satisfy before it is worth narrating. */
export async function problemsWith(store: Store, c: ChannelConfig, s: Script, d: StudioDeps, withLength = true): Promise<string[]> {
  const out = [...await d.validateScript(c.style, s)], ids = new Set<string>();
  for (const b of s.beats) {
    if (!/\p{L}|\p{N}/u.test(b.narration)) out.push(`beat ${b.id}: narration is empty; every beat must say something`);
    if (/[[\]*_#]|\((?:pause|beat|music|sfx|silence|laughs?)[^)]*\)|\p{Extended_Pictographic}/iu.test(b.narration)) out.push(`beat ${b.id}: narration contains markup or stage directions; it must be only what is spoken`);
    if (spokenWords(b.narration, c.language) > MAX_BEAT_WORDS) out.push(`beat ${b.id}: ${spokenWords(b.narration, c.language)} spoken words are too many for one beat (at most ${MAX_BEAT_WORDS}); split it`);
    if (ids.has(b.id) && !out.some((p) => p.includes("used twice"))) out.push(`beat id ${b.id} is used twice`);
    ids.add(b.id);
  }
  const holds = s.beats.filter((b) => (b.holdSeconds ?? 0) > 0);
  if (holds.length > 1 || holds.some((b) => b.holdSeconds > MAX_HOLD)) out.push(`silence in ${holds.map((b) => `${b.id} (${b.holdSeconds} s)`).join(", ")}: set "holdSeconds" to 0 everywhere except one beat, the biggest moment, with at most ${MAX_HOLD} s`);
  const { min, max } = lengthRange(c), sec = predictSeconds(store, c, s);
  if (withLength && (sec < min + 1 || sec > max - 1)) out.push(lengthProblem(store, c, s, sec));
  // a shot can only be timed once its parameters are valid
  if (withLength && out.every((p) => !/^beat \d+ \(/.test(p) || isLayout(p))) out.push(...await activityProblems(c, s, plannedNarration(store, c, s), d, "planned"));
  return out;
}

/** Says exactly how many words to add or cut, aiming at the middle of the range. */
export function lengthProblem(store: Store, c: ChannelConfig, s: Script, seconds: number): string {
  const { min, max } = lengthRange(c), goal = (min + max) / 2, now = spokenWords(narrationOf(s), c.language);
  const n = Math.max(3, Math.round(Math.abs(goal - seconds) * pace(store, c)));
  return seconds < goal ? `the video would run ${seconds.toFixed(0)} s but must be ${min.toFixed(0)} to ${max.toFixed(0)} s: it has ${now} spoken words, add about ${n}, by adding a concrete development, not padding`
    : `the video would run ${seconds.toFixed(0)} s but must be ${min.toFixed(0)} to ${max.toFixed(0)} s: it has ${now} spoken words, cut about ${n}`;
}

/** The animation package's staging remarks: the shot renders, but something in it is hard to see. Anything else must be fixed. */
const LAYOUT = /is never in the picture|is cut off|is hidden behind|under the captions|behind the captions|written on top of each other/;
export const isLayout = (p: string) => /^beat \d+ \(/.test(p) && LAYOUT.test(p);
const LAYOUT_TRIES = 2;
/** The beat a problem belongs to, when redrawing that one shot can solve it. */
const shotOf = (s: Script, p: string) => { const id = /^beat \d+ \(([^)]+)\)/.exec(p)?.[1]; return id && !p.includes("used twice") && s.beats.some((b) => b.id === id) ? id : null; };
const Shots = z.object({ shots: z.array(z.object({ id: z.string(), scene: Script.shape.beats.element.shape.scene })) });

/**
 * Solves problems within a few tries. Faults in single shots change only those shots' drawing; the rest needs the writer.
 * Invalid scripts are refused at the end, staging remarks are logged and accepted. `known` remarks were accepted before.
 */
export async function repair(store: Store, c: ChannelConfig, x: WriteContext, script: Script, problems: string[], d: StudioDeps, o: { withLength?: boolean; known?: string[] } = {}): Promise<Script> {
  const fresh = (ps: string[]) => ps.filter((p) => !o.known?.includes(p));
  let s = script, left = fresh(problems), staged = 0;
  for (let i = 0; i < MAX_REPAIRS + LAYOUT_TRIES && left.length; i++) {
    const must = left.filter((p) => !isLayout(p));
    if (must.length ? i >= MAX_REPAIRS : staged >= LAYOUT_TRIES) break;
    const ids = [...new Set(left.map((p) => shotOf(s, p)))];
    if (ids.every((id) => id !== null)) {
      if (!must.length) staged++;
      const r = await d.ask({ ...shotsPrompt(x, s, left.slice(0, 25), ids), schema: Shots, ...LLM });
      s = { ...s, beats: s.beats.map((b) => { const n = ids.includes(b.id) && r.shots.find((y) => y.id === b.id); return n ? { ...b, scene: n.scene } : b; }) };
    } else {
      const p = await d.ask({ ...repairPrompt(x, s, left.slice(0, 25)), schema: PatchSchema, ...LLM });
      s = tidy(applyPatch(s, p as Patch), c);
    }
    left = fresh(await problemsWith(store, c, s, d, o.withLength));
  }
  const must = left.filter((p) => !isLayout(p));
  if (must.length) throw new QualityError(must.slice(0, 5));
  if (left.length) store.log("studio", `"${s.title}" keeps ${left.length} small staging flaw${left.length > 1 ? "s" : ""}: ${left.join(" ")}`.slice(0, 600), { channelId: c.id, level: "warn" });
  return s;
}

/** The editor's findings as work for the writer, with the story rules counted rather than trusted to its taste. */
function editorNotes(r: z.infer<typeof Notes>): string[] {
  const rises = new Set(r.rises).size;
  return [
    ...r.notes.map((n) => `${n.beat}: ${n.problem} Fix: ${n.fix}`),
    ...(r.hook ? [] : ["The first two seconds do not hook. Put the strange fact, the danger or the puzzle into the first six words."]),
    ...(rises >= MIN_RISES ? [] : [`The stakes rise only ${rises} time${rises === 1 ? "" : "s"}${rises ? ` (${[...new Set(r.rises)].join(", ")})` : ""}. They must rise at least ${MIN_RISES} times, each step clearly bigger.`]),
    ...(r.flat.length ? [`Nothing happens in ${r.flat.join(", ")}. Give each an event or new information, or cut it.`] : []),
  ];
}

/** A full rewrite from notes, for faults in the story that patching lines cannot solve. */
export async function rewrite(store: Store, c: ChannelConfig, x: WriteContext, script: Script, notes: string[], d: StudioDeps): Promise<Script> {
  const s = tidy(await d.ask({ ...revisePrompt(x, script, notes, []), schema: Script, ...LLM }), c);
  return repair(store, c, x, s, await problemsWith(store, c, s, d), d);
}

export type Draft = { script: Script; stage: "written" | "reviewed"; notes?: string[] };
/**
 * Write, have an independent editor tear it apart, revise, then fix technical problems.
 * `save` keeps each step so a crash does not pay for the same call twice.
 */
export async function writeScript(store: Store, c: ChannelConfig, video: Video, d: StudioDeps, saved: Draft | undefined, save: (draft: Draft) => void): Promise<Script> {
  const x = await writeContext(store, c, video, d);
  let draft = saved;
  if (!draft) save(draft = { stage: "written", script: tidy(await d.ask({ ...writePrompt(x), schema: Script, ...LLM }), c) });
  if (draft.stage === "written" && !draft.notes) {
    const r = await d.ask({ ...critiquePrompt(x, draft.script), schema: Notes, ...LLM });
    save(draft = { ...draft, notes: editorNotes(r) });
  }
  if (draft.stage === "written") {
    const technical = await problemsWith(store, c, draft.script, d);
    if (draft.notes!.length || technical.length) draft = { ...draft, script: tidy(await d.ask({ ...revisePrompt(x, draft.script, draft.notes!, technical), schema: Script, ...LLM }), c) };
    save(draft = { ...draft, stage: "reviewed" });
  }
  return repair(store, c, x, draft.script, await problemsWith(store, c, draft.script, d), d);
}
