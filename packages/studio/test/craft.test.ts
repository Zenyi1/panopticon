import assert from "node:assert/strict";
import { test } from "node:test";
import type { Script } from "@pan/core";
import { MAX_HOOK_WORDS, opensWith } from "../src/hooks.ts";
import { createVideoFromIdea, produceVideo } from "../src/index.ts";
import { pickPrompt } from "../src/prompts.ts";
import { problemsWith } from "../src/write.ts";
import { channel, hooks, idea, script, seen, store, world, type World } from "./fakes.ts";

async function go(tweak: (w: World) => void, o: Record<string, unknown> = {}) {
  const s = store(), c = channel(o), w = world(); tweak(w);
  s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  return { s, c, w, r: await produceVideo(s, c, v.id, w.deps) };
}
const count = (w: World, k: string) => w.calls.filter((c) => c === k).length;
const promptOf = (w: World, k: string, n = 0) => w.prompts[w.calls.filter((c) => c !== "narrate" && c !== "render").flatMap((c, i) => c === k ? [i] : [])[n]!]!;
const problems = (s: Script) => problemsWith(store(), channel(), s, world().deps, false);

test("openings: a stranger picks blind, the writer builds on the winner, and its type is recorded", async () => {
  const { r, w, s } = await go((w) => { w.answers.pick = (_n, p) => ({ best: Number(new RegExp(`(\\d)\\. You hear: "${hooks[4]!.line}"`).exec(p)![1]), why: "I want to know." }); });
  assert.equal(r.status, "ready", r.error ?? "");
  const pick = promptOf(w, "pick");
  for (const h of hooks) { assert.ok(pick.includes(h.line)); assert.ok(!pick.includes(h.type)); }
  assert.ok(!/Ferry|porter/i.test(pick));
  assert.match(promptOf(w, "revise"), new RegExp(`First words spoken: ${hooks[4]!.line}\nFirst picture: p4\nFirst sound: s4`));
  assert.equal(r.traits.hookType, "stakes"); assert.equal(s.get("videos", { id: r.id })!.traits.hookType, "stakes");
  const log = s.list("events").find((e) => /Opening for/.test(e.message))!;
  assert.match(log.message, /\(stakes\) won against.*\(shocking-fact\)/);
});
test("openings that take too long to say are never shown; too few good ones are asked for again", async () => {
  const long = { ...hooks[0]!, line: Array(MAX_HOOK_WORDS + 1).fill("river").join(" ") };
  const { w, r } = await go((w) => { w.answers.hooks = () => ({ hooks: [long, ...hooks.slice(1)] }); });
  assert.equal(r.status, "ready", r.error ?? ""); assert.ok(!promptOf(w, "pick").includes(long.line));
  const few = await go((w) => { w.answers.hooks = () => ({ hooks: [hooks[0], hooks[0], hooks[1], long] }); });
  assert.match(few.r.error!, /at least 4 lines of different types/);
});
test("the chosen opening must really be the first words", async () => {
  assert.ok(opensWith(script(270, 2), hooks[3]!.line)); assert.ok(!opensWith(script(270, 3), hooks[3]!.line));
  const { w, r } = await go((w) => { w.answers.revise = () => script(270, 3); w.answers.repair = () => ({ beats: [script(270, 2).beats[0]] }); });
  assert.equal(r.status, "ready", r.error ?? ""); assert.match(promptOf(w, "repair"), /must open with exactly these words/);
  assert.ok(r.script!.beats[0]!.narration.startsWith(hooks[0]!.line));
});
test("a crash after the choice does not pay for it again", async () => {
  const s = store(), c = channel(), w = world(); s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  w.answers.revise = () => { throw new Error("odd"); }; await produceVideo(s, c, v.id, w.deps);
  delete w.answers.revise; w.clock.t += 3600_000; assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "ready");
  assert.deepEqual([count(w, "hooks"), count(w, "pick"), count(w, "write")], [1, 1, 1]);
});

