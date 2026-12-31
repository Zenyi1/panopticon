import { ChannelConfig, Store, type Ask, type Comment, type MetricSnapshot, type Traits, type Video } from "@pan/core";
import { chooseTraits, ensurePlaybook, learn } from "../src/index.ts";
import { mean, normal, seeded } from "../src/stats.ts";
import { LEARNED_TRAITS } from "../src/traits.ts";

export const DAY = 86_400_000, START = Date.parse("2026-01-01T18:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();

export const testChannel = (over: Partial<ChannelConfig> = {}) => ({ ...ChannelConfig.parse({
  id: "ch", name: "Test Horror", niche: "horror stories", brief: "Calm campfire stories.", guardrails: ["No gore."], style: "s", voice: { id: "v" },
  formats: [{ id: "f1", description: "one" }, { id: "f2", description: "two" }, { id: "f3", description: "three" }], schedule: { slots: ["21:06"] },
}), ...over });
export const traits = (over: Partial<Traits> = {}): Traits => ({ format: "f1", hookType: "confession", topicCluster: "travel", pacing: "slow", endingType: "twist", ...over });

let n = 0;
export function addVideo(store: Store, o: { at: number; traits?: Traits; version?: number; title?: string; narration?: string; duration?: number | null }): Video {
  const id = `v${++n}`;
  return store.insert("videos", {
    id, channelId: "ch", ideaId: null, status: "published", title: o.title ?? `Video ${id}`,
    script: { title: "t", description: "", hashtags: [], beats: [{ id: "b", narration: o.narration ?? "The lighthouse keeper counted nine steps down to the water.", scene: { template: "x", params: {} }, holdSeconds: 0 }] },
    traits: o.traits ?? traits(), playbookVersion: o.version ?? 1, filePath: null, thumbnailPath: null, durationSec: o.duration === undefined ? 90 : o.duration, quality: null, error: null, attempts: 0,
    scheduledFor: null, createdAt: iso(o.at), updatedAt: iso(o.at),
  });
}
export function addPost(store: Store, v: Video, platform: "youtube" | "tiktok" | "instagram", at: number) {
  return store.insert("posts", { id: `${v.id}-${platform}`, videoId: v.id, channelId: "ch", platform, status: "published", scheduledFor: iso(at), publishedAt: iso(at), externalId: null, url: null, error: null, attempts: 1 });
}
export const addMetrics = (store: Store, postId: string, at: number, m: Partial<MetricSnapshot> & { views: number }) =>
  store.insert("metrics", { postId, capturedAt: iso(at), likes: 0, comments: 0, shares: 0, avgWatchSec: null, retention: null, followersGained: null, ...m });
/** Ten ordinary videos, one a day, measured after 2 and 7 days. */
export function ordinary(store: Store, count: number, views = 1000, o: { version?: number; from?: number; traits?: (i: number) => Traits } = {}) {
  return Array.from({ length: count }, (_, i) => {
    const at = START + ((o.from ?? 0) + i) * DAY, v = addVideo(store, { at, version: o.version, traits: o.traits?.(i) });
    const p = addPost(store, v, "youtube", at), k = views * (1 + 0.1 * ((i % 3) - 1));
    addMetrics(store, p.id, at + 2 * DAY, { views: k * 0.7 }); addMetrics(store, p.id, at + 7 * DAY, { views: k });
    return v;
  });
}
export const addComment = (store: Store, postId: string, text: string, o: Partial<Comment> = {}): Comment => {
  const id = `c${++n}`;
  return store.insert("comments", { id, postId, channelId: "ch", platform: "youtube", externalId: id, author: `viewer${n}`, text, status: "new", suggestedReply: null, reply: null, reason: null, createdAt: iso(START + n), ...o });
};
/** A fake model: returns whatever `f` gives, still validated by the real schema. */
export const fakeAsk = (f: (prompt: any, system: string) => unknown): Ask => async (o) => o.schema.parse(f(JSON.parse(o.prompt), o.system)) as any;
export const noLesson = fakeAsk(() => ({ changes: [], newOption: null, proposal: null }));

export interface World { perWeek: number; days: number; effects: Partial<Record<string, number>>; seed: number; policy: "learned" | "random"; noise?: number; bad?: { version: number; by: number } }
/**
 * A pretend channel: views are log-normal with large luck per video, some platforms report little, analytics lag,
 * ideas are chosen 3 days ahead and scripts written 1 day ahead. Effects are keyed "trait=value", in log-views.
 * `bad` makes one playbook version hurt every video written with it.
 */
export async function simulate(w: World) {
  const store = new Store(":memory:"), channel = testChannel(), rng = seeded(w.seed), luck = seeded(w.seed + 1_000_000);
  const vocab = ensurePlaybook(store, channel, iso(START)).weights;
  const random = (): Traits => Object.fromEntries(LEARNED_TRAITS.map((t) => { const ks = Object.keys(vocab[t]!); return [t, ks[Math.floor(rng() * ks.length)]!]; })) as unknown as Traits;
  const queue: { day: number; t: Traits; version: number }[] = [], made: { t: Traits; value: number }[] = [];
  const later = new Map<number, (() => void)[]>();
  const value = (t: Traits) => LEARNED_TRAITS.reduce((a, k) => a + (w.effects[`${k}=${t[k]}`] ?? 0), 0);
  let due = 0, supported = 0, rollbacks = 0;
  for (let day = 0; day < w.days; day++) {
    const at = START + day * DAY;
    later.get(day)?.forEach((f) => f());
    due += w.perWeek / 7;
    if (due >= 1) { due--; queue.push({ day: day + 3, t: w.policy === "random" ? random() : chooseTraits(store, channel, 1, rng)[0]!, version: 0 }); }
    for (const q of queue.filter((x) => x.day === day + 1)) q.version = store.latestPlaybook("ch")!.version;
    for (const q of queue.filter((x) => x.day === day)) {
      const v = addVideo(store, { at, traits: q.t, version: q.version });
      made.push({ t: q.t, value: value(q.t) });
      const quality = value(q.t) + normal(luck) * (w.noise ?? 1) - (q.version === w.bad?.version ? w.bad.by : 0);
      (["youtube", "tiktok", "instagram"] as const).forEach((platform, i) => {
        const p = addPost(store, v, platform, at), views = Math.exp(6.5 + i * 0.7 + day * 0.01 + quality + normal(luck) * 0.4);
        const ret = 0.55 + 0.05 * quality + normal(luck) * 0.08, shares = views * 0.004 * Math.exp(0.3 * quality + normal(luck) * 0.4);
        for (const [age, part] of [[2, 0.7], [7, 1]] as const) {
          const f = () => { addMetrics(store, p.id, at + age * DAY, { views: Math.round(views * part), shares: platform === "youtube" && age === 2 ? null : Math.round(shares * part), retention: platform === "instagram" ? null : ret }); };
          later.set(day + age, [...(later.get(day + age) ?? []), f]);
        }
      });
    }
    if (w.policy === "learned") {
      const p = await learn(store, channel, { ask: noLesson, now: () => new Date(at) });
      if (p?.changeSummary.startsWith("Rolled back")) rollbacks++;
      if (p?.evidence.startsWith("Supported")) supported++;
    }
  }
  const end = store.latestPlaybook("ch")!;
  store.close();
  return { made, supported, rollbacks, versions: end.version, weights: end.weights, evidence: end.evidence };
}
export { mean };
