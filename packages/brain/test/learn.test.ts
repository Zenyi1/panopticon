import assert from "node:assert/strict";
import { test } from "node:test";
import { Store, type Ask } from "@pan/core";
import { chooseTraits, ensurePlaybook, learn, parseRules, rollbackPlaybook, scoreVideos } from "../src/index.ts";
import { DAY, START, addMetrics, addPost, addVideo, fakeAsk, iso, noLesson, ordinary, testChannel, traits } from "./helpers.ts";

const c = testChannel(), never: Ask = async () => { throw new Error("must not ask"); };
const now = (d: number) => () => new Date(START + d * DAY);
const setup = () => { const s = new Store(":memory:"); ensurePlaybook(s, c, iso(START)); return s; };

test("waits for evidence, and then for videos made with the new version", async () => {
  const s = setup(); ordinary(s, 7);
  assert.equal(await learn(s, c, { ask: never, now: now(20) }), null);
  ordinary(s, 1, 1000, { from: 7 });
  const v2 = await learn(s, c, { ask: noLesson, now: now(20) });
  assert.equal(v2?.version, 2); assert.match(v2!.changeSummary, /8 in total.*writing rules stay the same/);
  ordinary(s, 6, 1000, { from: 8, version: 1 });
  assert.equal(await learn(s, c, { ask: never, now: now(30) }), null, "videos from the old version say nothing about the new one");
  s.setSetting("paused:ch", "1"); ordinary(s, 6, 1000, { from: 14, version: 2 });
  assert.equal(await learn(s, c, { ask: never, now: now(40) }), null);
});

