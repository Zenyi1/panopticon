import assert from "node:assert/strict";
import { test } from "node:test";
import { Store, loadChannels } from "@pan/core";
import { chooseTraits, ensurePlaybook } from "../src/index.ts";
import { seeded } from "../src/stats.ts";
import { START, addVideo, iso, mean, simulate, testChannel, traits } from "./helpers.ts";

test("a new channel explores every option, using only formats from its file", () => {
  for (const c of loadChannels()) {
    const s = new Store(":memory:"), ts = chooseTraits(s, c, 40, seeded(3)), w = ensurePlaybook(s, c).weights;
    for (const [k, vs] of Object.entries(w)) assert.deepEqual(new Set(ts.map((t) => t[k as "format"])), new Set(Object.keys(vs)), `${c.id} ${k}`);
    for (const e of Object.keys(w.endingType!)) assert.doesNotMatch(e, /open|question|quiet|image|hint|challenge/, `${c.id}: every ending resolves`);
    assert.deepEqual(new Set(Object.keys(w.format!)), new Set(c.formats.map((f) => f.id)));
  }
});

test("never repeats a combination back to back, and keeps exploring even with extreme weights", () => {
  const s = new Store(":memory:"), c = testChannel();
  const p = ensurePlaybook(s, c), one = (k: string) => Object.fromEntries(Object.keys(p.weights[k]!).map((v, i) => [v, i ? 0 : 1000]));
  s.update("playbooks", { channelId: "ch", version: 1 }, { weights: Object.fromEntries(Object.keys(p.weights).map((k) => [k, one(k)])) });
  const first = traits({ hookType: Object.keys(p.weights.hookType!)[0], topicCluster: Object.keys(p.weights.topicCluster!)[0], endingType: Object.keys(p.weights.endingType!)[0] });
  addVideo(s, { at: START, traits: first });
  const ts = [first, ...chooseTraits(s, c, 400, seeded(1))];
  for (let i = 1; i < ts.length; i++) assert.notDeepEqual(ts[i], ts[i - 1]);
  assert.notDeepEqual(chooseTraits(s, c, 1, () => 0)[0], first); // even with a stuck random source
  const top = ts.filter((t) => t.hookType === first.hookType).length / ts.length;
  assert.ok(top > 0.5 && top < 0.9, `favourite used ${top}`);
});

test("a removed format disappears and an added one is tried", () => {
  const s = new Store(":memory:"); ensurePlaybook(s, testChannel(), iso(START));
  const ts = chooseTraits(s, testChannel({ formats: [{ id: "f2", description: "" }, { id: "new", description: "" }] }), 20, seeded(2));
  assert.deepEqual(new Set(ts.map((t) => t.format)), new Set(["f2", "new"]));
});

test("simulation: over many seeds the policy finds a strong hook more often than chance and still explores", async () => {
  const rs = await Promise.all(Array.from({ length: 12 }, (_, seed) => simulate({ perWeek: 5, days: 100, effects: { "hookType=confession": 0.7 }, seed, policy: "learned" })));
  const last = rs.map((r) => r.made.slice(-24));
  const share = mean(last.map((l) => mean(l.map((m) => Number(m.t.hookType === "confession")))));
  assert.ok(share > 0.38 && share < 0.9, `best hook share ${share}`);
  const others = mean(last.map((l) => new Set(l.map((m) => m.t.hookType)).size));
  assert.ok(others >= 3, `hooks still in use ${others}`);
});
