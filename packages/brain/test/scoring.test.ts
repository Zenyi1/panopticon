import assert from "node:assert/strict";
import { test } from "node:test";
import { Store } from "@pan/core";
import { scoreVideos } from "../src/index.ts";
import { DAY, START, addMetrics, addPost, addVideo, ordinary } from "./helpers.ts";

const near = (a: number | null | undefined, b: number, eps = 0.15) => assert.ok(a != null && Math.abs(a - b) < eps, `${a} is not close to ${b}`);
const of = (s: Store, id: string) => scoreVideos(s, "ch").find((x) => x.videoId === id)!;

test("compares at the same age: a young video is not punished for having fewer views", () => {
  const s = new Store(":memory:"); ordinary(s, 10);
  const at = START + 10 * DAY, v = addVideo(s, { at }), p = addPost(s, v, "youtube", at);
  addMetrics(s, p.id, at + DAY / 4, { views: 60 });
  assert.equal(of(s, v.id).score, null, "six hours is too early to judge");
  addMetrics(s, p.id, at + 2 * DAY, { views: 700 });
  near(of(s, v.id).score, 0);
  addMetrics(s, p.id, at + 30 * DAY, { views: 9000 });
  near(of(s, v.id).score, 0, 0.3); // views won long after the window do not change the comparison
});

test("a gap in snapshots is unknown, and nearby snapshots are interpolated", () => {
  const s = new Store(":memory:"); ordinary(s, 10);
  const at = START + 10 * DAY, a = addVideo(s, { at }), pa = addPost(s, a, "youtube", at), b = addVideo(s, { at }), pb = addPost(s, b, "youtube", at);
  addMetrics(s, pa.id, at + DAY / 2, { views: 100 }); addMetrics(s, pa.id, at + 20 * DAY, { views: 1000 });
  assert.equal(of(s, a.id).score, null);
  addMetrics(s, pb.id, at + 1.6 * DAY, { views: 600 }); addMetrics(s, pb.id, at + 2.5 * DAY, { views: 800 });
  near(of(s, b.id).score, 0);
});

test("platforms are compared only with themselves", () => {
  const s = new Store(":memory:");
  const vs = Array.from({ length: 8 }, (_, i) => {
    const at = START + i * DAY, v = addVideo(s, { at });
    for (const [pl, k] of [["youtube", 100], ["tiktok", 50_000]] as const) { const p = addPost(s, v, pl, at); addMetrics(s, p.id, at + 2 * DAY, { views: i === 7 && pl === "youtube" ? 400 : k }); }
    return v;
  });
  const last = of(s, vs[7]!.id);
  assert.ok(last.perPlatform.youtube! > 0.9); near(last.perPlatform.tiktok, 0);
  near(of(s, vs[3]!.id).score, 0);
});

test("null is unknown, never zero", () => {
  const s = new Store(":memory:");
  const add = (i: number, m: Parameters<typeof addMetrics>[3]) => { const at = START + i * DAY, v = addVideo(s, { at }), p = addPost(s, v, "youtube", at); addMetrics(s, p.id, at + 2 * DAY, m); return v; };
  for (let i = 0; i < 8; i++) add(i, { views: 10_000, likes: 500, shares: 100, retention: 0.6, followersGained: 20 });
  const unknown = add(8, { views: 10_000, likes: null, comments: null, shares: null, retention: null, followersGained: null });
  const zero = add(9, { views: 10_000, likes: 0, shares: 0, retention: 0.05, followersGained: 0 });
  const u = of(s, unknown.id), z = of(s, zero.id);
  near(u.score, 0, 0.01); assert.deepEqual(Object.keys(u.parts), ["reach"]);
  assert.deepEqual(u.metrics, { views: 10_000, likes: null, comments: null, shares: null, retention: null, followersGained: null });
  assert.ok(z.score! < -0.8, `zero is really bad: ${z.score}`); assert.equal(z.metrics!.shares, 0);
});

test("shares that arrive days later count once known and are not treated as zero before", () => {
  const s = new Store(":memory:");
  const vs = Array.from({ length: 8 }, (_, i) => {
    const at = START + i * DAY, v = addVideo(s, { at }), p = addPost(s, v, "youtube", at);
    addMetrics(s, p.id, at + 2 * DAY, { views: 10_000, shares: null }); addMetrics(s, p.id, at + 7 * DAY, { views: 14_000, shares: i === 7 ? 700 : 70 });
    return v;
  });
  assert.ok(of(s, vs[7]!.id).parts.shares! > 1); near(of(s, vs[2]!.id).score, 0);
});

test("unmeasured posts have no metrics; too few peers give no score; watch time stands in for retention", () => {
  const s = new Store(":memory:"), at = START, v = addVideo(s, { at }), p = addPost(s, v, "youtube", at);
  assert.deepEqual([of(s, v.id).score, of(s, v.id).metrics], [null, null]);
  addMetrics(s, p.id, at + 2 * DAY, { views: 5, avgWatchSec: 45 });
  assert.equal(of(s, v.id).score, null); assert.equal(of(s, v.id).metrics!.retention, 0.5);
});

test("a lucky share on a handful of views is not a hit, and growth of the channel is not credited to late videos", () => {
  const s = new Store(":memory:"); 
  const vs = Array.from({ length: 24 }, (_, i) => {
    const at = START + i * DAY, v = addVideo(s, { at }), p = addPost(s, v, "youtube", at);
    addMetrics(s, p.id, at + 2 * DAY, { views: Math.round(20 * 1.15 ** i), shares: i === 0 ? 1 : 0 }); return v;
  });
  assert.ok(of(s, vs[0]!.id).parts.shares! < 1.5);
  assert.ok(Math.abs(of(s, vs[12]!.id).score! - of(s, vs[8]!.id).score!) < 0.2);
});
