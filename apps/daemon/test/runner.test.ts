import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelConfig, Store, newId, type Idea, type Video } from "@pan/core";
import { Runner, type Parts } from "../src/runner.ts";
import { upcomingSlots } from "../src/slots.ts";

const channel = (over: object = {}) => ChannelConfig.parse({
  id: "c1", name: "C", niche: "n", brief: "b", style: "s", voice: { id: "v" }, formats: [{ id: "f", description: "d" }],
  schedule: { slots: ["21:00"], timezone: "America/New_York" }, ...over });
const traits = { format: "f", hookType: "h", topicCluster: "t", pacing: "fast" as const, endingType: "e" };

function setup(at = "2027-01-04T12:00:00Z", c = channel(), more: ChannelConfig[] = []) {
  const store = new Store(":memory:"); let t = new Date(at); const calls: string[] = [];
  const mk = (o: Partial<Idea> = {}): Idea => store.insert("ideas", { id: newId("i"), channelId: c.id, title: "T", premise: "P", traits, source: "system", status: "proposed",
    decidedBy: null, feedback: null, plannedFor: null, createdAt: t.toISOString(), decidedAt: null, ...o });
  const parts: Parts = {
    studio: {
      async proposeIdeas(_s, _c, n) { calls.push(`ideas:${n}`); return Array.from({ length: n }, () => mk()); },
      createVideoFromIdea(s, ch, ideaId) {
        assert.equal(s.update("ideas", { id: ideaId, status: "approved" }, { status: "used" }), 1);
        const iso = t.toISOString();
        return s.insert("videos", { id: newId("v"), channelId: ch.id, ideaId, status: "scripting", title: "T", script: null, traits, playbookVersion: 1, filePath: null, thumbnailPath: null,
          durationSec: null, quality: null, error: null, attempts: 0, scheduledFor: null, createdAt: iso, updatedAt: iso }) as Video;
      },
      canProduce: () => true,
      async produceVideo(s, _c, id) { calls.push("produce"); s.update("videos", { id }, { status: "ready" }); return s.get("videos", { id })!; },
    },
    publish: {
      ensureAccounts: () => [],
      scheduleVideo(s, ch, videoId, when) {
        s.update("videos", { id: videoId, status: "ready" }, { status: "scheduled", scheduledFor: when.toISOString() });
        return [s.insert("posts", { id: newId("p"), videoId, channelId: ch.id, platform: "youtube", status: "pending", scheduledFor: when.toISOString(), publishedAt: null, externalId: null, url: null, error: null, attempts: 0 })];
      },
      async publishDue() { calls.push("publish"); }, async syncMetrics() { calls.push("metrics"); }, async syncComments() { calls.push("comments"); },
    },
    brain: { ensurePlaybook: () => ({}) as never, async learn() { calls.push("learn"); return null; }, async triageComments() { calls.push("triage"); } },
  };
  const r = new Runner(store, parts, () => [c, ...more], () => t);
  return { store, r, calls, mk, set: (s: string) => { t = new Date(s); }, tick: async () => { await r.tick(); await r.idle(); } };
}

test("slots follow local time across daylight saving", () => {
  const c = channel();
  assert.deepEqual(upcomingSlots(c, new Date("2027-03-13T12:00:00Z"), 2).map((d) => d.toISOString()), ["2027-03-14T02:00:00.000Z", "2027-03-15T01:00:00.000Z"]);
});

test("unattended: ideas -> timeout approval -> video -> its slot", async () => {
  const x = setup();
  await x.tick();
  const ideas = x.store.list("ideas"); assert.ok(ideas.length >= 3);
  assert.equal(x.store.list("videos").length, 0);
  x.set("2027-01-05T01:00:00Z"); await x.tick(); await x.tick();
  const v = x.store.list("videos", { status: "scheduled" });
  assert.equal(v.length, 1); assert.equal(v[0]!.scheduledFor, "2027-01-05T02:00:00.000Z");
  assert.ok(x.store.list("ideas", { decidedBy: "timeout" }).length >= 3);
});

test("two ticks at once do not make the same video twice", async () => {
  const x = setup(); x.mk({ status: "approved", decidedAt: "2027-01-04T00:00:00Z" });
  await Promise.all([x.r.tick(), x.r.tick()]); await x.r.idle();
  assert.equal(x.calls.filter((c) => c === "produce").length, 1);
});

test("paused does nothing at all", async () => {
  const x = setup(); x.store.setSetting("paused", "1"); await x.tick();
  assert.deepEqual(x.calls, []);
  x.store.setSetting("paused", "0"); x.store.setSetting("paused:c1", "1"); await x.tick();
  assert.ok(!x.calls.some((c) => String(c).startsWith("ideas") || c === "produce" || c === "learn"));
});

test("pinned idea gets its own slot and others go around it", async () => {
  const x = setup();
  x.mk({ status: "approved", source: "user", plannedFor: "2027-01-05T02:00:00.000Z", decidedAt: "2027-01-04T00:00:00Z", title: "pinned" });
  x.mk({ status: "approved", decidedAt: "2027-01-03T00:00:00Z" });
  await x.tick(); await x.tick(); await x.tick(); x.set("2027-01-04T23:00:00Z"); await x.tick(); await x.tick();
  const at = x.store.list("videos", { status: "scheduled" }).map((v) => v.scheduledFor).sort();
  assert.equal(at[0], "2027-01-05T02:00:00.000Z"); assert.equal(new Set(at).size, at.length);
});

test("a post missed by hours moves instead of bursting; a slightly late one stays", async () => {
  const x = setup(); x.mk({ status: "approved", decidedAt: "2027-01-04T00:00:00Z" });
  await x.tick(); await x.tick();
  const id = x.store.list("videos", { status: "scheduled" })[0]!.id;
  x.set("2027-01-05T04:00:00Z"); x.r.plan(); assert.equal(x.store.get("videos", { id })!.scheduledFor, "2027-01-05T02:00:00.000Z");
  x.set("2027-01-05T15:00:00Z"); x.r.plan(); assert.equal(x.store.get("videos", { id })!.scheduledFor, "2027-01-06T02:00:00.000Z");
  assert.equal(x.store.list("posts", { videoId: id })[0]!.scheduledFor, "2027-01-06T02:00:00.000Z");
});

test("one failing part does not stop the rest", async () => {
  const x = setup(); x.r.parts.studio.proposeIdeas = async () => { throw new Error("boom"); }; await x.tick();
  assert.ok(x.calls.includes("publish")); assert.ok(x.store.list("events", { level: "error" })[0]!.message.includes("boom"));
});

test("a video waiting to retry holds back its own channel only", async () => {
  const x = setup(undefined, channel(), [channel({ id: "c2" })]);
  x.mk({ status: "approved", decidedAt: "2027-01-04T00:00:00Z" });
  const stuck = x.r.parts.studio.createVideoFromIdea(x.store, channel(), x.store.list("ideas")[0]!.id);
  x.mk({ channelId: "c2", status: "approved", decidedAt: "2027-01-04T00:00:00Z" });
  x.r.parts.studio.canProduce = (_s, id) => id !== stuck.id;
  await x.r.produceNext();
  assert.equal(x.store.get("videos", { id: stuck.id })!.status, "scripting");
  assert.equal(x.store.list("videos", { channelId: "c2" }).length, 1);
});
