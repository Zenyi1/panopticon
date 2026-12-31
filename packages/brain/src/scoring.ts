/**
 * Fair comparison of videos. Views grow with age and differ by platform, so a post is only ever compared with other
 * posts of the same channel, on the same platform, at the same age, published around the same time.
 *
 * Score 0 = a normal video for this channel. +0.5 is clearly good, -0.5 clearly bad, about ±1 is exceptional.
 */
import type { MetricSnapshot, Platform, Post, Store, Traits, Video } from "@pan/core";
import { clamp, groupBy, mean, median } from "./stats.ts";

const HOUR = 3_600_000;
/** Ages at which posts are compared. A snapshot counts when taken between `min` and `max` hours after posting. */
export const CHECKPOINTS = [
  { id: "48h", hours: 48, min: 36, max: 72, weight: 0.4 },
  { id: "7d", hours: 168, min: 132, max: 240, weight: 0.6 },
] as const;
type CheckpointId = (typeof CHECKPOINTS)[number]["id"];
/** How many neighbouring posts form the baseline, and the fewest that make one. */
const BASELINE_SIZE = 12, BASELINE_MIN = 3;
/** Before comparing share and follower rates, this many average views are mixed in, so 1 share on 9 views is not a hit. */
const RATE_PRIOR_VIEWS = 500;
const WEIGHTS = { reach: 0.5, retention: 0.25, shares: 0.15, followers: 0.1 };
export type Part = keyof typeof WEIGHTS;

interface AtAge { views: number; shares: number | null; retention: number | null; followers: number | null }
export interface PostRecord { post: Post; video: Video; publishedMs: number; at: Partial<Record<CheckpointId, AtAge>>; snaps: MetricSnapshot[] }

export interface VideoMetrics {
  views: number;
  /** sums over the platforms that reported them; null when none did */
  likes: number | null; comments: number | null; shares: number | null;
  /** view-weighted average fraction watched, 0..1 (loops can exceed 1); null when no platform reports it */
  retention: number | null; followersGained: number | null;
}
export interface VideoScore {
  videoId: string;
  /** null = not enough information yet. Never treat it as zero. */
  score: number | null;
  /** latest totals over all platforms; null when nothing has been measured */
  metrics: VideoMetrics | null;
  traits: Traits;
  /** what the score is made of, each on the same scale as the score; missing = unknown */
  parts: Partial<Record<Part, number>>;
  perPlatform: Partial<Record<Platform, number>>;
}

/** Platforms report either a fraction or a percentage. Falls back to watch time over duration. */
export function retentionOf(m: MetricSnapshot, durationSec: number | null): number | null {
  if (m.retention !== null) return clamp(m.retention > 2 ? m.retention / 100 : m.retention, 0, 1.5);
  if (m.avgWatchSec !== null && durationSec) return clamp(m.avgWatchSec / durationSec, 0, 1.5);
  return null;
}

/** The state of a post at a given age, interpolated between snapshots. null when no snapshot is close enough. */
function atAge(snaps: { age: number; m: MetricSnapshot }[], cp: (typeof CHECKPOINTS)[number], durationSec: number | null): AtAge | null {
  const before = snaps.findLast((s) => s.age <= cp.hours), after = snaps.find((s) => s.age > cp.hours);
  const near = [before, after].filter((s) => s !== undefined && s.age >= cp.min && s.age <= cp.max);
  if (!near.length) return null;
  const known = (f: (m: MetricSnapshot) => number | null) => { for (const s of near) { const v = f(s!.m); if (v !== null) return v; } return null; };
  const growing = (f: (m: MetricSnapshot) => number | null) => {
    const a = before && before.age > 0 ? f(before.m) : null, b = after ? f(after.m) : null;
    if (a === null || b === null) return known(f);
    return a + (b - a) * (Math.log(cp.hours / before!.age) / Math.log(after!.age / before!.age));
  };
  return { views: growing((m) => m.views)!, shares: growing((m) => m.shares), retention: known((m) => retentionOf(m, durationSec)), followers: known((m) => m.followersGained) };
}

export function loadPosts(store: Store, channelId: string): PostRecord[] {
  const videos = new Map(store.list("videos", { channelId }).map((v) => [v.id, v]));
  const posts = store.list("posts", { channelId, status: "published" }).filter((p) => p.publishedAt && videos.has(p.videoId));
  const byPost = groupBy(store.list("metrics", { postId: posts.map((p) => p.id) }, { orderBy: "capturedAt" }), (m) => m.postId);
  return posts.map((post) => {
    const video = videos.get(post.videoId)!, publishedMs = Date.parse(post.publishedAt!);
    const raw = byPost.get(post.id) ?? [];
    const snaps = raw.map((m) => ({ age: (Date.parse(m.capturedAt) - publishedMs) / HOUR, m }));
    const at: PostRecord["at"] = {};
    for (const cp of CHECKPOINTS) { const a = atAge(snaps, cp, video.durationSec); if (a) at[cp.id] = a; }
    return { post, video, publishedMs, at, snaps: raw };
  }).sort((a, b) => a.publishedMs - b.publishedMs);
}

