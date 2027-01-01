import type { ChannelConfig, Idea, Playbook, Store, Traits } from "@pan/core";
import { ensurePlaybook } from "./playbook.ts";
import { pickWeighted, type Rng } from "./stats.ts";

/** `slot` is not learned: the daemon fills posting slots in time order, so a chosen slot would not be the real one. */
export const LEARNED_TRAITS = ["format", "hookType", "topicCluster", "pacing", "endingType"] as const;
export type TraitName = (typeof LEARNED_TRAITS)[number];
/**
 * Traits whose vocabulary may grow by learning. Formats belong to the owner's channel file. Endings are a fixed list
 * below: the owner wants every story to end clearly, so learning may prefer one of these endings but never invent one.
 */
export const GROWABLE = ["hookType", "topicCluster"] as const;
export const PACINGS = ["slow", "medium", "fast"] as const;

/** Share of picks that ignores what was learned and tries any value. */
export const EXPLORE = 0.25;
/** Recent combinations a new pick should not repeat. */
const AVOID_RECENT = 6;

/** Every ending type must resolve: what happened is shown and complete. Nothing open, hinted or merely atmospheric. */
type Vocabulary = Record<(typeof GROWABLE)[number] | "endingType", string[]>;
const NICHES: { match: RegExp; words: Vocabulary }[] = [
  { match: /horror|scary|creep|ghost|monster/i, words: {
    hookType: ["ordinary-detail-wrong", "warning-to-viewer", "confession", "in-the-middle"],
    topicCluster: ["isolated-place", "night-work", "family-home", "everyday-object", "travel"],
    endingType: ["twist", "creature-wins", "narrow-escape", "role-swap", "loop-back"] } },
  { match: /math|physics|science|geometry/i, words: {
    hookType: ["tempting-question", "impossible-claim", "watch-this-shape", "viewer-guess"],
    topicCluster: ["geometry", "probability", "numbers", "infinity", "everyday-objects"],
    endingType: ["answer-clicks", "wrong-answer-falls", "one-step-further", "loop-back"] } },
  { match: /histor/i, words: {
    hookType: ["absurd-fact", "terrible-decision", "in-the-middle", "you-are-there"],
    topicCluster: ["war-and-blunders", "royalty", "work-and-daily-life", "inventions", "crime-and-fraud"],
    endingType: ["deadpan-consequence", "what-remains-today", "ironic-reversal", "loop-back"] } },
];
const GENERIC: Vocabulary = {
  hookType: ["question", "surprising-claim", "in-the-middle", "you-are-there"],
  topicCluster: ["origins", "how-it-works", "people", "myths", "everyday-life"],
  endingType: ["payoff", "reversal", "loop-back"],
};

const vocabulary = (channel: ChannelConfig): Vocabulary =>
  (NICHES.find((n) => n.match.test(channel.niche)) ?? NICHES.find((n) => n.match.test(channel.brief)))?.words ?? GENERIC;

export function defaultWeights(channel: ChannelConfig): Playbook["weights"] {
  const words = vocabulary(channel);
  const even = (vs: readonly string[]) => Object.fromEntries(vs.map((v) => [v, 1]));
  return currentWeights(channel, { hookType: even(words.hookType), topicCluster: even(words.topicCluster) });
}

/**
 * Playbook weights reconciled with the channel file, which decides which formats exist, and with the fixed endings.
 * Older playbooks may hold endings that are no longer allowed: those are dropped here and new ones start at 1.
 */
export function currentWeights(channel: ChannelConfig, stored: Playbook["weights"]): Playbook["weights"] {
  const fixed = (name: TraitName, values: readonly string[]) => Object.fromEntries(values.map((v) => [v, stored[name]?.[v] ?? 1]));
  return {
    format: fixed("format", channel.formats.map((f) => f.id)),
    hookType: { ...stored.hookType }, topicCluster: { ...stored.topicCluster },
    pacing: fixed("pacing", PACINGS), endingType: fixed("endingType", vocabulary(channel).endingType),
  };
}

/** Final chance of each value: learned weight, nudged towards rarely tried values, with a guaranteed floor for all. */
export function chances(weights: Record<string, number>, tried: (value: string) => number): { value: string; weight: number }[] {
  const items = Object.entries(weights).map(([value, w]) => ({ value, weight: Math.max(0, w) * (1 + 2 / (1 + tried(value))) }));
  const total = items.reduce((a, i) => a + i.weight, 0);
  return items.map((i) => ({ value: i.value, weight: EXPLORE / items.length + (1 - EXPLORE) * (total ? i.weight / total : 1 / items.length) }));
}

const differences = (a: Traits, b: Traits) => LEARNED_TRAITS.filter((k) => a[k] !== b[k]).length;

/** Trait combinations already used or queued, oldest first. */
function history(store: Store, channelId: string): { traits: Traits; rejected: boolean }[] {
  const ideas: Idea[] = store.list("ideas", { channelId });
  const videos = store.list("videos", { channelId, ideaId: null });
  return [...ideas.map((i) => ({ traits: i.traits, at: i.createdAt, rejected: i.status === "rejected" })), ...videos.map((v) => ({ traits: v.traits, at: v.createdAt, rejected: false }))]
    .sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * Picks what to try next. Weights hold the chance that each value is the best one (Thompson sampling, refreshed by
 * `learn`), so good values are used more while uncertain ones still get tried.
 */
export function chooseTraits(store: Store, channel: ChannelConfig, count: number, rng: Rng = Math.random, fixed: Partial<Traits> = {}): Traits[] {
  const weights = currentWeights(channel, ensurePlaybook(store, channel).weights);
  const past = history(store, channel.id);
  const counted = past.filter((p) => !p.rejected).map((p) => p.traits), recent = past.map((p) => p.traits);
  const draw = (): Traits => {
    const t: Record<string, string> = {};
    for (const [name, values] of Object.entries(weights)) if (Object.keys(values).length)
      t[name] = pickWeighted(chances(values, (v) => counted.filter((c) => c[name as TraitName] === v).length), rng);
    return { ...(t as unknown as Traits), ...fixed };
  };
  const out: Traits[] = [];
  for (let i = 0; i < count; i++) {
    const last = recent.at(-1), avoid = recent.slice(-AVOID_RECENT);
    let t = draw();
    for (let tries = 0; tries < 40 && last && (differences(t, last) < 2 || avoid.some((a) => differences(t, a) === 0)); tries++) t = draw();
    // Practically unreachable, but the promise "never the same twice in a row" must not depend on luck.
    if (last && differences(t, last) === 0) t = { ...t, pacing: PACINGS.find((p) => p !== last.pacing)! };
    out.push(t); recent.push(t); counted.push(t);
  }
  return out;
}
