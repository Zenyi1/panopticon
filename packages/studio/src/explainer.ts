/**
 * Channels that explain something (maths, science) are held to a simple shape that is checked here, not only asked for:
 * a question, at most three named steps, the answer; few beats, few things to look at, and one picture that changes.
 */
import { Script, type ChannelConfig } from "@pan/core";
import { z } from "zod";
import { spokenWords, words } from "./text.ts";

/** True stories are factual too, but they are told, not explained. */
export const isExplainer = (c: ChannelConfig) => /math|scien|physic|chemi|biolog|astronom|engineer|explain/i.test(c.niche) && !/histor|stor(y|ies)\b/i.test(c.niche);

export const MAX_STEPS = 3, MAX_BEATS = 12, MAX_OBJECTS = 3, MAX_MARKS = 4;
/** Parts count too: three objects made of fifteen lines are still a crowd. The first picture has two seconds to be understood. */
export const MAX_SHAPES = 10, MAX_FIRST_SHAPES = 6;
/** Silence after a step, so the picture can land. */
export const REST = { min: 0.6, max: 1.5, total: 6, typical: 4 };
/** Same words for a step's name on paper as a friend would use, so short. */
const MAX_STEP_WORDS = 10;

export const Plan = z.object({
  question: z.object({ text: z.string().min(1), beats: z.array(z.string()) }),
  steps: z.array(z.object({ name: z.string().min(1), beats: z.array(z.string()) })),
  answer: z.object({ text: z.string().min(1), because: z.string().min(1), beats: z.array(z.string()) }),
  /** the first one is the picture that stays from start to end */
  objects: z.array(z.object({ id: z.string().min(1), word: z.string().min(1) })),
});
export type Plan = z.infer<typeof Plan>;
/** The plan travels with the script, so every later correction is held to it as well. */
export type Planned = Script & { plan?: Plan };
/** What the writer has to return for this channel. */
export const scriptSchema = (c: ChannelConfig): z.ZodType<Planned> => isExplainer(c) ? Script.extend({ plan: Plan }) : Script;

type Shape = { id?: unknown; type?: unknown; how?: unknown };
const isLabel = (o: Shape) => ["text", "math", "counter", "brace"].includes(String(o.type));
/** Every picture a board beat shows: the opening one and each cut that replaces the drawing. */
function pictures(params: Record<string, unknown>): Shape[][] {
  const list = (v: unknown) => Array.isArray(v) ? v.filter((o): o is Record<string, unknown> => !!o && typeof o === "object") : [];
  return [list(params.objects), ...list(params.shots).filter((x) => x.objects).map((x) => list(x.objects))];
}
/** "pizza" covers "pizza" and "pizza-slice3". */
const belongs = (shape: Shape, id: string) => typeof shape.id === "string" && (shape.id === id || shape.id.startsWith(`${id}-`));
const says = (text: string, word: string) => { const stem = (w: string) => w.replace(/(ies|es|s)$/, ""); const t = new Set(words(text).map(stem)); return words(word).every((w) => t.has(stem(w))); };

