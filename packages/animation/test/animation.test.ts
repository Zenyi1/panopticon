import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, openSync, readSync, closeSync, rmSync, statSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { describeStyle, listStyles, measureActivity, renderStill, renderVideo, validateScript } from "../src/index.ts";
import { parseExpr } from "../src/engine/expr.ts";
import { parseTex } from "../src/engine/tex.ts";
import { walkCues, parseCue } from "../src/engine/cues.ts";
import { STYLES } from "../src/styles/index.ts";
import { canvas, loadFonts } from "../src/engine/canvas.ts";
import { buildShots, Painter, themeFor } from "../src/engine/frames.ts";
import { estimateNarration } from "../src/engine/layout.ts";
import { audit } from "./audit.ts";
import { DEMOS } from "./demos.ts";
import { actAt, ActionSchema } from "../src/engine/acting.ts";
import { dressing } from "../src/styles/ink-noir/foreground.ts";
import { blocking as inkAt } from "../src/styles/ink-noir/stage.ts";
import { blocking as stickAt } from "../src/styles/stick-deadpan/stage.ts";
import { flashesPerSecond } from "./flashes.ts";
import { fakeNarration, script } from "./fixture.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "pan-anim-"));
/** A narration that speaks every phrase the params quote. */
const speaking = (params: unknown) => { const s: string[] = ["Listen."]; walkCues(params, (c) => { if (typeof c === "string") s.push(`${parseCue(c).phrase}.`); }); return s.join(" "); };

test("the three channel styles exist", () => assert.deepEqual(listStyles().map((s) => s.id).sort(), ["chalk-vector", "ink-noir", "stick-deadpan"]));

