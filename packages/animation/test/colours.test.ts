import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { describeStyle, validateScript } from "../src/index.ts";
import { canvas, loadFonts } from "../src/engine/canvas.ts";
import { buildShots, Painter, themeFor } from "../src/engine/frames.ts";
import { estimateNarration } from "../src/engine/layout.ts";
import { chalkVector as style } from "../src/styles/chalk-vector/index.ts";
import { script } from "./fixture.ts";

const square = (x: number, fill: string, extra = {}) => ({ type: "rect", center: [x, 0], w: 1.8, h: 1.8, fill, draw: 0, dur: 0, ...extra });
const said = (narration: string, objects: object[], steps: object[] = []) => validateScript("chalk-vector", script([[narration, "stage", { objects, steps }]]));
const lightness = (fill: string) => {
  loadFonts(); const s = script([["Look at this one shape for a while and nothing else.", "stage", { still: true, objects: [square(0, fill, { w: 6, h: 6 })] }]]), P = new Painter(style, buildShots(style, s, estimateNarration(s), "c"), themeFor(style, {}), 1), c = canvas(1, 1);
  c.g.drawImage(P.frame(1.5, false), 440, 600, 160, 160, 0, 0, 1, 1); const [r, g, b] = c.g.getImageData(0, 0, 1, 1).data; return { r: r!, g: g!, b: b!, l: 0.3 * r! + 0.59 * g! + 0.11 * b! };
};

test("object colours look like the things they stand for", () => {
  const board = lightness("none"), dark = lightness("dark"), choc = lightness("chocolate"), wood = lightness("wood"), bread = lightness("bread");
  assert.ok(dark.l < board.l * 0.6, `dark ${dark.l} on a board of ${board.l}`); for (const q of [choc, wood, bread]) assert.ok(q.r > q.g * 1.15 && q.g > q.b, JSON.stringify(q)); assert.ok(choc.l < wood.l - 25 && wood.l < bread.l - 25);
  for (const name of ["chocolate", "wood", "bread", "dark"]) assert.ok(describeStyle("chalk-vector").includes(name));
});
test("a colour word that the picture contradicts is reported", () => {
  assert.match(said("Look at these dark squares for a moment.", [square(-1, "dim"), square(1, "yellow")]).join(), /"these dark squares".*filled dim \(a pale grey\).*"dark" or "chocolate"/);
  assert.match(said("Look at these yellow squares for a moment.", [square(-1, "blue"), square(1, "blue")]).join(), /filled blue; give it "yellow"/);
  assert.match(said("The first is yellow and the other one is not.", [square(-1, "blue", { id: "a" }), square(1, "yellow", { id: "b" })], [{ at: "is yellow", do: "pulse", target: "a" }]).join(), /rect "a" is filled blue/);
  const bar = JSON.parse(readFileSync(new URL("./scripts/chocolate-bar.json", import.meta.url), "utf8")); assert.equal(validateScript("chalk-vector", bar).filter((m) => /dark/.test(m)).length, 5);
});
test("colour words are left alone when they match or do not describe the drawing", () => {
  for (const fill of ["dark", "chocolate"]) assert.deepEqual(said("Look at these dark squares for a moment.", [square(-1, fill), square(1, "yellow")]), []);
  assert.deepEqual(said("Now paint it, and these are yellow squares.", [square(0, "blue", { id: "a" })], [{ at: "paint", do: "fill", target: "a", color: "yellow", dur: 0.5 }]), []);
  for (const s of ["Nobody has seen the dark side of the moon.", "We were all in the dark about this until now.", "These are not yellow squares at all, sadly.", "Give it the green light and let it go.", "Touch the blue line and it all starts over."]) assert.deepEqual(said(s, [square(0, "dim"), { type: "line", from: [-3, -2], to: [3, -2], color: "blue", draw: 0, dur: 0 }]), [], s);
});
