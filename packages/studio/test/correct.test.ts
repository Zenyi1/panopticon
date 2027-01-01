import assert from "node:assert/strict";
import { test } from "node:test";
import type { Script } from "@pan/core";
import { createVideoFromIdea, produceVideo, retryVideo } from "../src/index.ts";
import { applyFixes, lettering, placesWith, toPlace } from "../src/places.ts";
import { channel, idea, script, store, world, type World } from "./fakes.ts";

const LINE = "Then James died and Drebbel lost the one customer who liked being amazed.";
const base = (n = 270): Script => { const s = script(n, 2); return { ...s, title: "The one customer who liked it", description: "He had the one customer who liked being amazed.",
  beats: s.beats.map((b, i) => i === 4 ? { ...b, narration: LINE, scene: { template: "stage", params: { actors: [{ id: "king", actions: [{ at: "James died +0.4", do: "fall" }, { at: "liked being amazed", do: "sit" }] }] } } }
    : i === 7 ? { ...b, scene: { template: "stage", params: { labels: [{ text: "the one customer who liked being amazed", at: 0.5 }], prop: "boat" } } } : b) }; };
const claim = (o: object) => ({ claim: "c", verdict: "overstated", quote: "the one customer who liked being amazed", where: ["b5"], why: "He had others.", safe: [{ where: "b5", text: "Then James died and Drebbel lost his best royal customer." }], ...o });
const fine = { claims: [{ claim: "c", verdict: "correct" }] };

async function go(tweak: (w: World) => void, o: Record<string, unknown> = {}) {
  const s = store(), c = channel({ niche: "strange history", ...o }), w = world();
  w.answers.revise = () => base(); tweak(w);
  s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  return { s, c, w, r: await produceVideo(s, c, v.id, w.deps) };
}
const count = (w: World, k: string) => w.calls.filter((c) => c === k).length;

test("a flagged claim is corrected in its own beat; every other byte stays, then it is checked again", async () => {
  const { r, w, s } = await go((w) => {
    w.answers.facts = (n) => n === 1 ? { claims: [claim({ verdict: "wrong", quote: "James died and Drebbel", where: ["Beat b5"] })] } : fine;
    w.answers.correct = () => ({ fixes: [{ where: "b5", text: "James died, and Drebbel had to find another customer." }, { where: "b6", text: "Sneaky extra change." }, { where: "title", text: "Sneaky" }], drop: ["b7"] });
  });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.deepEqual([count(w, "correct"), count(w, "facts"), count(w, "repair"), count(w, "write")], [1, 2, 0, 1]);
  const was = base(), now = r.script!;
  assert.equal(now.title, was.title);
  assert.deepEqual(now.beats.map((b) => b.id), was.beats.map((b) => b.id));
  now.beats.forEach((b, i) => { if (b.id !== "b5") assert.deepEqual(b, was.beats[i]); });
  assert.equal(now.beats[4]!.narration, "James died, and Drebbel had to find another customer.");
  // a cue still spoken is kept; one that is gone keeps its moment
  const cues = (now.beats[4]!.scene.params as any).actors[0].actions.map((a: any) => a.at);
  assert.equal(cues[0], "James died +0.4"); assert.ok(typeof cues[1] === "number" && cues[1] > 0.6 && cues[1] < 1);
  assert.ok(s.list("events").some((e) => /round 1 of 3/.test(e.message)));
  assert.match(w.prompts.find((p) => p.includes("# Flagged"))!, /suggested for b5: Then James died/);
});

test("something wrong after three rounds fails the video, without a whole rewrite", async () => {
  const { r, w } = await go((w) => { w.answers.facts = () => ({ claims: [claim({ verdict: "wrong" })] }); w.answers.correct = (n) => ({ fixes: [{ where: "b5", text: `Then James died, version ${n}.` }] }); });
  assert.equal(r.status, "failed"); assert.match(r.error!, /3 rounds.*is wrong/);
  assert.deepEqual([count(w, "correct"), count(w, "facts"), count(w, "repair"), count(w, "narrate")], [3, 4, 0, 0]);
});