test("code decides what may change: evidence required, small steps, strength from the numbers", async () => {
  const s = setup(); ordinary(s, 9);
  s.insert("ideas", { id: "i", channelId: "ch", title: "Bad idea", premise: "", traits: traits(), source: "system", status: "rejected", decidedBy: "user", feedback: "too gory", plannedFor: null, createdAt: iso(START), decidedAt: iso(START) });
  let seen: any;
  const p = (await learn(s, c, { now: now(20), ask: fakeAsk((prompt, system) => {
    seen = prompt; assert.doesNotMatch(system, /Bad idea|lighthouse/);
    return { changes: [
      { action: "add", ruleId: null, text: "Open on one ordinary object that is slightly wrong.", evidence: ["hookType=confession", "V1"], why: "The confession hook looks promising." },
      { action: "edit", ruleId: 2, text: "An edit that cites nothing real.", evidence: ["hookType=imaginary"], why: "because" },
    ], newOption: { trait: "hookType", value: "countdown", why: "Untested." }, proposal: { kind: "new_format", title: "x", rationale: "y" } };
  }) }))!;
  const rules = parseRules(p.rules);
  assert.equal(rules.length, 4); assert.equal(rules[3]!.status, "tentative"); assert.match(rules[3]!.evidence, /hookType=confession \(9 videos/);
  assert.equal(rules[1]!.text, parseRules(s.get("playbooks", { channelId: "ch", version: 1 })!.rules)[1]!.text);
  assert.match(p.changeSummary, /Added tentative rule R4.*new hookType, "countdown"/); assert.doesNotMatch(p.changeSummary, /because/);
  assert.equal(p.weights.hookType!.countdown, 1); assert.match(p.rules, /guardrails always win/);
  assert.equal(s.list("proposals").length, 0, "too early for a format proposal");
  assert.equal(seen.ideasTheOwnerRejected[0].feedback, "too gory");
  assert.ok(s.list("events").some((e) => /Playbook v2/.test(e.message)));
  await assert.rejects(async () => { ordinary(s, 5, 1000, { from: 9, version: 2 }); await learn(s, c, { now: now(30), ask: fakeAsk(() => ({ changes: Array(3).fill({ action: "remove", ruleId: 1, text: null, evidence: ["V1"], why: "x" }), newOption: null, proposal: null })) }); });
  assert.equal(s.latestPlaybook("ch")!.version, 2, "a failed answer changes nothing");
});

test("a consistently better option becomes supported and is used more; a step is limited", async () => {
  const s = setup();
  for (let i = 0; i < 40; i++) {
    const at = START + i * DAY, good = i % 2 === 0, v = addVideo(s, { at, traits: traits({ hookType: good ? "confession" : "in-the-middle", pacing: (["slow", "medium", "fast"] as const)[i % 3] }) });
    addMetrics(s, addPost(s, v, "youtube", at).id, at + 2 * DAY, { views: good ? 4000 : 900 });
  }
  const p = (await learn(s, c, { ask: noLesson, now: now(50) }))!;
  assert.match(p.evidence, /Supported:.*hookType=confession/); assert.equal(p.weights.hookType!.confession, 2);
});

test("a clearly worse version is rolled back once and logged; ordinary noise is not", async () => {
  for (const [views, expected] of [[150, true], [1000, false]] as const) {
    const s = setup(); ordinary(s, 10);
    const v2 = (await learn(s, c, { now: now(18), ask: fakeAsk(() => ({ changes: [{ action: "add", ruleId: null, text: "A rule that turns out badly.", evidence: ["V1"], why: "A guess." }], newOption: null, proposal: null })) }))!;
    ordinary(s, 6, views, { from: 10, version: v2.version });
    const v3 = (await learn(s, c, { now: now(30), ask: noLesson }))!;
    assert.equal(/Rolled back to v1 from v2/.test(v3.changeSummary), expected);
    if (!expected) continue;
    assert.equal(v3.rules, s.get("playbooks", { channelId: "ch", version: 1 })!.rules);
    assert.ok(s.list("events").some((e) => e.level === "warn" && /Rolled back/.test(e.message)));
    ordinary(s, 6, 20, { from: 16, version: 3 });
    assert.doesNotMatch((await learn(s, c, { now: now(40), ask: noLesson }))!.changeSummary, /Rolled back/, "a restored version does not bounce");
  }
});

test("a version that looks worse but might be unlucky gets more videos before anything is built on it", async () => {
  const s = setup(); ordinary(s, 10); await learn(s, c, { now: now(18), ask: noLesson });
  s.update("playbooks", { channelId: "ch", version: 2 }, { rules: "changed" });
  ordinary(s, 6, 850, { from: 10, version: 2 });
  assert.equal(await learn(s, c, { now: now(30), ask: never }), null);
});

test("learning cannot bring back unresolved endings, as an option or as a rule", async () => {
  const s = setup(); ordinary(s, 9);
  const lesson = (text: string, newOption: unknown = null) => fakeAsk(() => ({ changes: [{ action: "add", ruleId: null, text, evidence: ["V1"], why: "A guess." }], newOption, proposal: null }));
  await assert.rejects(learn(s, c, { now: now(20), ask: lesson("Name the place in the first line.", { trait: "endingType", value: "open-question", why: "x" }) }));
  let version = 1;
  for (const [text, kept] of [
    ["Leave the ending open so viewers argue about it.", false], ["End on a quiet image of the empty ferry.", false], ["The last line should hint at what the creature did.", false],
    ["Finish with a question the viewer has to answer.", false], ["Use an ambiguous final beat and ending.", false], ["Close every story on a cliffhanger.", false],
    ["End on the creature acting, and name what it took.", true], ["Open on one ordinary object that is slightly wrong.", true],
  ] as const) {
    const before = parseRules(s.latestPlaybook("ch")!.rules).length;
    const p = (await learn(s, c, { now: now(20), ask: lesson(text) }))!;
    assert.equal(parseRules(p.rules).length, before + Number(kept), text);
    version = p.version; ordinary(s, 5, 1000, { from: 9 + version * 5, version });
  }
});

test("old playbooks and videos with removed endings still load, score and teach, but are not chosen again", async () => {
  const s = setup(), one = s.latestPlaybook("ch")!;
  s.update("playbooks", { channelId: "ch", version: 1 }, {
    weights: { ...one.weights, endingType: { twist: 0.5, "quiet-image": 2, "open-question": 1.5, "loop-back": 0.8, "learned-vague-one": 1 } },
    rules: one.rules + "\n- [R4] (supported) Hold the final picture for a moment. — evidence: endingType=quiet-image (9 videos, average +0.60, effect +0.40)",
  });
  ordinary(s, 12, 1000, { traits: (i) => traits({ endingType: ["quiet-image", "open-question", "twist"][i % 3] }) });
  const scores = scoreVideos(s, "ch");
  assert.ok(scores.every((x) => x.score !== null)); assert.equal(scores[0]!.traits.endingType, "quiet-image");
  const allowed = ["twist", "creature-wins", "narrow-escape", "role-swap", "loop-back"];
  for (const t of chooseTraits(s, c, 60)) assert.ok(allowed.includes(t.endingType), t.endingType);
  const p = (await learn(s, c, { now: now(25), ask: noLesson }))!;
  assert.deepEqual(Object.keys(p.weights.endingType!), allowed);
  assert.equal(parseRules(p.rules).find((r) => r.id === 4)!.status, "tentative", "its evidence can no longer be confirmed");
  const back = rollbackPlaybook(s, "ch", 1); assert.ok("quiet-image" in back.weights.endingType!);
  for (const t of chooseTraits(s, c, 60)) assert.ok(allowed.includes(t.endingType), "also after restoring an old version");
});

test("manual rollback appends a copy", () => {
  const s = setup(), one = s.latestPlaybook("ch")!;
  s.insert("playbooks", { ...one, version: 2, rules: "other" });
  assert.deepEqual([rollbackPlaybook(s, "ch", 1).version, s.latestPlaybook("ch")!.rules, s.list("playbooks").length], [3, one.rules, 3]);
  assert.throws(() => rollbackPlaybook(s, "ch", 99));
});

test("closing is only proposed, after a fair trial, and only once", async () => {
  const s = setup(); ordinary(s, 39, 60);
  await learn(s, c, { ask: noLesson, now: now(70) });
  assert.equal(s.list("proposals").length, 0);
  ordinary(s, 10, 60, { from: 39 });
  await learn(s, c, { ask: noLesson, now: now(70) }); await learn(s, c, { ask: noLesson, now: now(71) });
  const ps = s.list("proposals"); assert.equal(ps.length, 1);
  assert.equal(ps[0]!.kind, "close_channel"); assert.match(ps[0]!.rationale, /49 measured videos over 70 days.*median of 60 views/);
  s.update("proposals", { id: ps[0]!.id }, { status: "rejected", decidedAt: iso(START + 71 * DAY) });
  await learn(s, c, { ask: noLesson, now: now(80) }); assert.equal(s.list("proposals").length, 1, "a refusal is respected");
  const healthy = setup(); ordinary(healthy, 49, 5000); await learn(healthy, c, { ask: noLesson, now: now(70) });
  assert.equal(healthy.list("proposals").length, 0);
});

test("a format suggestion is filed as a proposal with numbers", async () => {
  const s = setup(); ordinary(s, 22);
  const ask = fakeAsk(() => ({ changes: [], newOption: null, proposal: { kind: "new_format", title: "Try a two-part format", rationale: "Viewers finish the longer ones." } }));
  await learn(s, c, { ask, now: now(40) });
  const p = s.list("proposals")[0]!; assert.equal(p.kind, "new_format"); assert.match(p.rationale, /22 videos measured/);
});
