/** How fast a video talks and how often the picture changes. */
import type { ChannelConfig, Narration, Script, Store } from "@pan/core";
import type { Check } from "./checks.ts";
import type { Activity, StudioDeps } from "./deps.ts";
import { isExplainer } from "./explainer.ts";
import { hashOf, narrationOf, pace, spokenWords, wpmRange } from "./text.ts";

/** How lively the finished pictures must be, as measured from the drawing itself. */
export const MAX_STATIC = 3, MIN_CHANGES = 35;
/** An explanation needs calm between its steps, so its picture may change less often. */
const EXPLAINER_CHANGES = 24;
export const minChanges = (c: ChannelConfig) => isExplainer(c) ? EXPLAINER_CHANGES : MIN_CHANGES;
const DEFAULT_AVG_SHOT = 3;
/** Styles with their own limit. On a chalkboard one drawing that keeps evolving is the point, so its shots may be long. */
const AVG_SHOT: Record<string, number> = { "chalk-vector": Infinity };
export const maxAvgShot = (styleId: string) => AVG_SHOT[styleId] ?? DEFAULT_AVG_SHOT;
export const MAX_HOLD = 1.5, MAX_BEAT_WORDS = 30;
/** The point of the first sentence has to be made before the viewer decides. */
export const MAX_OPENING_WORDS = 12;
/** Timings are estimates until the voice has spoken, so a plan has to stay a little inside the limits. */
const STRICT = { planned: 0.96, measured: 1 };

/** Roughly when each word will be spoken, before any voice has been made. */
export function plannedNarration(store: Store, c: ChannelConfig, s: Script): Narration {
  const wps = pace(store, c);
  let t = 0;
  const beats = s.beats.map((b) => {
    const start = t, words = b.narration.split(/\s+/).filter(Boolean).map((text) => ({ text, start: t, end: (t += spokenWords(text, c.language) / wps) }));
    t += b.holdSeconds ?? 0;
    return { beatId: b.id, start, end: t, words };
  });
  return { wavPath: "", durationSec: t, beats };
}

/** Measuring draws the whole video small, which takes a while, so the same pictures are measured once. */
const seen = new WeakMap<StudioDeps, Map<string, Activity>>();
async function measure(c: ChannelConfig, s: Script, n: Narration, d: StudioDeps): Promise<Activity> {
  const known = seen.get(d) ?? new Map<string, Activity>(), key = hashOf([c.style, s.beats, n]);
  seen.set(d, known);
  const a = known.get(key) ?? await d.measureActivity(c.style, s, n);
  known.set(key, a);
  return a;
}

/** One beat on its own clock. */
function only(s: Script, n: Narration, i: number): [Script, Narration] {
  const b = n.beats[i]!, t = b.start;
  return [{ ...s, beats: [s.beats[i]!] }, { ...n, durationSec: b.end - t, beats: [{ ...b, start: 0, end: b.end - t, words: b.words.map((w) => ({ ...w, start: w.start - t, end: w.end - t })) }] }];
}

/** Recognises the remarks made below. */
export const isPace = (p: string) => /nothing new appears for|picture stays the same for|^shots last|^the picture changes visibly/.test(p);

/** What is too slow about the pictures, naming the beats to work on. */
export async function activityProblems(c: ChannelConfig, s: Script, n: Narration, d: StudioDeps, when: keyof typeof STRICT): Promise<string[]> {
  const all = await measure(c, s, n, d), k = STRICT[when], limit = maxAvgShot(c.style);
  const slow = all.avgShotSec > limit * k, still = all.longestStaticSec > MAX_STATIC * k, quiet = all.changesPerMinute < minChanges(c) / k;
  if (!slow && !still && !quiet) return [];
  const beats: { id: string; a: Activity }[] = [];
  for (const [i, b] of s.beats.entries()) beats.push({ id: b.id, a: await measure(c, ...only(s, n, i), d) });
  const frozen = beats.filter((b) => b.a.longestStaticSec > MAX_STATIC * k).map((b) => `beat ${b.id}: nothing new appears for ${b.a.longestStaticSec.toFixed(1)} s (limit ${MAX_STATIC} s); add an action on a spoken word, cut inside the shot, or split the beat`);
  // a still stretch can also run across two beats
  if (still && !frozen.length) { const b = n.beats.find((x) => all.quietestAt < x.end) ?? n.beats.at(-1)!; frozen.push(`beat ${b.beatId}: from here the picture stays the same for ${all.longestStaticSec.toFixed(1)} s (limit ${MAX_STATIC} s); make something visibly happen sooner`); }
  const out: string[] = [];
  if (slow) {
    const more = Math.max(1, Math.ceil(n.durationSec / (limit * 0.9) - n.durationSec / all.avgShotSec));
    const worst = [...beats].sort((x, y) => y.a.avgShotSec - x.a.avgShotSec).slice(0, more + 2).map((b) => `${b.id} (${b.a.avgShotSec.toFixed(1)} s)`);
    out.push(`shots last ${all.avgShotSec.toFixed(1)} s on average and must stay under ${limit} s: add about ${more} cuts, by cutting inside a shot where the style allows it or by splitting beats without adding words; slowest: ${worst.join(", ")}`);
  }
  if (quiet) {
    const worst = [...beats].sort((x, y) => x.a.changesPerMinute - y.a.changesPerMinute).slice(0, 6).map((b) => b.id);
    out.push(`the picture changes visibly only ${all.changesPerMinute.toFixed(0)} times a minute and must reach ${minChanges(c)}: add larger movements, new things appearing or cuts; quietest beats: ${worst.join(", ")}`);
  }
  return [...out, ...frozen];
}

export const wpmOf = (c: ChannelConfig, s: Script, seconds: number) => (spokenWords(narrationOf(s), c.language) / Math.max(1, seconds)) * 60;

export async function paceCheck(c: ChannelConfig, s: Script, n: Narration, d: StudioDeps): Promise<Check> {
  const a = await measure(c, s, n, d), wpm = wpmOf(c, s, n.durationSec), WPM = wpmRange(c), limit = maxAvgShot(c.style);
  return {
    name: "Pace", passed: wpm >= WPM.min - 1 && wpm <= WPM.max + 1 && a.avgShotSec <= limit && a.longestStaticSec <= MAX_STATIC && a.changesPerMinute >= minChanges(c),
    detail: `${wpm.toFixed(0)} words a minute (${WPM.min} to ${WPM.max}), a new shot every ${a.avgShotSec.toFixed(1)} s (${limit === Infinity ? "no limit in this style" : `limit ${limit}`}), longest still stretch ${a.longestStaticSec.toFixed(1)} s (limit ${MAX_STATIC}), ${a.changesPerMinute.toFixed(0)} changes a minute (at least ${minChanges(c)})`,
  };
}
