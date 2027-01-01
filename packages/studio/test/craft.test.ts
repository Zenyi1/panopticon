import assert from "node:assert/strict";
import { test } from "node:test";
import type { Script } from "@pan/core";
import { MAX_HOOK_WORDS, opensWith } from "../src/hooks.ts";
import { explainerProblems, givesAway, isExplainer, type Planned } from "../src/explainer.ts";
import { createVideoFromIdea, produceVideo, proposeIdeas } from "../src/index.ts";
import { pickPrompt } from "../src/prompts.ts";
import { problemsWith } from "../src/write.ts";
import { channel, explained, hooks, idea, script, seen, store, world, type World } from "./fakes.ts";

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

const maths = { niche: "visual mathematics", targetSeconds: { min: 62, max: 75 } };
const explains = (w: World) => { w.answers.write = () => explained(185, 1); w.answers.revise = () => explained(); };
test("explainers: answer and reason are both needed; the strict judge is not the viewer", async () => {
  const { r, w } = await go((w) => { explains(w); w.answers.watch = (n) => seen({ answer: "One big", because: n === 1 ? "The picture showed it." : "It covers both." }); w.answers.child = (n) => ({ answer: true, reason: n > 1, why: "Only a slogan." }); w.answers.revise = (n) => { const s = explained(); return { ...s, beats: s.beats.map((b, i) => i === 3 ? { ...b, narration: script(185, 4 + n).beats[3]!.narration } : b) }; }; }, maths);
  assert.equal(r.status, "ready", r.error ?? ""); assert.deepEqual([count(w, "watch"), count(w, "child"), count(w, "revise"), count(w, "explain")], [2, 2, 2, 0]);
  assert.match(promptOf(w, "revise", 1), /The picture showed it[\s\S]*No real reason\. Only a slogan[\s\S]*Make it simpler, not longer[\s\S]*take something away/);
  assert.match(promptOf(w, "revise", 1), /First words spoken/); // the chosen opening survives
  assert.match(r.quality!.checks.find((c) => c.name === "Understood")!.detail, /twelve-year-old.*It covers both.*Correct\. Lost nowhere/);
  assert.match(r.quality!.checks.find((c) => c.name === "Pace")!.detail, /\(160 to 180\)/);
  assert.ok((r.script as Planned).plan, "the plan is kept with the script");
});
const spots = (k: number, why = "what is that line") => Array.from({ length: k }, (_, i) => ({ beat: `b${i + 2}`, why }));
/** Every rewrite is a new text, so the viewer is asked about each. */
const rewrites = (w: World) => { explains(w); w.answers.revise = (n) => { const s = explained(); return { ...s, title: `Version ${n}`, beats: s.beats.map((b, i) => i === 3 ? { ...b, narration: script(185, 4 + n).beats[3]!.narration } : b) }; }; };
test("one lost step always means a rewrite; when none are left it is a remark, on the version followed best", async () => {
  const { r, w } = await go((w) => { rewrites(w); w.answers.watch = (n) => seen({ lost: spots([2, 1, 3][n - 1]!) }); }, maths);
  assert.equal(r.status, "ready", r.error ?? ""); assert.deepEqual([count(w, "revise"), count(w, "watch")], [3, 3]);
  assert.equal(r.title, "Version 2"); assert.match(r.quality!.checks.find((c) => c.name === "Understood")!.detail, /^Accepted with a remark.*Lost at b2/);
  const good = await go((w) => { rewrites(w); w.answers.watch = (n) => seen({ lost: spots(n === 1 ? 1 : 0) }); }, maths);
  assert.equal(good.r.title, "Version 2"); assert.equal(count(good.w, "revise"), 2); assert.match(good.r.quality!.checks.find((c) => c.name === "Understood")!.detail, /^Explained/);
});
test("two lost steps, or a wrong answer or reason, block for good", async () => {
  const two = await go((w) => { rewrites(w); w.answers.watch = () => seen({ lost: spots(2) }); }, maths);
  assert.equal(two.r.status, "failed"); assert.match(two.r.error!, /Understood.*Lost at b2/);
  for (const o of [{ answer: false, reason: true }, { answer: true, reason: false }]) assert.equal((await go((w) => { rewrites(w); w.answers.child = () => ({ ...o, why: "no" }); }, maths)).r.status, "failed");
});
test("having to work for it never asks for a rewrite, but guides one", async () => {
  const hard = await go((w) => { rewrites(w); w.answers.watch = () => seen({ hard: spots(3, "quick") }); }, maths);
  assert.equal(hard.r.status, "ready", hard.r.error ?? ""); assert.equal(count(hard.w, "revise"), 1); assert.match(hard.r.quality!.checks.find((c) => c.name === "Understood")!.detail, /Lost nowhere\. Had to work at b2: quick/);
  const both = await go((w) => { rewrites(w); w.answers.watch = (n) => seen(n === 1 ? { lost: spots(1), hard: [{ beat: "b9", why: "a mouthful" }] } : {}); }, maths);
  assert.match(promptOf(both.w, "revise", 1), /b9: a mouthful \(the viewer followed, but had to work/);
});
test("a worse rewrite is not built on", async () => {
  const { w } = await go((w) => { rewrites(w); w.answers.watch = (n) => seen({ lost: spots([1, 3, 0][n - 1]!) }); }, maths);
  assert.match(promptOf(w, "revise", 2), /"title":"Version 1"/);
});
test("the kept version still has to pass the fact check, and its corrections are not undone", async () => {
  const claim = { claim: "c", verdict: "wrong", quote: "zzz", where: ["b5"], safe: [{ where: "b5", text: "x" }], why: "no" }, fixed = script(185, 9).beats[4]!.narration;
  const { r, w } = await go((w) => { rewrites(w); w.answers.watch = () => seen({ lost: spots(1) }); w.answers.facts = (n) => ({ claims: [n === 1 ? claim : { claim: "c", verdict: "correct" }] }); w.answers.correct = () => ({ fixes: [{ where: "b5", text: fixed }] }); }, maths);
  assert.equal(r.status, "ready", r.error ?? ""); assert.equal(count(w, "facts"), 2); assert.equal(r.script!.beats[4]!.narration, fixed);
});
test("true stories keep their own bar: one lost step passes, two do not", async () => {
  const of = (k: number) => go((w) => { w.answers.watch = () => seen({ lost: spots(k) }); }, { niche: "strange history" });
  assert.equal((await of(1)).r.status, "ready"); assert.equal((await of(2)).r.status, "failed");
});
test("explainers have their own shape and calmer pace; told stories keep theirs", async () => {
  const c = channel(maths), of = (s: Planned) => problemsWith(store(), c, s, world().deps), s = explained(), plan = s.plan!;
  assert.deepEqual(await of(s), []);
  const has = async (x: Planned, re: RegExp) => { const p = await of(x); assert.ok(p.some((q) => re.test(q)), `${re}: ${p.join(" | ")}`); };
  await has({ ...s, plan: undefined }, /plan is missing/);
  await has({ ...s, plan: { ...plan, steps: [...plan.steps, { name: "more", beats: [] }] } }, /has 4 steps/);
  await has({ ...s, plan: { ...plan, steps: [plan.steps[1]!, plan.steps[0]!, plan.steps[2]!] } }, /once and in order/);
  await has({ ...s, plan: { ...plan, objects: ["a", "b", "c", "d"].map((id) => ({ id, word: id })) } }, /has 4 objects/);
  await has({ ...s, beats: s.beats.map((b) => b.id === "b4" ? { ...b, holdSeconds: 0 } : b) }, /b4 ends step 1/);
  await has({ ...s, beats: s.beats.map((b) => b.id === "b3" ? { ...b, holdSeconds: 1 } : b) }, /silence in b3/);
  await has({ ...s, beats: [...s.beats, ...[11, 12, 13].map((k) => ({ ...s.beats[2]!, id: `b${k}` }))] }, /13 beats are too many/);
  assert.ok(isExplainer(c)); for (const niche of ["strange history", "horror stories", "true science stories"]) assert.ok(!isExplainer(channel({ niche })), niche);
});
test("explainers: one lasting picture, and nothing on the board that the plan does not know", () => {
  const c = channel({ ...maths, style: "chalk-vector" }), box = { type: "rect", id: "box", center: [0, 0] }, pizza = { type: "circle", id: "pizza", center: [0, 0] };
  const make = (edit: (i: number) => Record<string, unknown> | undefined): Planned => {
    const s = explained(), say = (i: number, n: string) => i === 0 ? `Which pizza. ${n}` : i === 4 ? `The box. ${n}` : n;
    return { ...s, plan: { ...s.plan!, objects: [{ id: "pizza", word: "pizzas" }, { id: "box", word: "box" }] }, beats: s.beats.map((b, i) => ({ ...b, narration: say(i, b.narration), scene: i === 9 ? { template: "ending", params: {} } : { template: "stage", params: edit(i) ?? { objects: [pizza, { ...pizza, id: "pizza-slice1" }, { type: "line", id: "mark-1" }, { type: "text", text: "18" }, ...(i >= 4 ? [box] : [])] } } })) };
  };
  const of = (edit: Parameters<typeof make>[0]) => explainerProblems(c, make(edit)).join(" | ");
  assert.equal(of(() => undefined), "");
  assert.match(of((i) => i === 2 ? { objects: [box] } : undefined), /beat b3: the one lasting picture, "pizza", is missing.*"box" appears but "box" is not said/);
  assert.match(of((i) => i === 2 ? { objects: [pizza], shots: [{ at: 0.5, objects: [{ type: "text", text: "x" }] }] } : undefined), /missing from one of its pictures/);
  assert.match(of((i) => i === 2 ? { objects: [pizza, { type: "dot", id: "lamp" }, { type: "line" }] } : undefined), /not in the plan: lamp \(b3\), a line without an id \(b3\)/);
  assert.match(of((i) => i === 2 ? { objects: [pizza], shots: [{ at: 0.5, scene: { template: "chance" } }] } : undefined), /another template/);
  const parts = (n: number) => ({ objects: [pizza, ...Array.from({ length: n }, (_, k) => ({ ...pizza, id: `pizza-slice${k}` })), { type: "text", text: "x" }] });
  assert.match(of((i) => i === 2 ? parts(10) : undefined), /beat b3: 11 shapes in one picture are a crowd \(at most 10\)/); assert.match(of((i) => i === 0 ? parts(6) : undefined), /beat b1: 7 shapes.*at most 6 in the opening/);
  const other = make(() => undefined); other.beats[3] = { ...other.beats[3]!, scene: { template: "circle-lab", params: {} } };
  assert.match(explainerProblems(c, other).join(), /beat b4: "circle-lab" is a new set-up/);
});
test("explainer ideas: a second judge turns down what needs a caveat or several pictures, and says why in the next round", async () => {
  const s = store(), w = world(), q = (title: string, premise: string) => ({ brief: 1, title, premise: premise.repeat(6), thing: "pizza", guess: "Two small ones.", answer: "One big one.", because: "It covers more." });
  w.answers.ideas = (n) => ({ ideas: [n === 1 ? q("A short wire", "wire lamp shadow ") : q("One big pizza", "pizza dough cheese ")] });
  w.answers.screen = (n) => ({ verdicts: [{ pitch: 1, right: true, everyday: n > 1, surprising: true, onePicture: n > 1, caveat: n === 1 ? "the tips are left out" : "None.", why: "w" }] });
  const got = await proposeIdeas(s, channel(maths), 1, w.deps);
  assert.deepEqual(got.map((i) => i.title), ["One big pizza"]); assert.match(got[0]!.premise, /Most people guess: Two small ones\. Answer: One big one\. Because: It covers more\./);
  assert.match(promptOf(w, "ideas", 1), /"A short wire" is not about an everyday thing, needs more than one simple picture, needs a caveat \(the tips are left out\)/);
  const many = world(); many.answers.ideas = () => ({ ideas: [q("A short wire", "wire lamp shadow "), q("One big pizza", "pizza dough cheese "), q("Two coins", "coins rolling table ")] });
  many.answers.screen = () => ({ verdicts: [1, 2, 3].map((pitch) => ({ pitch, right: pitch > 1, everyday: true, surprising: true, onePicture: true, why: "w" })) });
  assert.deepEqual((await proposeIdeas(store(), channel(maths), 1, many.deps)).map((i) => i.title), ["One big pizza"]); assert.equal(count(many, "ideas"), 1);
  const plain = world(); plain.answers.ideas = () => ({ ideas: [{ brief: 1, title: "The Usher", premise: "A queue barrier waits for one more customer every night." }] });
  assert.equal((await proposeIdeas(store(), channel(), 1, plain.deps)).length, 1); assert.equal(count(plain, "screen"), 0);
});
test("horror is told to frighten before it is clever; other channels are not", async () => {
  const horror = await go(() => {}), history = await go(() => {}, { niche: "strange history" });
  const sys = (w: World) => w.systems.filter((x) => /You write and direct/.test(x)).join();
  assert.match(sys(horror.w), /fear comes first/); assert.doesNotMatch(sys(history.w), /fear comes first/);
});
test("a true story may close on a dry line after its peak; a made-up one may not. Stories are not quizzed", async () => {
  const small = (w: World) => { w.answers.watch = () => seen({ biggest: false }); };
  assert.equal((await go(small, { niche: "strange history" })).r.status, "ready");
  const story = await go(small); assert.equal(story.r.status, "failed"); assert.equal(count(story.w, "explain"), 0);
});
test("the picker sees what a scroller would: words, picture and sound", () => assert.match(pickPrompt([hooks[0]!]).prompt, /You hear: .*\n.*You see: p0\n.*Sound: s0/));
test("explainers: a title or description never tells the answer", async () => {
  const plan = { ...explained().plan!, question: { text: "How many of 16 squares go in pairs?", beats: [] }, answer: { text: "No, only 6 pairs", because: "x", beats: [] } };
  for (const t of ["Two missing corners make this chocolate bar impossible", "Why you can’t snap this bar", "You only get 6 pairs"]) assert.ok(givesAway(t, plan), t);
  for (const t of ["Can you snap this bar into pairs?", "Is this chocolate bar impossible?", "16 squares, two bites, one puzzle"]) assert.equal(givesAway(t, plan), null, t);
  const s = explained(), p = await problemsWith(store(), channel(maths), { ...s, title: "This is impossible" }, world().deps);
  assert.ok(p.some((x) => /title gives the answer away \("impossible"\)/.test(x))); assert.ok(!(await problems({ ...script(), title: "This is impossible" })).length);
});
test("a giveaway only a reader notices is reworded before the facts are checked, without another viewing", async () => {
  const { r, w } = await go((w) => { explains(w); w.answers.child = () => ({ answer: true, reason: true, why: "y", spoilsTitle: true, title: "Which pizza would you pick?", spoilsDescription: true, description: "It can't be the small one." }); }, maths);
  assert.equal(r.status, "ready", r.error ?? ""); assert.equal(r.title, "Which pizza would you pick?"); assert.equal(r.script!.title, r.title);
  assert.equal(r.script!.description, "d", "a replacement that gives it away too is not used");
  assert.deepEqual([count(w, "watch"), count(w, "facts")], [1, 1]); assert.match(promptOf(w, "facts"), /Which pizza would you pick/);
});
test("words and pictures must agree, and horror puts what is in front in front", async () => {
  const horror = await go(() => {}), calm = await go(explains, maths);
  assert.match(promptOf(horror.w, "write"), /said and what is drawn must agree/); assert.match(promptOf(calm.w, "write"), /said and what is drawn must agree/);
  const sys = (w: World) => w.systems.find((x) => /You write and direct/.test(x))!;
  assert.match(sys(horror.w), /drawn in front/); assert.doesNotMatch(sys(calm.w), /drawn in front/);
});
