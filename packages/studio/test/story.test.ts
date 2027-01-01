import assert from "node:assert/strict";
import { test } from "node:test";
import type { Script } from "@pan/core";
import { createVideoFromIdea, produceVideo } from "../src/index.ts";
import { activityProblems, paceCheck, plannedNarration, wpmOf } from "../src/pacing.ts";
import { plainShot } from "../src/places.ts";
import { MAX_ENDINGS } from "../src/produce.ts";
import { critiquePrompt, viewerPrompt, writePrompt } from "../src/prompts.ts";
import { readingSpeed, recordPace } from "../src/text.ts";
import { isSeries } from "../src/viewer.ts";
import { problemsWith, writeContext } from "../src/write.ts";
import { byBeat, channel, idea, script, seen, store, traits, world, type World } from "./fakes.ts";

async function go(tweak: (w: World) => void, o: Record<string, unknown> = {}) {
  const s = store(), c = channel(o), w = world(); tweak(w);
  s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  return { s, c, w, r: await produceVideo(s, c, v.id, w.deps) };
}
const count = (w: World, k: string) => w.calls.filter((c) => c === k).length;
const check = (r: { quality: { checks: { name: string; passed: boolean; detail: string }[] } | null }, name: string) => r.quality!.checks.find((c) => c.name === name)!;
const notes = (o = {}) => ({ notes: [], hook: true, rises: ["b3", "b6", "b9"], flat: [], ...o });

test("reading speed: a slow channel is brought up to a brisk pace, a brisk one is left alone", () => {
  const s = store(), slow = channel({ voice: { id: "a", speed: 0.95 } }), fine = channel({ voice: { id: "a", speed: 1.15 } });
  assert.ok(Math.abs(readingSpeed(s, slow) * 2.75 * 60 - 184) < 1);
  assert.equal(readingSpeed(s, fine), 1.15);
  recordPace(s, fine, script(400), 100, 1.15); // this voice turns out to talk much faster
  assert.ok(readingSpeed(s, fine) < 1.15);
});
test("the finished narration is 175 to 205 words a minute, whatever speed the channel file has", async () => {
  for (const speed of [0.9, 1.1, 1.4]) {
    const { r, c } = await go(() => {}, { voice: { id: "am_michael", speed } });
    assert.equal(r.status, "ready", r.error ?? "");
    const wpm = wpmOf(c, r.script!, r.durationSec!); assert.ok(wpm >= 175 && wpm <= 205, `${speed}: ${wpm}`);
    assert.match(check(r, "Pace").detail, /words a minute/);
  }
});
test("silence is allowed once, and briefly", async () => {
  const s = store(), c = channel(), w = world(), hold = (...h: number[]): Script => { const x = script(); return { ...x, beats: x.beats.map((b, i) => ({ ...b, holdSeconds: h[i] ?? 0 })) }; };
  const about = async (x: Script) => (await problemsWith(s, c, x, w.deps)).filter((p) => /holdSeconds/.test(p)).length;
  assert.deepEqual([await about(hold()), await about(hold(0, 1.2)), await about(hold(0.5, 0.5)), await about(hold(2))], [0, 0, 1, 1]);
});
test("a beat with too many words must be split", async () => {
  const p = await problemsWith(store(), channel(), script(270, 1, 7), world().deps);
  assert.ok(p.some((x) => /beat b1: 39 spoken words.*split/.test(x)));
});
test("slow pictures are found before the voice is made, name the beat, and are repaired", async () => {
  const s = store(), c = channel(), w = world(); byBeat(w);
  const x = script(270, 1, 34), plan = plannedNarration(s, c, x);
  assert.ok(Math.abs(plan.durationSec - 90) < 2);
  x.beats[4] = { ...x.beats[4]!, narration: Array(20).fill("river").join(" ") };
  const p = await activityProblems(c, x, plannedNarration(s, c, x), w.deps, "planned");
  assert.ok(p.some((m) => /beat b5: nothing new appears for 6\.\d s/.test(m)) && p.some((m) => !/shots last/.test(p.join())), p.join("\n"));
  const { r, w: w2 } = await go((w) => { byBeat(w); w.answers.repair = () => ({ remove: script().beats.map((b) => b.id), beats: script(270, 2, 34).beats.map((b) => ({ ...b, id: `n${b.id}` })) }); });
  assert.equal(r.status, "ready", r.error ?? "");
  assert.equal(count(w2, "repair"), 1); assert.ok(w2.calls.indexOf("repair") < w2.calls.indexOf("narrate"));
});
test("limits: 3 s still, 35 changes a minute, 3 s shots, and no shot limit on the chalkboard", async () => {
  const s = store(), x = script(), check = async (style: string, o: object) => {
    const c = channel({ style }), w = world(); w.deps.measureActivity = () => ({ longestStaticSec: 2.9, avgShotSec: 2.9, changesPerMinute: 36, quietestAt: 0, ...o });
    const n = { ...plannedNarration(s, c, x), durationSec: 89 }; return [(await paceCheck(c, x, n, w.deps)).passed, (await activityProblems(c, x, n, w.deps, "measured")).length > 0];
  };
  for (const style of ["ink-noir", "stick-deadpan", "chalk-vector"]) {
    assert.deepEqual(await check(style, {}), [true, false]);
    assert.deepEqual(await check(style, { longestStaticSec: 3.1 }), [false, true]);
    assert.deepEqual(await check(style, { changesPerMinute: 34 }), [false, true]);
    assert.deepEqual(await check(style, { avgShotSec: 6 }), style === "chalk-vector" ? [true, false] : [false, true]);
  }
});
test("pictures that stay too slow fail the video before anything is rendered", async () => {
  const { r, w } = await go((w) => byBeat(w));
  assert.equal(r.status, "failed"); assert.match(r.error!, /shots last 8\.\d s on average/); assert.equal(count(w, "render"), 0);
});
test("a near miss in estimated pace does not cost the script when the real voice is fine", async () => {
  const { r, w } = await go((w) => { w.deps.measureActivity = (_s, _x, n) => ({ avgShotSec: 2, changesPerMinute: 40, quietestAt: 0, longestStaticSec: n.wavPath ? 2.9 : 3 }); });
  assert.equal(r.status, "ready", r.error ?? ""); assert.equal(count(w, "write"), 1); assert.equal(count(w, "repair"), 2);
});
test("pictures are timed again with the real voice", async () => {
  const { r, w } = await go((w) => { w.deps.measureActivity = (_s, x, n) => ({ avgShotSec: 2.5, changesPerMinute: 40, quietestAt: 0, longestStaticSec: n.wavPath && x.beats.some((b) => b.id === "b2" && b.scene.template !== "cut") ? 7 : 2 }); w.answers.repair = (_n, p) => ({ beats: /beat b2: nothing new appears for 7\.0 s/.test(p) ? [{ ...script(270, 2).beats[1]!, scene: { template: "cut", params: {} } }] : [] }); });
  assert.equal(r.status, "ready", r.error ?? ""); assert.equal(count(w, "repair"), 1); assert.equal(count(w, "render"), 1);
  assert.equal(r.script!.beats[1]!.scene.template, "cut");
});

