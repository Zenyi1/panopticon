import assert from "node:assert/strict";
import { test } from "node:test";
import { channel, idea, script, store, traits, world, type World } from "./fakes.ts";
import type { ChannelConfig, Store } from "@pan/core";
import { canProduce, createVideoFromIdea, proposeIdeas, produceVideo } from "../src/index.ts";
import { MAX_ATTEMPTS } from "../src/produce.ts";
import { applyPatch, ideaOverlap, sceneOverlap, spokenWords, textOverlap } from "../src/text.ts";
import { takeLease } from "../src/lease.ts";

let n = 0;
const start = (s: Store, c: ChannelConfig, o = {}) => { const id = `i${++n}`; s.insert("ideas", idea({ id, ...o })); return createVideoFromIdea(s, c, id); };
const go = async (o: Record<string, unknown> = {}, tweak?: (w: World) => void) => { const s = store(), c = channel(o), w = world(); tweak?.(w); const v = start(s, c); return { s, c, w, v, r: await produceVideo(s, c, v.id, w.deps) }; };

test("a good video passes every stage and records its checks", async () => {
  const { r, w, s, v } = await go();
  assert.equal(r.status, "ready", r.error ?? "");
  assert.deepEqual(w.calls, ["write", "critique", "revise", "rules", "narrate", "render"]);
  assert.equal(r.quality?.passed, true);
  for (const name of ["Length", "File", "Loudness", "No black screen", "No frozen picture", "Captions", "Channel rules", "Different words from earlier videos", "Different pictures from earlier videos"]) assert.ok(r.quality!.checks.some((c) => c.name === name), name);
  assert.ok(r.durationSec! > 60 && r.filePath && r.thumbnailPath);
  assert.equal(s.setting(`studio:work:${v.id}`), undefined);
  assert.ok(Number(s.setting("studio:wps:am_michael:1")) > 2);
});

test("review is used when the channel asks for it", async () => {
  assert.equal((await go({ autonomy: { reviewFinishedVideo: true } })).r.status, "review");
});

test("factual channels get a fact check and doubtful claims fail after one rewrite", async () => {
  const { r, w } = await go({ niche: "strange history" }, (w) => { w.answers.facts = () => ({ claims: [{ claim: "300 geese", beat: "b2", verdict: "doubtful", why: "No source." }] }); w.answers.repair = (k) => ({ beats: [{ ...script(230, 2).beats[0]!, narration: script(230, 5 + k).beats[0]!.narration }] }); });
  assert.equal(r.status, "failed");
  assert.match(r.error!, /300 geese.*doubtful/);
  assert.equal(r.quality?.passed, false);
  assert.equal(w.calls.filter((c) => c === "repair").length, 1);
  assert.ok(!w.calls.includes("render"));
});

test("a broken rule is rewritten once and can then pass", async () => {
  const { r, w } = await go({}, (w) => {
    w.answers.rules = (k) => ({ rules: [1, 2, 3, 4].map((rule) => ({ rule, broken: k === 1 && rule === 1, why: "blood" })) });
    w.answers.repair = () => ({ beats: [{ ...script(230, 2).beats[0]!, narration: script(230, 6).beats[0]!.narration }] });
  });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.ok(w.prompts.some((p) => /Problems to fix[\s\S]*No gore/.test(p)));
});

test("length: small misses change the reading speed, larger ones the text", async () => {
  const near = await go({}, (w) => { w.wps = 3.2; }); // 72 s
  assert.equal(near.r.status, "ready", near.r.error ?? "");
  assert.ok(!near.w.calls.includes("repair"));
  assert.ok(near.r.durationSec! >= 75);
  const far = await go({}, (w) => { w.wps = 3.9; w.answers.repair = () => ({ beats: script(330, 2).beats }); });
  assert.equal(far.r.status, "ready", far.r.error ?? "");
  assert.ok(far.w.calls.includes("repair"));
  const never = await go({}, (w) => { w.wps = 6; });
  assert.equal(never.r.status, "failed");
  assert.match(never.r.error!, /must be 75 to 100 s/);
});