const stubborn = (last: () => unknown) => (w: World) => {
  w.answers.facts = (n) => n === 1 ? { claims: [claim({ where: ["title", "description", "b5", "b8"], safe: [{ where: "title", text: "One very good customer" }, { where: "description", text: "He had a good royal customer." }, { where: "b5", text: "Then James died and Drebbel lost his best royal customer." }, { where: "b8", onScreen: "the one customer who liked being amazed", text: "his best royal customer" }] })] } : last();
};
test("mild overstatement that survives the rounds gets the checker's words verbatim, everywhere, and one last check", async () => {
  const { r, w } = await go(stubborn(() => ({ claims: [claim({ quote: "best royal customer", why: "Slightly strong." })] })));
  assert.equal(r.status, "ready", r.error ?? "");
  assert.deepEqual([count(w, "correct"), count(w, "facts")], [3, 2]);
  assert.equal(r.title, "One very good customer"); assert.equal(r.script!.description, "He had a good royal customer.");
  assert.equal(r.script!.beats[4]!.narration, "Then James died and Drebbel lost his best royal customer.");
  assert.deepEqual(lettering(r.script!.beats[7]!.scene), ["his best royal customer"]);
  assert.match(r.quality!.checks.find((c) => c.name === "Facts")!.detail, /cautious wording.*Slightly strong/);
});
test("a wrong claim in that last check still fails", async () => {
  const { r } = await go(stubborn(() => ({ claims: [claim({ verdict: "wrong", quote: "best royal customer" })] })));
  assert.equal(r.status, "failed"); assert.match(r.error!, /is wrong/);
});
test("mild flags whose safe wording misses a place are not waved through", async () => {
  const { r } = await go((w) => { w.answers.facts = () => ({ claims: [claim({})] }); }); // description and b8 repeat it, only b5 has wording
  assert.equal(r.status, "failed"); assert.match(r.error!, /b8.*overstated/);
});

test("repeats of a flagged phrase are found in title, description, narration and on-screen text, and may all be changed", async () => {
  assert.deepEqual(placesWith(base(), "the one customer who liked"), ["title", "description", "b5", "b8"]);
  const { r, w } = await go((w) => {
    w.answers.facts = (n) => n === 1 ? { claims: [claim({})] } : fine;
    w.answers.correct = () => ({ fixes: [{ where: "description", text: "New description." }, { where: "b5", text: "Then James died and custom dried up." }, { where: "b8", onScreen: "the one customer who liked being amazed", text: "a good customer" }] });
  });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.match(w.prompts.find((p) => p.includes("# Flagged"))!, /You may change only: b5, description, b8\./);
  assert.equal(r.script!.description, "New description."); assert.deepEqual(lettering(r.script!.beats[7]!.scene), ["a good customer"]);
  assert.equal((r.script!.beats[7]!.scene.params as any).prop, "boat");
});
test("the judges are shown on-screen text", async () => {
  const { w } = await go(() => {});
  assert.ok(w.prompts.filter((p) => /on-screen text: "the one customer who liked being amazed"/.test(p)).length >= 2);
});

test("an unfixable beat may be dropped when the length still fits, and not otherwise", async () => {
  const drop = (words: number) => go((w) => {
    w.answers.revise = () => base(words);
    w.answers.facts = (n) => n === 1 ? { claims: [claim({ verdict: "wrong", quote: "abc def ghi", where: ["b6"] })] } : fine;
    w.answers.correct = () => ({ drop: ["b6", "b2"] });
  });
  const long = await drop(300);
  assert.equal(long.r.status, "ready", long.r.error ?? "");
  assert.deepEqual(long.r.script!.beats.map((b) => b.id), ["b1", "b2", "b3", "b4", "b5", "b7", "b8", "b9", "b10"]); // b2 was not flagged
  const short = await drop(250);
  assert.equal(short.r.status, "failed"); assert.equal(short.r.script!.beats.length, 10);
});