test("story rules: a weak hook, too few rises and empty beats reach the writer even if the editor wrote no note", async () => {
  const { w } = await go((w) => { w.answers.critique = () => notes({ hook: false, rises: ["b2", "b2"], flat: ["b4", "b7"] }); });
  const p = w.prompts[w.calls.indexOf("revise")]!;
  assert.match(p, /first two seconds do not hook/); assert.match(p, /rise only 1 time \(b2\).*at least 3/); assert.match(p, /Nothing happens in b4, b7/);
  const ok = await go((w) => { w.answers.critique = () => notes(); });
  assert.equal(count(ok.w, "revise"), 1); // only to build in the chosen opening
});

test("an ending that is unclear, unseen, small or unfinished is rewritten as a whole; the viewer's words go along", async () => {
  for (const fault of ["heard", "sure", "shown", "biggest", "complete"]) {
    const { r, w } = await go((w) => { w.answers.watch = (n) => n === 1 ? seen({ [fault]: false, ending: "A cushion sank, I think.", problem: "No idea what was there.", swipe: { beat: "b4", why: "slow" } }) : seen(); w.answers.revise = (n) => script(270, n + 1); });
    assert.equal(r.status, "ready", `${fault}: ${r.error}`);
    assert.deepEqual([count(w, "revise"), count(w, "watch"), count(w, "repair"), count(w, "rules"), count(w, "narrate")], [2, 2, 0, 1, 1]);
    assert.match(w.prompts.filter((_, i) => w.calls.filter((k) => !/narrate|render/.test(k))[i] === "revise")[1]!, /A cushion sank, I think[\s\S]*b4: that viewer would have swiped/);
    assert.match(check(r, "Ending").detail, /stood up and took him/);
  }
});
test("an ending that never lands fails the video with what the viewer said", async () => {
  const { r, w } = await go((w) => { w.answers.watch = () => seen({ complete: false, ending: "Nothing happened." }); w.answers.revise = (n) => script(270, n + 1); });
  assert.equal(r.status, "failed"); assert.match(r.error!, /after 2 rewrites.*Nothing happened.*part one/);
  assert.deepEqual([count(w, "revise"), count(w, "watch"), count(w, "narrate")], [1 + MAX_ENDINGS, 1 + MAX_ENDINGS, 0]);
  assert.equal(check(r, "Ending").passed, false);
});
test("a crash during an ending rewrite does not use it up", async () => {
  const s = store(), c = channel(), w = world(); s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  w.answers.watch = (n) => seen({ shown: n > 1 }); w.answers.revise = (n) => { if (n === 2) throw new Error("odd"); return script(270, n + 1); };
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "scripting");
  w.clock.t += 3600_000;
  assert.equal((await produceVideo(s, c, v.id, w.deps)).status, "ready"); assert.equal(count(w, "watch"), 2);
});
test("only a format that says it is a series may stay open", async () => {
  const f = (description: string) => ({ formats: [{ id: "f1", description }] });
  assert.ok(isSeries(channel(f("A serial told in parts.")), traits)); assert.ok(!isSeries(channel(f("Self-contained, never a series.")), traits)); assert.ok(!isSeries(channel(), traits));
  const open = (w: World) => { w.answers.watch = () => seen({ complete: false }); };
  assert.equal((await go(open, f("A series in three parts."))).r.status, "ready");
  assert.equal((await go(open)).r.status, "failed");
});
test("a correction early in a story does not ask the viewer again", async () => {
  const wrong = { claim: "c", verdict: "wrong", quote: "zzz", where: ["b2"], why: "no", safe: [{ where: "b2", text: "x" }] };
  const { r, w } = await go((w) => { w.answers.facts = (n) => ({ claims: [n === 1 ? wrong : { claim: "c", verdict: "correct" }] }); w.answers.correct = () => ({ fixes: [{ where: "b2", text: script(270, 5).beats[1]!.narration }] }); }, { niche: "history" });
  assert.equal(r.status, "ready", r.error ?? ""); assert.deepEqual([count(w, "facts"), count(w, "watch")], [2, 2]); // an explanation is heard again
  const horror = await go((w) => { w.answers.rules = (n) => ({ rules: [1, 2, 3, 4].map((rule) => n === 1 && rule === 1 ? { rule, broken: true, why: "x", quote: "zzz", where: ["b2"], safe: [{ where: "b2", text: "x" }] } : { rule, broken: false }) }); w.answers.correct = () => ({ fixes: [{ where: "b2", text: script(270, 5).beats[1]!.narration }] }); });
  assert.equal(horror.r.status, "ready", horror.r.error ?? ""); assert.deepEqual([count(horror.w, "rules"), count(horror.w, "watch")], [2, 1]);
});