const VERDICT = /\b(impossible|unsolvable|can[’']?t|cannot|can not|won[’']?t|never|no way|always|doesn[’']?t work)\b/i;
/**
 * A title or description that already tells the answer: a verdict in place of a question, or a number that only the answer has.
 * Subtler giveaways are caught by the judge who marks the viewer's answer.
 */
export function givesAway(text: string, plan: Plan): string | null {
  const verdict = text.split(/(?<=[.!?])\s+/).filter((x) => !/\?\s*$/.test(x)).map((x) => VERDICT.exec(x)?.[0]).find(Boolean);
  if (verdict) return verdict;
  const asked = new Set<string>(words(plan.question.text)), told: string[] = words(text), number = (words(plan.answer.text) as string[]).find((w) => /\d/.test(w) && !asked.has(w) && told.includes(w));
  return number ?? null;
}

/** What breaks the simple shape, in words the writer can act on. */
export function explainerProblems(c: ChannelConfig, s: Planned): string[] {
  if (!isExplainer(c)) return [];
  const out: string[] = [], { plan } = s, at = new Map(s.beats.map((b, i) => [b.id, i]));
  if (s.beats.length > MAX_BEATS) out.push(`${s.beats.length} beats are too many (at most ${MAX_BEATS}): merge or cut, and use cuts inside a beat where the picture changes`);
  if (!plan) return [...out, 'the plan is missing: return "plan" with the question, the steps, the answer and the objects'];
  if (!plan.steps.length || plan.steps.length > MAX_STEPS) out.push(`the plan has ${plan.steps.length} steps; it must have 1 to ${MAX_STEPS}. Drop a step or find a simpler reason, do not squeeze two into one`);
  for (const p of plan.steps) if (spokenWords(p.name, c.language) > MAX_STEP_WORDS) out.push(`plan step "${p.name}" is not one step: say it in at most ${MAX_STEP_WORDS} words`);

  for (const [what, text] of [["title", s.title], ["description", s.description]] as const) {
    const told = givesAway(text, plan);
    if (told) out.push(`the ${what} gives the answer away ("${told}"): name the thing and the puzzle, as a question or a dare, and leave the answer to the video`);
  }

  // question, steps and answer must follow each other and cover every beat once
  const parts = [{ name: "question", beats: plan.question.beats }, ...plan.steps.map((p, i) => ({ name: `step ${i + 1}`, beats: p.beats })), { name: "answer", beats: plan.answer.beats }]
    .map((p) => ({ ...p, beats: p.beats.filter((id) => at.has(id)) }));
  for (const p of parts) if (!p.beats.length) out.push(`the plan names no beat for the ${p.name}`);
  if (parts.flatMap((p) => p.beats).join() !== s.beats.map((b) => b.id).join()) out.push(`the plan must list every beat once and in order, question first, then the steps, then the answer; the beats are ${s.beats.map((b) => b.id).join(", ")}`);

  const ends = new Set(parts.flatMap((p) => p.beats.slice(-1))), hold = (id: string) => s.beats[at.get(id)!]?.holdSeconds ?? 0;
  for (const p of parts.slice(1, -1)) { const end = p.beats.at(-1); if (end && hold(end) < REST.min) out.push(`beat ${end} ends ${p.name}: set its "holdSeconds" to ${REST.min} to ${REST.max}, so the picture can land`); }
  const stray = s.beats.filter((b) => b.holdSeconds > 0 && !ends.has(b.id)), total = s.beats.reduce((n, b) => n + b.holdSeconds, 0);
  if (stray.length) out.push(`silence in ${stray.map((b) => b.id).join(", ")}: "holdSeconds" belongs only to the last beat of the question, of a step or of the answer`);
  if (s.beats.some((b) => b.holdSeconds > REST.max) || total > REST.total + 1e-6) out.push(`too much silence: at most ${REST.max} s in one beat and ${REST.total} s in total (now ${total.toFixed(1)} s)`);

  if (!plan.objects.length || plan.objects.length > MAX_OBJECTS) out.push(`the plan has ${plan.objects.length} objects; the whole video may show 1 to ${MAX_OBJECTS}`);
  return [...out, ...pictureProblems(c, s, plan)];
}

/** The board style names everything it draws, so there the drawing itself can be compared with the plan. */
function pictureProblems(c: ChannelConfig, s: Script, plan: Plan): string[] {
  if (c.style !== "chalk-vector" || !plan.objects.length) return [];
  const out: string[] = [], [main] = plan.objects, met = new Set<string>(), unknown = new Map<string, string>(), marks = new Set<string>();
  const last = s.beats.at(-1)!.id;
  s.beats.forEach((b, i) => {
    if (b.scene.template === "ending" && b.id === last) return;
    if (b.scene.template !== "stage") { out.push(`beat ${b.id}: "${b.scene.template}" is a new set-up; stay on the one drawing with "stage" (only the last beat may be "ending")`); return; }
    if (Array.isArray(b.scene.params.shots) && b.scene.params.shots.some((x) => x && typeof x === "object" && "scene" in x)) out.push(`beat ${b.id}: a cut shows another template; cut only to a closer look at, or a change of, the same drawing`);
    const all = pictures(b.scene.params);
    if (!all.every((p) => p.some((o) => belongs(o, main!.id)))) out.push(`beat ${b.id}: the one lasting picture, "${main!.id}", is missing from ${all.length > 1 ? "one of its pictures" : "the shot"}; draw it there as the previous shot left it ("dur": 0), then change it`);
    const most = Math.max(...all.map((p) => p.filter((o) => !isLabel(o) && o.how !== "hidden").length)), limit = i ? MAX_SHAPES : MAX_FIRST_SHAPES;
    if (most > limit) out.push(`beat ${b.id}: ${most} shapes in one picture are a crowd (at most ${limit}${i ? "" : " in the opening, which must be understood at a glance"}): draw the objects with fewer parts and leave out what this beat does not talk about`);
    for (const o of all.flat()) {
      if (isLabel(o)) continue;
      const owner = plan.objects.find((p) => belongs(o, p.id));
      if (owner) {
        if (o.how === "hidden" || met.has(owner.id)) continue;
        met.add(owner.id);
        const heard = owner === main ? plan.question.beats.map((id) => s.beats.find((x) => x.id === id)?.narration ?? "").join(" ") : b.narration;
        if (!says(heard, owner.word)) out.push(`beat ${b.id}: "${owner.id}" appears but "${owner.word}" is not said there; bring it in only when it is needed and name it as it appears`);
      } else if (belongs(o, "mark")) marks.add(String(o.id));
      else unknown.set(typeof o.id === "string" ? o.id : `a ${String(o.type)} without an id`, b.id);
    }
  });
  if (unknown.size) out.push(`drawn but not in the plan: ${[...unknown].slice(0, 8).map(([id, beat]) => `${id} (${beat})`).join(", ")}. At most ${MAX_OBJECTS} objects in the whole video: remove it, or if it is part of a planned object name it like "${main!.id}-part"; a measuring line or pointer on an object is "mark-..."`);
  if (marks.size > MAX_MARKS) out.push(`${marks.size} measuring lines and pointers are too many (at most ${MAX_MARKS})`);
  for (const o of plan.objects) if (!met.has(o.id)) out.push(`the plan names the object "${o.id}" but no shot draws it`);
  return out;
}

/** Beats can be corrected away; the plan then follows. */
export const followPlan = <T extends Planned>(s: T): T => {
  if (!s.plan) return s;
  const ids = new Set(s.beats.map((b) => b.id)), keep = <P extends { beats: string[] }>(p: P): P => ({ ...p, beats: p.beats.filter((id) => ids.has(id)) });
  return { ...s, plan: { ...s.plan, question: keep(s.plan.question), steps: s.plan.steps.map(keep), answer: keep(s.plan.answer) } };
};