test("a broken channel rule is corrected the same way", async () => {
  const { r, w } = await go((w) => {
    w.answers.rules = (n) => ({ rules: [1, 2, 3, 4].map((rule) => n === 1 && rule === 1 ? { rule, broken: true, why: "blood", quote: "James died", where: ["b5"], safe: [{ where: "b5", text: "James left." }] } : { rule, broken: false }) });
    w.answers.correct = () => ({ fixes: [{ where: "b5", text: "James left." }] });
  }, { niche: "horror stories" });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.equal(count(w, "facts"), 0); assert.equal(r.script!.beats[4]!.narration, "James left.");
  assert.match(w.prompts.find((p) => p.includes("# Flagged"))!, /No gore blood[\s\S]*STYLE GUIDE/);
});

test("layout remarks redraw only that shot; leftovers are logged and accepted", async () => {
  const msg = 'beat 3 (b3) stage: label "x" is cut off by the edge of the frame';
  let calls = 0;
  const fixed = await go((w) => {
    w.deps.validateScript = (_i, s) => (s.beats[2]!.scene.template === "fixed" ? [] : [msg]);
    w.answers.shots = () => { calls++; return { shots: [{ id: "b3", scene: { template: "fixed", params: {} } }, { id: "b4", scene: { template: "sneaky", params: {} } }] }; };
  });
  assert.equal(fixed.r.status, "ready", fixed.r.error ?? ""); assert.equal(calls, 1);
  assert.deepEqual(fixed.r.script!.beats[3], base().beats[3]); assert.equal(fixed.r.script!.beats[2]!.narration, base().beats[2]!.narration);
  const left = await go((w) => { w.deps.validateScript = () => [msg]; });
  assert.equal(left.r.status, "ready", left.r.error ?? ""); assert.equal(count(left.w, "shots"), 2); assert.equal(count(left.w, "repair"), 0);
  assert.ok(left.s.list("events").some((e) => e.level === "warn" && /small staging or pace flaw/.test(e.message)));
});
test("invalid parameters still block, however small they look", async () => {
  const { r, w } = await go((w) => { w.deps.validateScript = () => ['beat 3 (b3) stage: params.place: "moon" is not one of sea, field']; });
  assert.equal(r.status, "failed"); assert.match(r.error!, /moon/); assert.ok(!w.calls.includes("render"));
});

test("a crash between rounds repeats neither judgement nor round", async () => {
  const s = store(), c = channel({ niche: "strange history" }), w = world();
  w.answers.revise = () => base(); s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  w.answers.facts = (n) => n === 1 ? { claims: [claim({ quote: "James died and" })] } : fine;
  w.answers.correct = () => { throw new Error("odd"); };
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "voicing");
  w.answers.correct = () => ({ fixes: [{ where: "b5", text: "James died." }] }); w.clock.t += 3600_000; w.calls.length = 0;
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "ready");
  assert.deepEqual(w.calls, ["correct", "watch", "explain", "rules", "facts", "narrate", "render"]);
});
test("a failed video can be tried again from its text", async () => {
  const { r, s, c, w } = await go((w) => { w.media = { lufs: -40 }; });
  assert.equal(r.status, "failed"); w.media = {}; w.calls.length = 0;
  assert.ok(retryVideo(s, r.id)); assert.ok(!retryVideo(s, r.id));
  assert.equal((await produceVideo(s, c, r.id, w.deps)).status, "ready"); assert.ok(!w.calls.includes("write"));
});
test("places are recognised loosely but changed exactly", () => {
  const s = base();
  assert.deepEqual(["Beat b5", "B5", "Description", "b99"].map((x) => toPlace(s, x)), ["b5", "b5", "description", null]);
  assert.equal(applyFixes(s, [{ where: "b5", text: "x" }], new Set(["b4"])), s);
});