test("the cold viewer sees only narration and plain shots, never title, premise or numbers", () => {
  const scene = { template: "stage", params: { setting: "office", actors: [{ id: "a1", who: "creature", x: 37, color: "#abc", actions: [{ at: "stood up", do: "lunge" }] }], camera: { zoom: 2.25 } } };
  assert.equal(plainShot(scene), 'stage (setting: office, actors: (id: a1, who: creature, actions: (when "stood up" is said, do: lunge)))');
  const s = { ...script(), title: "SECRET TITLE", description: "SECRET TEXT" }; s.beats[9] = { ...s.beats[9]!, scene };
  const { prompt } = viewerPrompt(s, false);
  assert.ok(!/SECRET|#abc|2\.25/.test(prompt)); assert.match(prompt, /do: lunge/);
});
test("writer and editor are told the rules", async () => {
  const s = store(), c = channel(), w = world(); s.insert("ideas", idea()); const v = createVideoFromIdea(s, c, "i1");
  const x = await writeContext(s, c, v, w.deps), p = writePrompt(x);
  assert.match(p.system, /first six or so words[\s\S]*Something happens in every beat[\s\S]*at least three times[\s\S]*The end is the biggest moment/);
  assert.match(p.prompt, /at least 3\d shots in total[\s\S]*at least 35 times a minute[\s\S]*once at most[\s\S]*The last beat uses the style's "ending" template[\s\S]*complete in this video/);
  assert.match(critiquePrompt(x, script()).system, /heard it once/);
});