for (const st of STYLES) {
  test(`${st.id}: every example in the guide validates and draws`, async () => {
    const guide = describeStyle(st.id), dir = tmp();
    try {
      assert.ok(guide.length < 40_000, `guide is ${guide.length} characters`);
      for (const s of st.scenes) {
        assert.ok(s.examples.length > 0 && guide.includes(`### ${s.id}\n`), s.id);
        for (const params of s.examples) {
          assert.ok(guide.includes(JSON.stringify({ template: s.id, params })), `${s.id} example is printed`);
          assert.deepEqual(validateScript(st.id, script([[speaking(params), s.id, params]])), [], s.id);
        }
        await renderStill({ scene: { template: s.id, params: s.examples[0]! }, styleId: st.id, theme: {}, seed: 7, t: 0.8, outPath: join(dir, `${s.id}.jpg`) });
        assert.ok(statSync(join(dir, `${s.id}.jpg`)).size > 20_000, `${s.id} drew something`);
      }
      assert.ok(st.scenes.some((s) => s.id === "stage"));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test(`${st.id}: the same input gives the same picture`, async () => {
    const dir = tmp(), sum = (f: string) => createHash("sha1").update(readFileSync(f)).digest("hex");
    try {
      const scene = { template: "stage", params: st.scenes[0]!.examples[0]! }, draw = (seed: number, f: string) => renderStill({ scene, styleId: st.id, theme: {}, seed, t: 0.6, outPath: join(dir, f) });
      await draw(1, "a.png"); await draw(1, "b.png"); await draw(2, "c.png");
      assert.equal(sum(join(dir, "a.png")), sum(join(dir, "b.png"))); assert.notEqual(sum(join(dir, "a.png")), sum(join(dir, "c.png")));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

test("mistakes are explained in words the writer can act on", () => {
  const bad = (style: string, template: string, params: Record<string, unknown>, words = "The door opened slowly.") => validateScript(style, script([[words, template, params]])).join("\n");
  assert.match(bad("ink-noir", "rouletto", {}), /not a scene.*roulette/s);
  assert.match(bad("ink-noir", "stage", { plaice: "forest" }), /plaice/);
  assert.match(bad("ink-noir", "stage", { place: "forrest" }), /forest/);
  assert.match(bad("ink-noir", "stage", { lightning: ["the window broke"] }), /not spoken/);
  assert.equal(bad("ink-noir", "stage", { lightning: ["door opened +0.4"] }), "");
  assert.match(bad("chalk-vector", "stage", { objects: [{ type: "dot", at: [0, 0] }], steps: [{ at: 0, do: "fade", target: "ghost" }] }), /ghost/);
  assert.match(bad("chalk-vector", "equation", { lines: [{ tex: "\\frac{1}{" }] }), /not usable maths/);
  assert.match(bad("nope", "stage", {}), /unknown style/);
  assert.match(validateScript("chalk-vector", script([1, 2, 3].map((i) => [`Say ${i}`, "title", { text: "x" }]))).join(), /vary the staging/);
});
test("params cannot run code or reach files, and cannot be huge", () => {
  for (const s of ["process.exit(1)", "constructor(1)", "x;x", "require('fs')", "__proto__", "toString(1)", "(".repeat(200)]) assert.throws(() => parseExpr(s), s);
  assert.throws(() => parseTex("\\input{/etc/passwd}")); assert.ok(Math.abs(parseExpr("2x^2 - sin(pi/2)")(3) - 17) < 1e-9); assert.equal(parseExpr("-x^2")(3), -9);
  const go = (p: Record<string, unknown>) => validateScript("stick-deadpan", script([["Hi", "stage", p]])).length;
  assert.ok(go({ sketches: [{ strokes: [{ d: "M0 0 " + "L1 1 ".repeat(5000) }] }] })); assert.ok(go({ labels: Array(500).fill({ text: "a" }) })); assert.ok(go({ setting: "../../etc" }));
  assert.equal(go({ actors: [{ kind: "figure", y: 60, scale: -5 }], drift: "none", labels: [{ text: "a", x: 1e9 }] }), 0, "numbers out of range are clamped");
});

const boxes = (file: string) => { const fd = openSync(file, "r"), out: string[] = [], size = statSync(file).size, h = Buffer.alloc(16); for (let p = 0; p < size;) { readSync(fd, h, 0, 16, p); let n = h.readUInt32BE(0); if (n === 1) n = Number(h.readBigUInt64BE(8)); out.push(h.toString("latin1", 4, 8)); if (n < 8) break; p += n; } closeSync(fd); return out; };
test("a rendered video meets the publishing limits", { timeout: 240_000 }, async () => {
  const dir = tmp();
  try {
    const s = DEMOS["ink-noir"]; assert.deepEqual(validateScript("ink-noir", s), []); // the grainiest style is the largest file
    const narration = fakeNarration(s, dir), seen: number[] = [], out = await renderVideo({ script: s, narration, styleId: "ink-noir", theme: {}, seed: "t", outDir: join(dir, "out"), onProgress: (f) => seen.push(f) });
    const order = boxes(out.filePath); assert.ok(order.indexOf("moov") >= 0 && order.indexOf("moov") < order.indexOf("mdat"), `faststart: ${order.join(" ")}`);
    const mb = statSync(out.filePath).size / 1e6; assert.ok((mb / out.durationSec) * 100 <= 60, `a 100 s video would be ${((mb / out.durationSec) * 100).toFixed(0)} MB`);
    const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-show_streams", "-of", "json", out.filePath]).toString()).streams, v = info.find((x: any) => x.codec_type === "video"), a = info.find((x: any) => x.codec_type === "audio");
    assert.deepEqual([v.codec_name, v.width, v.height, v.pix_fmt, v.r_frame_rate, a.codec_name, a.sample_rate], ["h264", 1080, 1920, "yuv420p", "30/1", "aac", "48000"]);
    assert.equal(Number(v.nb_read_packets), Math.round(narration.durationSec * 30)); assert.ok(Math.abs(out.durationSec - narration.durationSec) < 0.05); assert.ok(existsSync(out.thumbnailPath));
    const loud = execFileSync("sh", ["-c", 'ffmpeg -hide_banner -nostats -i "$1" -af ebur128=peak=true -f null - 2>&1', "sh", out.filePath]).toString(), last = (r: RegExp) => Number([...loud.matchAll(r)].pop()![1]);
    assert.ok(Math.abs(last(/I:\s+(-?[\d.]+) LUFS/g) + 14) < 1, "loudness"); assert.ok(last(/Peak:\s+(-?[\d.]+) dBFS/g) < -0.9, "no clipping");
    assert.equal(seen.at(-1), 1); assert.ok(seen.every((x, i) => !i || x >= seen[i - 1]!));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
for (const id of ["chalk-vector", "stick-deadpan"] as const) test(`${id}: demo script validates`, () => assert.deepEqual(validateScript(id, DEMOS[id]), []));
test("leaving an optional value out leaves it out", () => {
  const parse = (style: string, id: string, p: unknown) => STYLES.find((s) => s.id === style)!.scenes.find((s) => s.id === id)!.schema.parse(p) as any;
  assert.equal(parse("chalk-vector", "question", { question: "Why?", options: ["1", "2"] }).answer, undefined);
  assert.equal(parse("stick-deadpan", "stage", { labels: [{ text: "a" }] }).labels[0].toX, undefined);
});

test("things the viewer could not see or read are reported with a way out", () => {
  const say = "The door opened slowly and somebody walked in.", look = (style: string, params: Record<string, unknown>) => validateScript(style, script([[say, "stage", params]])).join("\n");
  const plank = { type: "rect", center: [0, 0], w: 6, h: 6 };
  assert.equal(look("chalk-vector", { fit: "none", objects: [plank, { type: "text", at: [0, -7], text: "too low" }] }), "", "the board is framed whatever its units are");
  assert.match(look("chalk-vector", { objects: [plank, { type: "text", id: "a", at: [0, 0], text: "one thing" }, { type: "text", at: [0, 0.1], text: "another" }], steps: [{ at: 0, do: "move", target: "a", by: [0, 0.1] }] }), /on top of each other.*units/s);
  assert.match(look("chalk-vector", { objects: [plank, { type: "text", at: [-2, 2.6], text: "far corner" }], steps: [{ at: 0.05, do: "camera", x: 2, y: -2, zoom: 4, dur: 0.3 }] }), /far corner.*zoom/s);
  assert.equal(look("chalk-vector", { objects: [plank, { type: "text", at: [0, 0], text: "on a plank" }] }), "", "writing on a shape is fine");
  for (const style of ["ink-noir", "stick-deadpan"]) {
    const who = style === "ink-noir" ? "person" : "figure";
    assert.match(look(style, { actors: [{ kind: who, id: "ann", x: 135 }] }), /ann.*never in the picture.*x/s);
    assert.match(look(style, { props: [{ prop: "sign", x: 50, label: "KEEP OUT" }], actors: [{ kind: who, id: "ann", x: 50, scale: 1.3 }] }), /KEEP OUT.*hidden behind.*ann/s);
    assert.equal(look(style, { props: [{ prop: "house", x: 66, scale: 1.4, label: "FREIGHT" }], camera: [{ at: 0, x: 56, y: 40, zoom: 1.3 }] }), "", "the camera makes room for a sign");
  }
});
test("no style flashes more than three times a second, however it is asked", { timeout: 240_000 }, async () => {
  loadFonts();
  const strobe = async (hz: number) => { const c = canvas(1080, 1920); return (await flashesPerSecond({ frame: (t: number) => { c.g.fillStyle = Math.floor(t * hz * 2 + 1e-6) % 2 ? "#fff" : "#000"; c.g.fillRect(0, 0, 1080, 1920); return c.c; } }, 0, 2)).worst; };
  assert.ok(await strobe(5) > 3 && await strobe(2) <= 3, "the meter works");
  const quick = "It struck now.", storm = [0.1, 0.2, 0.3, 0.45, 0.6], tare = { name: "The Tare" };
  const worst: Record<string, [string, string, Record<string, unknown>][]> = {
    "ink-noir": [[quick, "stage", { place: "shore", lightning: storm }], [quick, "stat-change", { creature: tare, bars: [{ label: "Patience", from: 95, to: 0, at: 0.5 }], reaction: "lights-out", transition: "smash" }], [quick, "stage", { place: "snowfield", lightning: storm, transition: "smash" }], [quick, "title", { text: "No", transition: "smash" }], [quick, "stage", { place: "shore", lightning: storm, transition: "blackout" }]],
    "chalk-vector": ["wipe", "whip", "push", "wipe", "whip"].map((transition, i) => [quick, i % 2 ? "title" : "stage", { ...(i % 2 ? { text: "No" } : { objects: [{ type: "rect", center: [0, 0], w: 6, h: 6, fill: "yellow" }] }), transition }]),
    "stick-deadpan": ["page", "whip", "iris", "push", "whip"].map((transition, i) => [quick, "stage", { setting: i % 2 ? "sea" : "blank", transition }]),
  };
  for (const st of STYLES) { const s = script(worst[st.id]!), n = estimateNarration(s), f = await flashesPerSecond(new Painter(st, buildShots(st, s, n, "x"), themeFor(st, {}), 1), 0, n.durationSec); assert.ok(f.worst <= 3, `${st.id}: ${f.worst} flashes in a second`); }
});

const shotsOf = (style: string, s: ReturnType<typeof script>, seed = "x") => buildShots(STYLES.find((q) => q.id === style)!, s, estimateNarration(s), seed);
const BAKER = { kind: "person", id: "ann", x: 34, outfit: "coat" }, BEAST = { name: "The Tare" };
test("a beat can hold several pictures, cut on its words, and the captions run on", () => {
  const line = "She counted six beds in the ward and then she saw the seventh bed.", s = script([[line, "stage", { still: true, place: "ward", actors: [{ ...BAKER, actions: [{ at: "counted", do: "pose", pose: "point" }] }], shots: [{ at: "the ward", frame: "close", on: "ann" }, { at: "the seventh", transition: "smash", place: "cellar" }] }]]);
  assert.deepEqual(validateScript("ink-noir", s), []); const all = shotsOf("ink-noir", s), words = estimateNarration(s).beats[0]!.words;
  assert.equal(all.length, 3); assert.deepEqual(all.map((q) => q.transition).slice(1), ["cut", "smash"]); assert.ok(Math.abs(all[1]!.start - words.find((w) => w.text === "the")!.start) < 0.1); assert.equal(all[2]!.params.place, "cellar"); assert.equal(all[1]!.params.place, "ward");
  assert.ok(all.every((q) => q.captions.length)); assert.equal(all[0]!.end, all[1]!.start);
  assert.match(validateScript("ink-noir", script([[line, "stage", { shots: [{ at: "the eighth" }] }]])).join(), /not spoken/);
  assert.match(validateScript("ink-noir", script([[line, "stage", { shots: [{ at: "the ward", scene: { template: "closeupp" } }] }]])).join(), /closeup/);
  assert.match(validateScript("chalk-vector", script([[line, "stage", { objects: [{ type: "dot", id: "a", at: [0, 0] }], shots: [{ at: "the ward", steps: [{ at: 0, do: "fade", target: "ghost" }] }] }]])).join(), /ghost/);
});
test("quiet scripts are made lively, unless they ask for stillness", { timeout: 120_000 }, async () => {
  const long = "Nobody in the village would say who had built the house or why the windows faced the wall.", plain: Record<string, Record<string, unknown>> = { "ink-noir": { place: "parlour", actors: [BAKER] }, "stick-deadpan": { setting: "office", actors: [{ kind: "figure", id: "ann", x: 34 }] }, "chalk-vector": { objects: [{ type: "circle", center: [0, 1], r: 2.5, fill: "blue" }, { type: "text", text: "a house", at: [0, 4.4] }] } };
  for (const [style, params] of Object.entries(plain)) {
    const s = script([[long, "stage", params]]), n = estimateNarration(s), a = await measureActivity(style, s, n); assert.ok(a.longestStaticSec <= 2.6, `${style} is static for ${a.longestStaticSec} s`); assert.ok(a.changesPerMinute > 20, `${style}: ${a.changesPerMinute}`);
    assert.equal(shotsOf(style, script([[long, "stage", { ...params, still: true }]])).length, 1);
  }
  for (const id of Object.keys(DEMOS) as (keyof typeof DEMOS)[]) { const a = await measureActivity(id, DEMOS[id], estimateNarration(DEMOS[id])); assert.ok(a.longestStaticSec <= 2, `${id} demo: ${a.longestStaticSec}`); }
});
test("a horror episode ends on its creature even when the script forgot to", () => {
  const s = script([["It was out there.", "stage", { place: "field", actors: [{ kind: "creature", creature: BEAST, x: 70 }] }], ["And she was alone in the quiet house, or so she thought.", "stage", { place: "parlour", actors: [BAKER] }]]), last = shotsOf("ink-noir", s).at(-1)!;
  assert.equal(last.beat, 1); assert.match(JSON.stringify(last.params), /The Tare/);
});
test("lettering makes room for other lettering, and it is reported when there is none", () => {
  const say = "The door opened slowly and somebody walked in.", look = (style: string, params: Record<string, unknown>) => validateScript(style, script([[say, "stage", params]])).join("\n");
  assert.equal(look("ink-noir", { words: [{ text: "Nobody came", y: 16 }, { text: "Nobody left", y: 17 }] }), "", "the second makes room for the first");
  assert.match(look("ink-noir", { words: Array.from({ length: 6 }, (_, i) => ({ text: `Nobody ever came to the house on the hill again, ${i}`, size: 14, y: 30 })) }), /no room for.*until/s);
  assert.equal(look("ink-noir", { words: [{ text: "Nobody came", y: 14 }, { text: "Nobody left", y: 30 }] }), "");
  assert.equal(look("stick-deadpan", { actors: [{ kind: "figure", id: "ann", x: 40, actions: [{ at: 0.1, do: "say", text: "Fine.", dur: 3 }] }], labels: [{ text: "not fine", to: "ann", x: 44, y: 24 }, { text: "also not fine", to: "ann", x: 46, y: 25 }] }), "");
});
test("scares and endings keep the flash limit", { timeout: 300_000 }, async () => {
  loadFonts(); const st = STYLES.find((q) => q.id === "ink-noir")!, kinds = ["lunge", "behind", "grab", "closer", "chase", "swarm", "face", "arrive"];
  const s = script(kinds.map((kind) => ["It struck now.", "stage", { place: "ward", actors: [BAKER], lightning: [0.3], scares: [{ at: 0.3, kind, creature: BEAST, target: "ann" }], transition: "smash" }, 0.6])), f = await flashesPerSecond(new Painter(st, buildShots(st, s, estimateNarration(s), "x"), themeFor(st, {}), 1), 0, estimateNarration(s).durationSec); assert.ok(f.worst <= 3, `${f.worst} flashes in a second`);
});

const BODIES = ["gaunt", "hulking", "quadruped", "serpent", "spider", "blob", "wraith", "rooted", "bird", "centipede"], FRAMES = ["wide", "medium", "close", "low", "high", "extreme"];
const SAY = "It walks over to the table, presses zero, and then she is gone for good.";
/** One beat per body: numbers in the middle of the picture, a creature and a person who both move, and cuts to every framing. */
const crowdedScript = (style: string, words: string) => script(BODIES.map((body, i) => [SAY, "stage", {
  ...(style === "ink-noir" ? { place: "parlour", words: [{ text: words, x: 30 + i * 4, y: 10 + i * 5, size: 12, style: "title", until: "zero" }, { text: "0 kg", at: "zero", x: 50, y: 16, size: 13, style: "title" }] } : { setting: "office", labels: [{ text: words, x: 30 + i * 4, y: 10 + i * 5, size: 8, until: "zero" }, { text: "0 kg", at: "zero", x: 50, y: 16, size: 9 }] }),
  actors: [style === "ink-noir" ? { kind: "creature", id: "t", creature: { name: `The ${body}`, body }, x: 36, y: 62, scale: 0.8 + (i % 4) * 0.15, actions: [{ at: "walks", do: "move", x: 54, dur: 1.5 }] } : { kind: "figure", id: "t", body: ["stick", "round", "tall", "tiny"][i % 4], x: 36, scale: 0.8 + (i % 4) * 0.15, actions: [{ at: "walks", do: "move", x: 54, dur: 1.5 }] }, { kind: style === "ink-noir" ? "person" : "figure", id: "h", x: 66, actions: [{ at: "table", do: "say", text: "Please don't.", dur: 1.6 }, { at: "gone", do: "vanish", how: "pop", dur: 2 }] }],
  shots: [{ at: "the table", frame: FRAMES[i % 6], on: "t" }, { at: "zero", frame: FRAMES[(i + 2) % 6], on: i % 2 ? "t" : "h" }, { at: "gone", frame: FRAMES[(i + 1) % 6], on: "t" }],
}]));
test("lettering never covers a face, and a framed face is never cut off, whatever the camera does", () => {
  loadFonts();
  for (const id of ["ink-noir", "stick-deadpan"] as const) {
    const st = STYLES.find((q) => q.id === id)!;
    for (const s of [crowdedScript(id, "-58 kg"), crowdedScript(id, "minus fifty-eight kilos"), DEMOS[id]]) { const a = audit(st, s, estimateNarration(s)); assert.deepEqual(a.covered, []); assert.deepEqual(a.cut, []); }
    const few = crowdedScript(id, "-58 kg"); assert.ok(audit(st, few, estimateNarration(few)).lettered > 20);
  }
  const wall = "Nobody ever came to the house on the hill again after"; // a paragraph over a face that fills the picture
  assert.match(validateScript("ink-noir", script([["He looked at her.", "stage", { words: [{ text: wall, y: 30, size: 14 }], actors: [1, 2, 3].map((i) => ({ kind: "creature", x: i * 25, y: 62, scale: 1.5, creature: { name: `Big ${i}`, body: "blob", head: "melted", headSize: 2.5 } })) }]])).join(), /no room for|out of the picture/);
});
const when = (style: string, s: ReturnType<typeof script>) => { const shots = shotsOf(style, s), at = (style === "ink-noir" ? inkAt : stickAt) as any; return (t: number) => { const q = shots.find((x) => t < x.end)!, c = { ...q, t: t - q.start } as any, v = at(c, t - q.start); return (id: string) => ({ st: v.st[v.items.findIndex((x: any) => x.id === id)], v }); }; };
test("whoever vanishes or leaves on a word is gone when the word is over", () => {
  const s = script([["Then it presses zero, and Hrefna is gone. The dog leaves too.", "stage", { place: "parlour", still: true, actors: [{ kind: "person", id: "h", x: 60, actions: [{ at: "gone", do: "vanish", how: "fade", dur: 3 }] }, { kind: "person", id: "d", x: 40, actions: [{ at: "leaves", do: "move", x: -5, dur: 4 }] }] }]]);
  const see = when("ink-noir", s), w = estimateNarration(s).beats[0]!.words, end = (t: string) => w.find((q) => q.text.startsWith(t))!.end, start = (t: string) => w.find((q) => q.text.startsWith(t))!.start;
  assert.equal(see(start("gone") - 0.02)("h").st.alpha, 1); assert.equal(see(end("gone"))("h").st.alpha, 0); assert.ok(see(end("leaves"))("d").st.x < -15); assert.ok(see(start("leaves") - 0.8)("d").st.x > 39);
});
test("nobody walks on air: passengers go with what carries them, and a thrown body does not stroll", () => {
  const plane = { prop: "plane", id: "p", x: 40, y: 48, scale: 2, actions: [{ at: "take", do: "move", x: 92, y: 18, dur: 2 }] };
  for (const [style, kind, set] of [["ink-noir", "person", "place"], ["stick-deadpan", "figure", "setting"]] as const) for (const sig of [{ actions: [{ at: "take", do: "move", x: 90, y: 17, dur: 2 }] }, { rides: "p" }]) {
    const s = script([["We take off, and I am never coming back.", "stage", { [set]: style === "ink-noir" ? "mountain" : "mountains", still: true, props: [plane], actors: [{ kind, id: "sig", x: 38, y: 47, scale: 0.45, layer: "front", ...sig }] }]]); assert.deepEqual(validateScript(style, s), []);
    const see = when(style, s); for (const t of [0.6, 1.2, 1.8]) { const a = see(t)("sig").st, b = see(t)("p").st; assert.equal(a.pose, "stand"); assert.equal(a.moving, false); assert.ok(Math.abs(a.x - b.x) < 4 && b.y - a.y > 5 && b.y - a.y < 40, `${style}: ${b.x - a.x}, ${b.y - a.y}`); }
  }
  const go = (x: number, y: number, to: any) => actAt({ x, y, scale: 1, rotate: 0, facing: "right", actions: [ActionSchema.parse({ at: 0, do: "move", dur: 1, ...to })] }, 0.5, () => 0, 1).pose;
  assert.equal(go(36, 44, { x: 70, y: 40 }), "stand"); assert.equal(go(20, 62, { x: 40 }), "walk"); assert.equal(go(20, 62, { x: 50, y: 50 }), "walk", "up a stair");
});
test("what a cut changes stays changed in the cuts after it", () => {
  const all = shotsOf("ink-noir", script([["Hrefna is gone, and now the thing sorts her stamps.", "stage", { place: "parlour", still: true, words: [{ text: "0 kg" }], shots: [{ at: "now", place: "cellar", words: [] }, { at: "stamps", frame: "close" }] }]]));
  assert.equal(all[2]!.params.place, "cellar"); assert.deepEqual(all[2]!.params.words, []); assert.equal(all[2]!.params.frame, "close");
});
test("the strip under the captions differs between episodes and places, and is sometimes bare", () => {
  const seeds = Array.from({ length: 60 }, (_, i) => i * 7919), kinds = (place: any) => new Set(seeds.map((s) => dressing(s, place, "reveal")));
  for (const place of ["void", "parlour", "road", "shore"]) { const k = kinds(place); assert.ok(k.size >= 3 && k.has("none"), `${place}: ${[...k]}`); }
  const inOne = seeds.map((s) => new Set((["void", "parlour", "road", "graveyard", "shore"] as const).flatMap((p) => ["reveal", "closeup", "written"].map((t) => dressing(s, p, t)))).size); assert.ok(Math.min(...inOne) >= 3, `${Math.min(...inOne)}`); assert.ok(!kinds("parlour").has("graves"));
});
