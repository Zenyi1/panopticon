import { script } from "./fixture.ts";
/** Short scripts that exercise each style; used by the tests and for looking at test renders. */
const stag = { name: "The Tollkeeper", body: "gaunt", head: "lantern", extras: ["chains"] };
const walker = { kind: "person", id: "her", outfit: "raincoat", hair: "bun", holding: "lantern" };
export const DEMOS = {
  "ink-noir": script([
    ["Spin the wheel. Tonight it lands on the Tollkeeper.", "roulette", { entries: [stag, { name: "Mother Eel" }, { name: "Old Hunger" }, { name: "Applewife" }, { name: "The Lodger" }, { name: "Nettle King" }], landOn: "The Tollkeeper", landAt: "Tollkeeper", mood: "uneasy" }, 0.4],
    ["The tunnel under the station charges a toll. She did not know that.", "stage", { place: "tunnel", light: { kind: "lamp", on: "her" }, actors: [{ ...walker, x: 14, actions: [{ at: 0.05, do: "move", x: 48, dur: 3 }, { at: "did not know", do: "feel", feel: "scared" }] }, { kind: "eyes", x: 80, y: 40, actions: [{ at: "toll", do: "appear" }] }], scares: [{ at: "did not know", kind: "behind", creature: stag }], mood: "dread" }],
    ["His patience ran out.", "stat-change", { creature: stag, bars: [{ label: "Hunger", from: 30, to: 30 }, { label: "Patience", from: 95, to: 0, at: "ran out" }], reaction: "lunge", mood: "panic", transition: "smash" }, 0.3],
    ["So he came to collect.", "ending", { creature: stag, act: "arrive", at: "came", who: { outfit: "raincoat", hair: "bun", holding: "lantern" }, place: "tunnel", mood: "panic" }, 1.8],
  ]),
  "chalk-vector": script([
    ["How do you fold a square into a circle with the same area?", "stage", { objects: [{ type: "regular", id: "sq", center: [0, 1], r: 2.6, sides: 4, turn: 45, fill: "blue", color: "blue" }, { type: "circle", id: "ci", center: [0, 1], r: 2.075, fill: "coral", color: "coral", how: "hidden" }], steps: [{ at: "into a circle", do: "morph", target: "sq", into: "ci", dur: 1 }], mood: "curious" }],
    ["Cut the circle into slices, and rearrange them.", "circle-lab", { kind: "slices", goAt: "rearrange", mood: "building" }, 1.2],
    ["Pi r, times r. That is the area.", "equation", { lines: [{ tex: "A = \\pi r \\times r" }, { tex: "A = \\pi r^2", at: "the area" }], mood: "aha" }, 0.3],
    ["Not two pi r. Pi r squared.", "ending", { result: "\\pi r^2", wrong: "2\\pi r", line: "every circle, every size", at: "squared", mood: "aha" }, 1.8],
  ]),
  "stick-deadpan": script([
    ["In 1932 the army declared war on some birds.", "stage", { setting: "field", actors: [{ kind: "figure", id: "major", x: 26, hat: "steel-helmet", wear: "uniform", colour: "green", fuzz: "moustache", actions: [{ at: "declared", do: "pose", pose: "point" }] }], props: [{ prop: "emu", x: 74, facing: "left", scale: 1.1, actions: [{ at: "birds", do: "appear", how: "pop" }] }], labels: [{ text: "the enemy", x: 66, y: 16, toX: 74, toY: 36, at: "birds +0.3" }], mood: "deadpan" }],
    ["The birds were faster than expected.", "chart", { title: "Top speed", items: [{ label: "soldier", value: 24, colour: "green" }, { label: "emu", value: 50, colour: "brown", at: "faster" }], unit: " km/h", mood: "busy" }, 0.5],
    ["The birds won.", "face", { look: { hat: "steel-helmet", wear: "uniform", colour: "green", fuzz: "moustache" }, feel: "blank", mood: "awkward" }, 0.4],
    ["Nobody has mentioned it since.", "ending", { gag: "stampede", look: { hat: "steel-helmet", wear: "uniform", colour: "green", fuzz: "moustache" }, prop: "emu", setting: "field", at: "mentioned", line: "Birds 1, army 0", mood: "triumphant" }, 1.6],
  ]),
};
