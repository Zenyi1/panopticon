import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { Script } from "@pan/core";
import { validateScript } from "../src/index.ts";
import { canvas, H, loadFonts, W } from "../src/engine/canvas.ts";
import { buildShots, Painter, themeFor } from "../src/engine/frames.ts";
import { estimateNarration } from "../src/engine/layout.ts";
import { STYLES } from "../src/styles/index.ts";
import { DEMOS } from "./demos.ts";
import { filled } from "./filled.ts";
import { script } from "./fixture.ts";
import { readLettering } from "./lettering.ts";

/** Two scripts as the studio wrote them: a drawing kept small by hand, and signs in the way of close-ups. */
const load = (name: string): Script => JSON.parse(readFileSync(new URL(`./scripts/${name}.json`, import.meta.url), "utf8"));
const MATHS = load("endless-line"), BAR = load("chocolate-bar"), HORROR = load("the-usher"), style = (id: string) => STYLES.find((s) => s.id === id)!;
const clean = async (id: string, s: Script, least: number, gap?: number) => { const r = await readLettering(style(id), s, estimateNarration(s), { gap }); assert.deepEqual({ cut: r.cut, over: r.over }, { cut: [], over: [] }, id); assert.ok(r.read >= least, `${id}: read ${r.read} pieces`); };

test("a chalk drawing fills the picture, in the middle, and the camera moves smoothly", () => {
  const all = filled(MATHS, estimateNarration(MATHS)), own = all.filter((q) => !q.aimed), sizes = own.map((q) => q.fill).sort((a, b) => a - b), at = (k: number) => sizes[Math.floor(k * (sizes.length - 1))]!;
  assert.ok(own.length > 300); assert.ok(at(0.5) > 0.75 && at(0.9) < 0.88, `half the time ${at(0.5)}, mostly under ${at(0.9)}`);
  assert.ok(sizes.filter((q) => q > 0.7).length / sizes.length > 0.85, "only small while the drawing is about to grow");
  const mid = own.map((q) => q.middle).sort((a, b) => a - b); assert.ok(mid[Math.floor(mid.length * 0.05)]! > 0.4 && mid[Math.floor(mid.length * 0.95)]! < 0.65);
  for (const q of all) assert.ok(q.jump < 0.25, `${q.where} jumps by ${q.jump}`);
});
test("sizes can be compared between shots when a script says so", () => {
  const bowl = { type: "circle", center: [0, 0], r: 2, dur: 0 }, hill = { type: "polygon", points: [[8, 0], [10, 3], [12, 0]], dur: 0 }, pair = (fit: string) => { const s = script([["Here is a bowl on the floor.", "stage", { still: true, objects: [bowl, hill] }], ["And here it is alone again now.", "stage", { still: true, fit, objects: [bowl] }]]); return filled(s, estimateNarration(s)).filter((q) => q.where.startsWith("beat 2")).pop()!.fill; };
  assert.ok(pair("keep") < 0.35); assert.ok(pair("auto") > 0.7); assert.ok(pair("none") > 0.7);
});
test("lettering is never cut by the frame or written over other lettering: maths", async () => { await clean("chalk-vector", MATHS, 200, 0.1); await clean("chalk-vector", BAR, 200, 0.1); await clean("chalk-vector", DEMOS["chalk-vector"]!, 50); });
test("lettering is never cut by the frame or written over other lettering: horror", { timeout: 300_000 }, async () => { await clean("ink-noir", HORROR, 100, 0.3); await clean("ink-noir", DEMOS["ink-noir"]!, 10, 0.3); });
test("signs stay whole in close-ups, or lose their lettering to the face", async () => {
  const s = (who: object, prop = "sign") => script([["The sign by the road said no entry. Nobody had read it in years.", "stage", { props: [{ prop, label: "NO ENTRY AT ALL", x: 82, y: 58, scale: 1.4 }], actors: [{ id: "a", x: 22, y: 62, ...who }], shots: [{ at: "no entry", frame: "close", on: "a" }, { at: "Nobody", camera: [{ at: 0, x: 75, y: 30, zoom: 2.2, dur: 0.5 }] }] }]]);
  for (const prop of ["sign", "door"]) { await clean("ink-noir", s({ kind: "person" }, prop), 3); await clean("stick-deadpan", s({ kind: "figure" }, prop), 3); } await clean("stick-deadpan", DEMOS["stick-deadpan"]!, 30);
});
test("writing that collides on the board is moved apart", async () => {
  const s = script([["How far does it reach, even a billion miles out?", "stage", { objects: [{ type: "circle", center: [0, 2], r: 2 }, { type: "counter", from: 1, to: 1e9, suffix: " miles", at: [0, -2], size: 0.9, dur: 0.1 }, { type: "text", text: "?", at: [1.5, -1.6], dur: 0.1 }, { type: "math", tex: "x^2", at: [0.5, -2.2], dur: 0.1 }] }]]);
  assert.deepEqual(validateScript("chalk-vector", s), []); await clean("chalk-vector", s, 10);
});
test("the margin sketches change from shot to shot and from episode to episode", () => {
  loadFonts(); const st = style("chalk-vector"), shots = buildShots(st, MATHS, estimateNarration(MATHS), "margin"), strip = (seed: number, k: number) => { const P = new Painter(st, shots, themeFor(st, {}), seed), c = canvas(W / 10, H * 0.014), s = shots[k]!; c.g.drawImage(P.frame(s.end - 0.05), 0, H * 0.79, W, H * 0.14, 0, 0, W / 10, H * 0.014); return c.g.getImageData(0, 0, W / 10, Math.ceil(H * 0.014)).data; };
  const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) > 24) n++; return n; };
  assert.ok(apart(strip(6, 8), strip(6, 12)) > 40, "another shot"); assert.ok(apart(strip(6, 8), strip(12, 8)) > 40, "another episode");
});
test("a path in units of its own is as large as its size says, and its tiles hold together", () => {
  // squares two units wide, as a writer draws a chocolate bar next to a 7.84 wide rect
  const tiles = (d: string, extra = {}) => ({ type: "path", d, center: [0, 1], size: 7.84, fill: "dim", draw: 0, dur: 0, ...extra }), bar = tiles("M0.08 0.08h1.84v1.84h-1.84z M6.08 2.08h1.84v1.84h-1.84z M2.08 6.08h1.84v1.84h-1.84z", { id: "bar" }), ghost = { type: "rect", center: [0, 1], w: 7.84, h: 7.84, draw: 0, dur: 0 };
  const fills = (objects: object[], steps: object[] = []) => { const s = script([["Here is a whole bar of chocolate and it stays where it is for a while.", "stage", { still: true, objects, steps }]]); return filled(s, estimateNarration(s)).map((q) => q.fill); };
  const own = fills([bar]), both = fills([bar, ghost]); assert.ok(Math.abs(own[9]! - both[9]!) < 0.03 && own[9]! > 0.7, `${own[9]} next to ${both[9]}`);
  const lit = fills([ghost, { type: "rect", id: "one", center: [-3, -2], w: 1.8, h: 1.8, draw: 0, dur: 0 }], [{ at: 1, do: "spotlight", target: "one", dur: 2 }]); assert.ok(Math.max(...lit) < 0.95, `a spotlight does not change the framing: ${Math.max(...lit)}`);
  const real = filled(BAR, estimateNarration(BAR)).filter((q) => !q.aimed).map((q) => q.fill).sort((a, b) => a - b); assert.ok(real[Math.floor(real.length * 0.05)]! > 0.7 && real[Math.floor(real.length * 0.9)]! < 0.9);
});
