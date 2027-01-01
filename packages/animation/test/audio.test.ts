import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { INSTRUMENTS, loadBank } from "../src/audio/bank.ts";
import { lufs, SR, type Buf } from "../src/audio/dsp.ts";
import { mixSound, planSound, type Stems } from "../src/audio/mix.ts";
import { perform } from "../src/audio/score.ts";
import { arrange, makeSfx, SFX } from "../src/audio/sfx.ts";
import { footfalls } from "../src/engine/acting.ts";
import { buildShots } from "../src/engine/frames.ts";
import { solve } from "../src/engine/rig.ts";
import { STYLES } from "../src/styles/index.ts";
import { DEMOS } from "./demos.ts";
import { fakeNarration } from "./fixture.ts";

const dir = mkdtempSync(join(tmpdir(), "pan-audio-")), demos = DEMOS as Record<string, any>, sets = new Map<string, { st: any; script: any; nar: any; shots: any; stems: Stems }>();
const level = (x: Buf, a: number, b: number) => { let s = 0, n = 0; for (let i = Math.max(0, Math.round(a * SR)); i < Math.min(x.length, b * SR); i++) { s += x[i]! ** 2; n++; } return 10 * Math.log10(s / Math.max(1, n) + 1e-12); };
before(async () => { await loadBank(); for (const st of STYLES) { const script = demos[st.id], nar = fakeNarration(script, join(dir, st.id)), shots = buildShots(st, script, nar, "a"); sets.set(st.id, { st, script, nar, shots, stems: await mixSound(st, script, shots, nar, 7) }); } });
after(() => rmSync(dir, { recursive: true, force: true }));

