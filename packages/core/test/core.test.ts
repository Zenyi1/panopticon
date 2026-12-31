import assert from "node:assert/strict";
import { test } from "node:test";
import { Store, now } from "../src/index.ts";

test("store round-trips JSON and claims work once", () => {
  const s = new Store(":memory:");
  const traits = { format: "a", hookType: "q", topicCluster: "x", pacing: "slow" as const, endingType: "twist" };
  s.insert("ideas", { id: "i1", channelId: "c", title: "t", premise: "p", traits, source: "system", status: "proposed", decidedBy: null, feedback: null, plannedFor: null, createdAt: now(), decidedAt: null });
  assert.deepEqual(s.get("ideas", { id: "i1" })?.traits, traits);
  assert.equal(s.update("ideas", { id: "i1", status: "proposed" }, { status: "approved" }), 1);
  assert.equal(s.update("ideas", { id: "i1", status: "proposed" }, { status: "approved" }), 0);
  assert.equal(s.list("ideas", { status: ["approved", "used"] }).length, 1);
  assert.equal(s.list("ideas", { status: [] }).length, 0);
  s.log("test", "hi", { data: { a: 1 } });
  assert.deepEqual(s.list("events")[0]?.data, { a: 1 });
});
