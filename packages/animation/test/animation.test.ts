import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, openSync, readSync, closeSync, rmSync, statSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { describeStyle, listStyles, renderStill, renderVideo, validateScript } from "../src/index.ts";
import { parseExpr } from "../src/engine/expr.ts";
import { parseTex } from "../src/engine/tex.ts";
import { walkCues, parseCue } from "../src/engine/cues.ts";
import { STYLES } from "../src/styles/index.ts";
import { DEMOS } from "./demos.ts";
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
  assert.equal(go({ actors: [{ kind: "figure", x: 1e9, scale: -5 }] }), 0, "numbers out of range are clamped");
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