test("a first sentence that rambles is refused", async () => {
  const s = script(); s.beats[0] = { ...s.beats[0]!, narration: `${Array(13).fill("river").join(" ")}.` };
  assert.ok((await problems(s)).some((p) => /first sentence has 13 spoken words/.test(p)));
});
test("a beat is a sayable unit", async () => {
  const s = script(), set = (i: number, narration: string) => { s.beats[i] = { ...s.beats[i]!, narration }; };
  set(3, "He also roofed over a rowing boat"); set(4, "and sent it under the Thames, crew included."); set(5, "He called it done:"); set(6, "“It floats.”"); set(7, "It lifts one thumb,");
  assert.deepEqual((await problems(s)).filter((p) => /middle of a sentence/.test(p)).map((p) => p.slice(0, 7)), ["beat b4", "beat b8"]);
});
test("tone and music must move", async () => {
  const s = script(), flat = { ...s, beats: s.beats.map((b) => ({ ...b, delivery: "ominous" as const, music: { mood: "dread" as const, energy: 1 } })) };
  const p = await problems(flat); assert.ok(p.some((x) => /only 1 way of speaking \(ominous\)/.test(x)) && p.some((x) => /music never changes/.test(x)), p.join());
  const early = { ...s, beats: s.beats.map((b, i) => ({ ...b, music: { mood: i < 5 ? "sneaky" as const : "chase" as const, energy: i === 1 ? 1 : 0.5 } })) };
  assert.ok((await problems(early)).some((x) => /strongest at b2, in the first half/.test(x)));
  const quiet = { ...s, beats: s.beats.map((b, i) => i % 3 ? b : { ...b, music: { mood: "none" as const, energy: 0 } }) };
  assert.ok((await problems(quiet)).some((x) => /"none" is only for the moment/.test(x)));
  assert.deepEqual(await problems({ ...s, beats: s.beats.map((b, i) => i === 7 ? { ...b, music: { mood: "none" as const, energy: 0 } } : b) }), []);
});
test("a changed tone is spoken again", async () => {
  const { w, r } = await go((w) => { let once = true; w.deps.measureActivity = (_s, x, n) => ({ avgShotSec: 2, changesPerMinute: 40, quietestAt: 0, longestStaticSec: n.wavPath && once && x.beats.length === 10 ? (once = false, 7) : 2 }); w.answers.repair = () => ({ beats: [{ ...script(270, 2).beats[3]!, delivery: "hushed" }] }); });
  assert.equal(r.status, "ready", r.error ?? ""); assert.equal(count(w, "narrate"), 2);
});

const maths = { niche: "visual mathematics" };
test("explainers: the viewer's own explanation is judged by someone else; a wrong one leads to a simpler rewrite", async () => {
  const { r, w } = await go((w) => { w.answers.watch = (n) => seen({ explain: n === 1 ? "Something about squares." : "Two corners make the square.", lost: n === 1 ? [{ beat: "b5", why: "what is a hypotenuse" }] : [] }); w.answers.explain = (n) => ({ correct: n > 1, why: "No reason given." }); w.answers.revise = (n) => { const a = script(270, 2); return { ...a, beats: a.beats.map((b, i) => i === 3 ? { ...b, narration: script(270, 4 + n).beats[3]!.narration } : b) }; }; }, maths);
  assert.equal(r.status, "ready", r.error ?? ""); assert.deepEqual([count(w, "watch"), count(w, "explain"), count(w, "revise")], [2, 2, 2]);
  assert.match(promptOf(w, "revise", 1), /Something about squares[\s\S]*No reason given[\s\S]*Make it simpler, not longer[\s\S]*b5: what is a hypotenuse/);
  assert.match(promptOf(w, "revise", 1), /First words spoken/); // the chosen opening survives
  assert.match(r.quality!.checks.find((c) => c.name === "Understood")!.detail, /Two corners make the square.*Correct\. Lost nowhere/);
});
test("explainers: losing the thread twice fails even with the right answer; once is only noted", async () => {
  const lost = (k: number) => (w: World) => { w.answers.watch = () => seen({ explain: "x", lost: Array(k).fill({ beat: "b2", why: "too quick" }) }); };
  assert.equal((await go(lost(1), maths)).r.status, "ready");
  const two = await go(lost(2), maths); assert.equal(two.r.status, "failed"); assert.match(two.r.error!, /Understood.*Lost at b2: too quick/);
});
test("a true story may close on a dry line after its peak; a made-up one may not. Stories are not quizzed", async () => {
  const small = (w: World) => { w.answers.watch = () => seen({ biggest: false }); };
  assert.equal((await go(small, { niche: "strange history" })).r.status, "ready");
  const story = await go(small); assert.equal(story.r.status, "failed"); assert.equal(count(story.w, "explain"), 0);
});
test("the picker sees what a scroller would: words, picture and sound", () => assert.match(pickPrompt([hooks[0]!]).prompt, /You hear: .*\n.*You see: p0\n.*Sound: s0/));