test("a channel that asks for less than a minute still gets more than a minute", async () => {
  const { r } = await go({ targetSeconds: { min: 30, max: 45 } }, (w) => { w.answers.write = () => script(180); w.answers.revise = () => script(180, 2); });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.ok(r.durationSec! > 60.5);
});

test("media faults: one new render, then failed; never ready", async () => {
  const { r, w } = await go({}, (w) => { w.media = { lufs: -30 }; });
  assert.equal(r.status, "failed"); assert.match(r.error!, /Loudness: -30/);
  assert.equal(w.calls.filter((c) => c === "render").length, 2);
  assert.equal(w.calls.filter((c) => c === "rules").length, 1); // same words, judged once
  const frozen = await go({}, (w) => { w.media = { frozen: [{ start: 1, end: 9 }] }; w.answers.repair = () => ({ beats: [] }); });
  assert.equal(frozen.r.status, "failed");
  assert.ok(frozen.w.prompts.some((p) => /nothing moves at 1\.0 to 9\.0 s \(beat b1\)/.test(p)));
});

test("a copy of an earlier video is rejected on words and on pictures", async () => {
  const s = store(), c = channel(), w = world();
  const a = await produceVideo(s, c, start(s, c).id, w.deps);
  assert.equal(a.status, "ready");
  const b = await produceVideo(s, c, start(s, c).id, w.deps);
  assert.equal(b.status, "failed");
  assert.match(b.error!, /Different words[\s\S]*Different pictures/);
});

test("invalid scenes are fed back and repaired, within limits", async () => {
  let bad = 2;
  const { r, w } = await go({}, (w) => { w.deps.validateScript = () => (bad-- > 0 ? ["beat 1 (b1): no such prop"] : []); });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.ok(w.prompts.some((p) => p.includes("no such prop")));
  const never = await go({}, (w) => { w.deps.validateScript = () => ["always wrong"]; });
  assert.equal(never.r.status, "failed"); assert.match(never.r.error!, /always wrong/);
  assert.ok(never.w.calls.length < 14);
});

test("resumes at the stage where it crashed without repeating finished work", async () => {
  const s = store(), c = channel(), w = world(), v = start(s, c), render = w.deps.renderVideo;
  w.deps.renderVideo = async () => { throw new Error("boom"); };
  let r = await produceVideo(s, c, v.id, w.deps);
  assert.equal(r.status, "rendering"); assert.match(r.error!, /Trying again.*boom/);
  assert.equal(canProduce(s, v.id, w.clock.t), false);
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "rendering"); // too early: nothing happens
  w.deps.renderVideo = render; w.clock.t += 10 * 60_000; w.calls.length = 0;
  r = await produceVideo(s, c, v.id, w.deps);
  assert.equal(r.status, "ready"); assert.equal(r.error, null); assert.deepEqual(w.calls, ["render"]);
});

test("a crash in the middle of writing keeps the calls already paid for", async () => {
  const s = store(), c = channel(), w = world(), v = start(s, c);
  w.answers.revise = () => { throw new Error("odd"); };
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "scripting");
  delete w.answers.revise; w.calls.length = 0; w.clock.t += 10 * 60_000;
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "ready");
  assert.deepEqual(w.calls.slice(0, 2), ["revise", "rules"]);
});

test("the same error is tried a bounded number of times; an outage does not use those up", async () => {
  const s = store(), c = channel(), w = world(), v = start(s, c), run = async () => { w.clock.t += 2 * 3600_000; return produceVideo(s, c, v.id, w.deps); };
  w.answers.write = () => { throw new Error("claude error: usage limit reached"); };
  for (let i = 0; i < 8; i++) assert.equal((await run()).status, "scripting");
  w.answers.write = () => { throw new Error("strange"); };
  let tries = 0, r = await run();
  while (r.status === "scripting" && tries++ < 20) r = await run();
  assert.equal(r.status, "failed"); assert.match(r.error!, /strange/); assert.ok(tries < MAX_ATTEMPTS);
});