/** Compares one measurement with its peers; every part is in units of roughly one normal video-to-video spread. */
function compare(x: AtAge, peers: AtAge[]): Partial<Record<Part, number>> {
  const parts: Partial<Record<Part, number>> = {};
  parts.reach = clamp(Math.log((x.views + 10) / (median(peers.map((p) => p.views)) + 10)), -3, 3);
  const ret = peers.flatMap((p) => p.retention ?? []);
  if (x.retention !== null && ret.length >= BASELINE_MIN) parts.retention = clamp((x.retention - median(ret)) / 0.12, -3, 3);
  const rate = (value: number | null, all: { n: number | null; views: number }[]) => {
    const pool = all.flatMap((p) => (p.n === null ? [] : [{ n: Math.max(0, p.n), views: p.views }]));
    if (value === null || pool.length < BASELINE_MIN) return undefined;
    const base = pool.reduce((a, p) => a + p.n, 0) / Math.max(1, pool.reduce((a, p) => a + p.views, 0));
    if (base <= 0 && value <= 0) return undefined; // says nothing: often the platform just reports 0
    const smooth = (n: number, views: number) => (n + Math.max(base, 0.002) * RATE_PRIOR_VIEWS) / (views + RATE_PRIOR_VIEWS);
    return clamp(Math.log(smooth(Math.max(0, value), x.views) / median(pool.map((p) => smooth(p.n, p.views)))) / 0.7, -3, 3);
  };
  const shares = rate(x.shares, peers.map((p) => ({ n: p.shares, views: p.views })));
  if (shares !== undefined) parts.shares = shares;
  const followers = rate(x.followers, peers.map((p) => ({ n: p.followers, views: p.views })));
  if (followers !== undefined) parts.followers = followers;
  return parts;
}
const combine = (parts: Partial<Record<Part, number>>) => {
  const ks = Object.keys(parts) as Part[];
  return ks.reduce((a, k) => a + parts[k]! * WEIGHTS[k], 0) / ks.reduce((a, k) => a + WEIGHTS[k], 0);
};

/** `peersOf` decides who a post is compared with; candidates are already the same platform and age. */
function scoreWith(records: PostRecord[], peersOf: (x: PostRecord, candidates: PostRecord[]) => PostRecord[]) {
  const out = new Map<string, { score: number; parts: Partial<Record<Part, number>>; perPlatform: Partial<Record<Platform, number>> }>();
  for (const [videoId, recs] of groupBy(records, (r) => r.video.id)) {
    const perPlatform: Partial<Record<Platform, number>> = {}, all: Partial<Record<Part, number>>[] = [];
    for (const r of recs) {
      let sum = 0, w = 0;
      for (const cp of CHECKPOINTS) {
        const mine = r.at[cp.id]; if (!mine) continue;
        const peers = peersOf(r, records.filter((o) => o !== r && o.post.platform === r.post.platform && o.at[cp.id]));
        if (peers.length < BASELINE_MIN) continue;
        const parts = compare(mine, peers.map((p) => p.at[cp.id]!));
        all.push(parts); sum += combine(parts) * cp.weight; w += cp.weight;
      }
      if (w) perPlatform[r.post.platform] = sum / w;
    }
    const scores = Object.values(perPlatform);
    if (!scores.length) continue;
    const parts: Partial<Record<Part, number>> = {};
    for (const k of Object.keys(WEIGHTS) as Part[]) { const xs = all.flatMap((p) => p[k] ?? []); if (xs.length) parts[k] = mean(xs); }
    out.set(videoId, { score: mean(scores), parts, perPlatform });
  }
  return out;
}

function totals(recs: PostRecord[]): VideoMetrics | null {
  const measured = recs.filter((r) => r.snaps.length);
  if (!measured.length) return null;
  // The newest value a platform actually reported; a later null does not erase it.
  const newest = (r: PostRecord, f: (m: MetricSnapshot) => number | null) => { const s = r.snaps.findLast((m) => f(m) !== null); return s ? f(s) : null; };
  const sum = (f: (m: MetricSnapshot) => number | null) => { const xs = measured.flatMap((r) => newest(r, f) ?? []); return xs.length ? xs.reduce((a, b) => a + b, 0) : null; };
  const ret = measured.flatMap((r) => { const v = newest(r, (m) => retentionOf(m, r.video.durationSec)); return v === null ? [] : [{ v, views: r.snaps.at(-1)!.views }]; });
  const watched = ret.reduce((a, x) => a + x.views, 0);
  return {
    views: sum((m) => m.views)!, likes: sum((m) => m.likes), comments: sum((m) => m.comments), shares: sum((m) => m.shares),
    retention: !ret.length ? null : watched ? ret.reduce((a, x) => a + x.v * x.views, 0) / watched : mean(ret.map((x) => x.v)),
    followersGained: sum((m) => m.followersGained),
  };
}

/** Every video with at least one published post, oldest first. The baseline is the up to 12 posts nearest in time, so a growing channel is not mistaken for improving content. */
export function scoreVideos(store: Store, channelId: string, records = loadPosts(store, channelId)): VideoScore[] {
  const scores = scoreWith(records, (x, c) =>
    c.sort((a, b) => Math.abs(a.publishedMs - x.publishedMs) - Math.abs(b.publishedMs - x.publishedMs)).slice(0, BASELINE_SIZE));
  return [...groupBy(records, (r) => r.video.id)].map(([videoId, recs]) => {
    const s = scores.get(videoId);
    return { videoId, score: s?.score ?? null, metrics: totals(recs), traits: recs[0]!.video.traits, parts: s?.parts ?? {}, perPlatform: s?.perPlatform ?? {} };
  });
}

/** Scores two groups against one shared yardstick, so a real drop between them stays visible. */
export function compareGroups(records: PostRecord[], before: Set<string>, after: Set<string>): { before: number[]; after: number[] } {
  const scores = scoreWith(records.filter((r) => before.has(r.video.id) || after.has(r.video.id)), (_x, c) => c);
  const pick = (g: Set<string>) => [...g].flatMap((id) => scores.get(id)?.score ?? []);
  return { before: pick(before), after: pick(after) };
}
