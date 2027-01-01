import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DELIVERIES } from "@pan/core";
import { listVoices, measureLoudness, narrate, run, toSpeech, voiceProblem } from "../src/index.ts";

const say = (s: string) => toSpeech(s).map((w) => w.say).join(" ");
const cases: [string, string][] = [
  ["In 1847, he paid $5 million.", "In eighteen forty-seven, he paid five million dollars."],
  ["It cost £3.50, or 1,234 geese", "It cost three pounds and fifty pence, or one thousand two hundred and thirty-four geese"],
  ["a² + b² = c²", "ay squared plus B squared equals C squared"],
  ["n(n+1)/2", "N times N plus one, over two"],
  ["Is √2 ≈ 1.414?", "Is the square root of two is approximately one point four one four?"],
  ["5 - 3 = 2, he said - twice", "five minus three equals two, he said — twice"],
  ["Henry VIII and World War II.", "Henry the eighth and World War two."],
  ["Dr. No. 7 met St. Paul at 3:05 p.m.", "doctor number seven met saint Paul at three oh five P M."],
  ["the 1840s, the 22nd, 50% and 1/2", "the eighteen forties, the twenty-second, fifty percent and one half"],
  ["In 1905 and 2005 and 1000", "In nineteen oh five and two thousand and five and one thousand"],
  ["5km at 30°C in 1914–1918", "five kilometres at thirty degrees Celsius in nineteen fourteen to nineteen eighteen"],
  ["He is 5'4\" tall", "He is five foot four tall"],
];
test("written words are said properly", () => { for (const [a, b] of cases) assert.equal(say(a).replace(/”/g, ""), b); });
test("captions keep every written word, in order", () => {
  for (const [a] of [...cases, ["— Wait — 🎲 “what?” … yes."]] as [string][]) assert.equal(toSpeech(a).map((w) => w.text).join(" "), a);
  assert.deepEqual(toSpeech("Hola 5", "es").map((w) => w.say), ["Hola", "5"]);
});
test("voices used by channels exist", () => { const ids = listVoices().map((v) => v.id); for (const v of ["am_michael", "bm_george", "af_heart"]) assert.ok(ids.includes(v)); });
test("a stuck program is stopped", async () => {
  await assert.rejects(run(process.execPath, ["-e", "setInterval(()=>{},1e3)"], { timeoutMs: 300, name: "Stuck" }), /Stuck took longer than/);
  await assert.rejects(run("no-such-program-x", [], { timeoutMs: 300, name: "X" }), /could not start/);
});
test("real narration: one wav, exact order, holds respected", { skip: voiceProblem() ?? false }, async () => {
  const outDir = mkdtempSync(join(tmpdir(), "pan-voice-"));
  const beat = (id: string, narration: string, holdSeconds = 0) => ({ id, narration, holdSeconds, scene: { template: "x", params: {} } });
  const n = await narrate({ beats: [beat("a", "The bell rang at 3:07.", 1.5), beat("b", "Out of the dark, x² of them came.")], voice: { id: "am_michael", speed: 1 }, language: "en-us", outDir });
  assert.deepEqual(n.beats.map((b) => b.words.map((w) => w.text).join(" ")), ["The bell rang at 3:07.", "Out of the dark, x² of them came."]);
  const all = n.beats.flatMap((b) => b.words);
  all.forEach((w, i) => { assert.ok(w.end > w.start, w.text); if (i) assert.ok(w.start >= all[i - 1]!.end - 1e-6, w.text); });
  assert.equal(n.beats[0]!.start, 0); assert.equal(n.beats[0]!.end, n.beats[1]!.start); assert.ok(Math.abs(n.beats[1]!.end - n.durationSec) < 1e-6);
  assert.ok(n.beats[0]!.end - n.beats[0]!.words.at(-1)!.end > 1.5);
  const { lufs, peakDb } = await measureLoudness(n.wavPath);
  assert.ok(Math.abs(lufs + 14) < 1 && peakDb < -0.5, `${lufs} ${peakDb}`);
});
const python = process.env.PAN_PYTHON ?? join(import.meta.dirname, "../../../.venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
test("tones: every contract delivery exists, borrows the melody only, and keeps the pitch curve sane", { skip: voiceProblem() ?? false }, async () => {
  const code = `
import json, sys
sys.path.insert(0, sys.argv[1])
import numpy as np
from delivery import BORROW, DELIVERIES, finish, level_of, reshape_pitch, setting, style_of
v = {k: np.random.default_rng(i).normal(size=(510, 1, 256)).astype("f4") for i, k in enumerate(["bm_george", "bm_lewis", "af_nicole"])}
a, b = v["bm_george"].reshape(-1, 256), style_of(v, "bm_george", "ominous")
f = np.array([0, 90, 120, 180, 0, 120, 120.])
up = f + reshape_pitch(f, 120, 240, 1, 0, None); wide = f + reshape_pitch(f, 120, 120, 1.5, 0, None); lift = f + reshape_pitch(f, 120, 120, 1, 12, (5, 7))
t = np.sin(np.arange(24000) / 20).astype("f4") * 0.1
print(json.dumps({"names": list(DELIVERIES), "sound": bool((a[:, :128] == b[:, :128]).all()), "manner": bool((a[:, 128:] != b[:, 128:]).any()),
  "plain": bool((style_of(v, "bm_george", "neutral") == a).all()), "up": up.tolist(), "wide": wide.tolist(), "lift": lift.tolist(), "len": len(finish(t, setting("hushed"), 0.1)), "db": 20 * float(np.log10(level_of(finish(t, setting("hushed"), 0.1)) / 0.1)),
  "sound_share": max([w for fam in BORROW.values() for l in fam.values() for n, w in l if n[0] == "+"])}))`;
  const r = JSON.parse((await run(python, ["-c", code, join(import.meta.dirname, "../src")], { timeoutMs: 30_000, name: "Tones" })).stdout);
  assert.deepEqual([...r.names].sort(), [...DELIVERIES].sort());
  assert.ok(r.sound && r.manner && r.plain && r.sound_share <= 0.3);
  assert.deepEqual(r.up, [0, 180, 240, 360, 0, 240, 240]); // unvoiced stays unvoiced
  assert.ok(r.wide[1] < 90 && r.wide[3] > 180 && r.wide[0] === 0); assert.ok(Math.abs(r.lift[6] - 240) < 1);
  assert.equal(r.len, 24000); assert.ok(Math.abs(r.db + 4) < 0.1);
});
test("real narration in several tones keeps exact, ordered word times and really differs", { skip: voiceProblem() ?? false }, async () => {
  const beat = (id: string, narration: string, delivery: (typeof DELIVERIES)[number]) => ({ id, narration, holdSeconds: 0, delivery, scene: { template: "x", params: {} } });
  const text = "Nobody walks past the office after nine.";
  const n = await narrate({ beats: [beat("a", text, "ominous"), beat("b", text, "urgent")], voice: { id: "am_michael", speed: 1.1 }, language: "en-us", outDir: mkdtempSync(join(tmpdir(), "pan-voice-")) });
  const all = n.beats.flatMap((b) => b.words); assert.equal(all.length, 14);
  all.forEach((w, i) => { assert.ok(w.end > w.start, w.text); if (i) assert.ok(w.start >= all[i - 1]!.end - 1e-6, w.text); });
  const spoken = n.beats.map((b) => b.words.at(-1)!.end - b.words[0]!.start); assert.ok(spoken[0]! > spoken[1]! * 1.15, spoken.join());
});