test("the recordings are small, and carry their licence", () => {
  const at = new URL("../assets/sounds/", import.meta.url), bytes = readdirSync(at).reduce((s, f) => s + statSync(new URL(f, at)).size, 0);
  assert.ok(bytes < 15e6, `${bytes} bytes`); assert.match(readFileSync(new URL("LICENSE", at), "utf8"), /CC0 1\.0 Universal/); assert.ok(INSTRUMENTS.length > 40);
});
test("every sound plays, starts at once, and varies", () => {
  const late = ["riser", "swell", "gust", "breath", "whoosh", "zip", "vanish", "thunder", "growl", "crowd", "whisper", "scrape"];
  for (const id of SFX) { const x = makeSfx(id, 5), y = makeSfx(id, 91, { n: 3 }); let peak = 0; for (const v of x) { assert.ok(Number.isFinite(v), id); peak = Math.max(peak, Math.abs(v)); } assert.ok(peak > 0.1 && peak <= 1, id); if (!late.includes(id)) assert.ok(x.findIndex((v) => Math.abs(v) > peak * 0.1) < SR * 0.034, `${id} starts late`); assert.ok(x.length !== y.length || x.some((v, i) => Math.abs(v - y[i]!) > 0.01), `${id} is always the same`); }
});
test("sounds sit on the picture, and repeats do not rattle", () => {
  const spam = arrange([...Array.from({ length: 30 }, (_, i) => ({ at: 1 + i * 0.05, id: "pop" })), { at: 4, id: "riser" }, { at: 5.2, id: "sting" }, { at: 5.2, id: "boom" }, { at: 5.21, id: "thud" }, { at: 5.22, id: "pencil" }]);
  const pops = spam.filter((c) => c.id === "pop"); assert.ok(pops.length <= 9, `${pops.length} pops`); pops.slice(1).forEach((c, i) => { assert.ok(c.at - pops[i]!.at > 0.1); assert.ok(c.gain < 1); });
  assert.ok(Math.abs(spam.find((c) => c.id === "riser")!.len! - 1.2) < 0.01, "a riser ends at the hit it leads to"); assert.ok(!spam.some((c) => c.id === "pencil"));
  const wh = arrange([{ at: 2, id: "whoosh" }])[0]!, x = makeSfx("whoosh", 3); let top = 0, where = 0; for (let i = 0; i < x.length; i += 240) { const l = level(x, i / SR, i / SR + 0.03) + 200; if (l > top) { top = l; where = i / SR + 0.015; } } assert.ok(Math.abs(wh.start + where - 2) < 0.09, "a whoosh is loudest at the cut");
});
test("steps are heard when feet land", () => {
  const it: any = { x: 10, y: 62, scale: 1, rotate: 0, facing: "right", layer: "mid", kind: "person", actions: [{ do: "move", at: "@0.3", x: 60, dur: 3, gait: "walk", ease: "smooth" }] }, cue = (a: any) => Number(String(a).slice(1)), phase = 4.3, falls = footfalls(it, cue, 5, phase, 240);
  assert.ok(falls.length >= 5 && falls.length <= 7, `${falls.length} steps`);
  for (const f of falls) { const gap = (t: number) => { const k = solve("walk", "walk", 1, t + phase); return Math.abs(k.footF[0] - k.footB[0]); }; assert.ok(gap(f.t) >= Math.max(gap(f.t - 0.15), gap(f.t + 0.15)), "feet are furthest apart"); }
});
test("the music turns where the script does, holds its breath before the climax, and ends", () => {
  for (const [id, { shots, nar, script, st, stems }] of sets) {
    const { plan } = stems, on = (t: number) => Math.min(...plan.beats.map((b) => Math.abs(b.t - t)));
    for (const s of plan.sections.slice(1)) assert.ok(on(s.start) < 1 / 30, `${id}: section at ${s.start}`); assert.ok(on(plan.climax) < 1 / 30 || plan.climax >= plan.finish, `${id}: climax`);
    const [L] = perform(plan, st.score.palette); assert.ok(level(L, plan.climax - 0.3, plan.climax - 0.02) < level(L, plan.climax, plan.climax + 0.4) - 9, `${id}: no breath before the climax`);
    assert.ok(Math.max(level(stems.mix[0], 0, 0.25), level(stems.mix[0], 0.25, 0.5)) > -32, `${id}: nothing in the first half second`);
    const asked = { beats: script.beats.map((b: any, i: number) => ({ ...b, music: i === 1 ? { mood: "chase", energy: 0.9 } : undefined })) }, q = planSound(st, asked, shots, nar.durationSec, 7).plan; assert.ok(q.sections.some((s) => s.mood === "chase" && Math.abs(s.start - shots.find((x: any) => x.beat === 1).start) < 0.01), `${id}: beat.music is followed`); assert.equal(q.sections[q.sections.length - 1]!.mood, "chase", "and carries on");
  }
});
test("no two episodes share a track", () => {
  for (const [id, { st, script, shots, nar, stems }] of sets) { const print = (p: any) => [p.root, p.tempo.toFixed(1), p.meter, p.beats.map((b: any) => b.chord.name).join()].join("|"), seen = new Set<string>(); for (let s = 0; s < 40; s++) seen.add(print(planSound(st, script, shots, nar.durationSec, s * 7919 + 1).plan)); assert.ok(seen.size >= 37, `${id}: ${seen.size} of 40 differ`);
    const same = perform(stems.plan, st.score.palette)[0], again = perform(planSound(st, script, shots, nar.durationSec, 7).plan, st.score.palette)[0]; assert.ok(same.every((v, i) => v === again[i]), `${id}: one seed is one track`); }
});
test("words stay clear of the music, at the right loudness and without clipping", () => {
  for (const [id, { nar, stems }] of sets) {
    const over = nar.beats.flatMap((b: any) => b.words).map((w: any) => level(stems.voice, w.start, w.end) - Math.max(level(stems.music[0], w.start, w.end), level(stems.music[1], w.start, w.end))).sort((a: number, b: number) => a - b);
    assert.ok(over[over.length >> 1] > 8, `${id}: median ${over[over.length >> 1]}`); assert.ok(Math.abs(lufs(...stems.mix) + 14) < 0.7, `${id}: ${lufs(...stems.mix)} LUFS`); for (const x of stems.mix) for (const v of x) assert.ok(Math.abs(v) < 0.9);
  }
});