test("two runners never work on the same video, and a dead one does not block it", async () => {
  const s = store(), c = channel(), w = world(), v = start(s, c);
  const [a, b] = await Promise.all([produceVideo(s, c, v.id, w.deps), produceVideo(s, c, v.id, w.deps)]);
  assert.deepEqual([a.status, b.status], ["ready", "scripting"]);
  assert.equal(w.calls.filter((x) => x === "write").length, 1);
  const x = takeLease(s, "z")!; assert.equal(takeLease(s, "z"), null);
  s.setSetting("studio:work:z", JSON.stringify({ pid: 2 ** 30, token: "old", until: Date.now() + 1e6 }));
  assert.ok(!x.stillMine()); assert.ok(takeLease(s, "z"));
});

test("the owner rejecting a video in production stops it", async () => {
  const s = store(), c = channel(), w = world(), v = start(s, c);
  w.answers.critique = () => { s.update("videos", { id: v.id }, { status: "rejected" }); return { notes: [] }; };
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "rejected");
  assert.ok(!w.calls.includes("narrate"));
});

test("an idea is claimed once, and an unknown format falls back", () => {
  const s = store(), c = channel();
  s.insert("ideas", idea({ id: "x", traits: { ...traits, format: "gone" } }));
  assert.equal(createVideoFromIdea(s, c, "x").traits.format, "f1");
  assert.throws(() => createVideoFromIdea(s, c, "x"), /not approved/);
  assert.equal(s.get("ideas", { id: "x" })?.status, "used");
});

test("ideas: past and rejected ones reach the prompt, repeats are dropped and asked again", async () => {
  const s = store(), c = channel(), w = world();
  s.insert("ideas", idea({ id: "old", status: "used", title: "The Patient Ferry Porter", premise: "A night porter counts bells beside a ferry dock until something counts back." }));
  s.insert("ideas", idea({ id: "no", status: "rejected", title: "Clown", premise: "A clown.", feedback: "no clowns" }));
  w.answers.ideas = (k) => ({ ideas: k === 1
    ? [{ brief: 1, title: "The Patient Ferry Porter", premise: "A porter at a ferry dock counts night bells until something counts them back to him." }, { brief: 2, title: "Salt Tax", premise: "An inspector weighs a sealed barrel every spring and it is always one child lighter than declared." }]
    : [{ brief: 1, title: "Lift Music", premise: "The hotel lift plays a tune that only guests who will not check out can hum afterwards." }] });
  const r = await proposeIdeas(s, c, 2, w.deps);
  assert.deepEqual(r.map((i) => i.title), ["Salt Tax", "Lift Music"]);
  assert.match(w.prompts[0]!, /Patient Ferry Porter[\s\S]*Clown[\s\S]*no clowns/);
  assert.match(w.prompts[1]!, /too close to "The Patient Ferry Porter"/);
  assert.equal(s.list("ideas", { status: "proposed" }).length, 2);
  assert.deepEqual(await proposeIdeas(s, c, 0, w.deps), []);
});

test("comparisons and patches", () => {
  const a = script(200, 1), b = script(200, 3);
  assert.equal(textOverlap("a b c d e", "a b c d e"), 1);
  assert.ok(sceneOverlap(a, a) > 0.99 && sceneOverlap(a, b) < 0.5);
  assert.ok(ideaOverlap({ title: "A", premise: "Two trains leave" }, { title: "B", premise: "Quiet bees dance" }) === 0);
  assert.equal(spokenWords("In 1847, x²"), 6);
  const p = applyPatch(a, { remove: ["b2"], beats: [{ ...a.beats[0]!, narration: "new" }, { ...a.beats[0]!, id: "n1", after: "b1" }] });
  assert.deepEqual(p.beats.slice(0, 3).map((x) => x.id), ["b1", "n1", "b3"]); assert.equal(p.beats[0]!.narration, "new");
});
