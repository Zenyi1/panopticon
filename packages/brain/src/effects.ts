/** What the results say about each trait value. Pure code: the language model never does the arithmetic. */
import type { ChannelConfig, Playbook, Traits } from "@pan/core";
import type { VideoScore } from "./scoring.ts";
import { clamp, mean, posteriorSamples, seeded } from "./stats.ts";
import { LEARNED_TRAITS, currentWeights, type TraitName } from "./traits.ts";

/** Before seeing data, trait effects are assumed to be small (this spread, in score units), which pulls lucky streaks back to zero. */
const EFFECT_SPREAD = 0.3;
const NOISE_GUESS = 0.7, NOISE_GUESS_WEIGHT = 10;
const DRAWS = 1500;
/**
 * Requirements before a finding may be called "supported": enough videos, and an estimate this many standard deviations
 * from zero. The bar is high because about 20 options are checked again at every lesson, so weaker flukes are common.
 */
export const SUPPORT_MIN_VIDEOS = 8, SUPPORT_Z = 3;
/** A sampling weight moves at most this factor per playbook version. */
const MAX_STEP = 2;

export interface Effect {
  trait: TraitName; value: string; videos: number;
  /** plain average score of its videos; null when never measured */
  average: number | null;
  /** cautious estimate against the average option of the same trait, with an 80% range */
  effect: number; low: number; high: number;
  /** chance that it is better than the average option, and that it is the best option */
  better: number; best: number;
  strength: "supported" | "tentative" | "unknown";
}

export function measureEffects(channel: ChannelConfig, stored: Playbook["weights"], scored: readonly VideoScore[]): Effect[] {
  const known = scored.filter((s): s is VideoScore & { score: number } => s.score !== null);
  const vocab = currentWeights(channel, stored);
  // Values no longer in the vocabulary still get a column, so their results are not credited to something else.
  const columns = LEARNED_TRAITS.flatMap((trait) =>
    [...new Set([...Object.keys(vocab[trait] ?? {}), ...known.map((k) => k.traits[trait])])].map((value) => ({ trait, value, live: Object.hasOwn(vocab[trait] ?? {}, value) })));
  const X = known.map((k) => [...columns.map((c) => (k.traits[c.trait] === c.value ? 1 : 0)), 1]);
  const y = known.map((k) => k.score);
  const variance = (NOISE_GUESS_WEIGHT * NOISE_GUESS ** 2 + y.reduce((a, v) => a + (v - (y.length ? mean(y) : 0)) ** 2, 0)) / (NOISE_GUESS_WEIGHT + y.length);
  const draws = posteriorSamples(X, y, [...columns.map(() => EFFECT_SPREAD), 1], Math.sqrt(variance), DRAWS, seeded(known.length + 1));

  return LEARNED_TRAITS.flatMap((trait) => {
    const live = columns.map((c, i) => ({ ...c, i })).filter((c) => c.trait === trait && c.live);
    const wins = new Map<number, number>(), contrasts = live.map(() => [] as number[]);
    for (const d of draws) {
      const xs = live.map((c) => d[c.i]!), m = mean(xs), top = xs.indexOf(Math.max(...xs));
      wins.set(top, (wins.get(top) ?? 0) + 1);
      xs.forEach((x, j) => contrasts[j]!.push(x - m));
    }
    return live.map((c, j): Effect => {
      const ds = contrasts[j]!.sort((a, b) => a - b), own = known.filter((k) => k.traits[trait] === c.value).map((k) => k.score);
      const better = ds.filter((d) => d > 0).length / ds.length;
      const effect = mean(ds), spread = Math.sqrt(mean(ds.map((d) => (d - effect) ** 2)));
      return {
        trait, value: c.value, videos: own.length, average: own.length ? mean(own) : null,
        effect, low: ds[Math.floor(ds.length * 0.1)]!, high: ds[Math.floor(ds.length * 0.9)]!,
        better, best: (wins.get(j) ?? 0) / draws.length,
        strength: live.length < 2 || own.length < 3 ? "unknown" : own.length >= SUPPORT_MIN_VIDEOS && Math.abs(effect) >= SUPPORT_Z * spread ? "supported" : "tentative",
      };
    });
  });
}

/** Moves sampling weights towards each value's chance of being the best one (1 = average), a limited step at a time. */
export function nextWeights(channel: ChannelConfig, stored: Playbook["weights"], effects: readonly Effect[]): Playbook["weights"] {
  const old = currentWeights(channel, stored), out: Playbook["weights"] = {};
  for (const [trait, values] of Object.entries(old)) {
    const keys = Object.keys(values), avg = keys.length ? mean(Object.values(values)) || 1 : 1;
    out[trait] = Object.fromEntries(keys.map((v) => {
      const from = Math.max(0.05, values[v]! / avg), target = (effects.find((e) => e.trait === trait && e.value === v)?.best ?? 1 / keys.length) * keys.length;
      return [v, Number(clamp(target, from / MAX_STEP, from * MAX_STEP).toFixed(3))];
    }));
  }
  return out;
}

export const describeTraits = (t: Traits) => LEARNED_TRAITS.map((k) => `${k}=${t[k]}`).join(", ");
