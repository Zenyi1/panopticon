import { cut, fade, push, whip, wipe, slam } from "../../engine/transitions.ts";
import type { StyleDef } from "../../engine/style.ts";
import { toothOverlay } from "./draw.ts";
import { MOODS, scenes } from "./scenes.ts";

export const chalkVector: StyleDef = {
  id: "chalk-vector", name: "Chalk Vector",
  description: "Visual maths on a dark board: exact geometry drawn in clean chalk lines, graphs, morphing shapes, cut-and-slide proofs and equations written symbol by symbol.",
  theme: { board: "#113b34", chalk: "#fbf6e6", yellow: "#ffd029", coral: "#ff6242", blue: "#45b8ff", green: "#7be34a", pink: "#ff7dbb", chocolate: "#70401c", wood: "#c48a4e", bread: "#efc191", dark: "#080d0c" },
  themeHelp: "board, chalk, yellow, coral, blue, green, pink (for lines, writing and fills); chocolate, wood, bread, dark (solid, for fills only)",
  guide: `## Directing this style
- The picture does the proving. One idea per shot, and something must be changing while it is explained: never talk over a finished diagram.
- Every 1.5 to 2 seconds something new must be drawn, moved, recoloured, measured or looked at more closely. Put each on a quoted word. Quiet stretches get a push-in and a light on the newest object for you; \`still: true\` turns that off.
- A sentence over 4 seconds wants a second picture: \`shots\` in \`stage\`, each starting on a quoted word. \`focus: { x, y, zoom }\` is a close-up of a point on the same board; \`objects\` and \`steps\` replace the drawing; what you leave out carries on, already drawn.
- End on \`ending\`: the tempting wrong answer scratched out and the true one slammed in. \`result\` must be exactly what was shown to be true.
- Use \`stage\` for your own diagrams (most shots). The other templates each demonstrate one kind of thing well; use each at most twice and do not open every episode with \`question\`.
- Continuity makes a proof feel like one evolving drawing: repeat an object with the same place, size and colour at the start of the next shot (\`dur: 0\` makes it already there), then change it.
- Colour carries meaning. Give a quantity one colour and use it for the shape, its label and its symbol in the equation (\\color{yellow}{a}).
- Real things get their real colour. \`fill\` also takes solid object colours: \`chocolate\` (brown: chocolate, earth, coffee), \`wood\` (planks, tables, boxes), \`bread\` (bread, biscuit, skin, sand) and \`dark\` (almost black: dark tiles, holes, night). Draw the outline in \`chalk\`. They hide what is behind them, so list them before what lies on top.
- A colour word in the narration must match what is on screen at that moment: "the dark squares" need \`fill: "dark"\` or \`"chocolate"\`, "yellow" needs yellow, "red" is coral, "brown" is chocolate or wood, "white" is chalk, "grey" is \`dim\`. \`dim\` is a pale grey, never dark.
- Say it in plain words in the narration; put at most a few symbols on screen. Check every number and every coordinate: shapes are drawn exactly as given, so a wrong length is a wrong proof.
- Maths strings use a LaTeX subset: ^ _ \\frac \\sqrt \\sum \\int \\lim \\binom \\pi Greek \\times \\cdot \\pm \\le \\ge \\ne \\approx \\infty \\to \\Rightarrow \\ldots \\text{...} \\color{name}{...}. Remember to double the backslashes in JSON.
- fn accepts x, k, numbers, + - * / ^, sin cos tan exp ln log sqrt abs floor pi e.
- Framing is automatic: \`stage\` scales and centres whatever is on the board to fill the space above the captions, and follows smoothly as things appear, so choose units that suit the maths and never shrink a drawing to make it fit. A floor or ray much longer than the rest simply runs out of the picture. When the change of size from shot to shot is the point ("now pull back to see the mountain"), give those shots \`fit: "keep"\` and the same units: the camera then never goes closer than in the shot before, and only pulls back.
- A camera step zooms relative to that framing (1 = everything fits, 2 = twice as close) and is held to the drawing: it cannot end on empty board or push the subject under the captions. Writing near the edge of a close-up is kept whole; writing far from the target fades out while the camera is there.
- Writing is always on top of shapes, with a clear edge, so a label may sit on the thing it names. Keep it 0.6 units or more from other writing, or it is moved aside; use size 0.5 or more.
- Curves given as points need \`smooth: true\`. For a circle seen at an angle use \`circle\` with \`squash\` (0.3 = seen from low down).
- \`path\`: draw \`d\` in a 0-100 box, which \`size\` units then cover. To line tiles up with other shapes, draw \`d\` in board units from 0 (numbers up to 16): \`size\` is then its own longest side and \`center\` its own middle.
- The strip below the captions looks after itself: margin sketches and results already found. Finished equation lines climb the board, and \`equation\` keeps the previous shot's picture above it.
- No shot should be one lone still shape: build it, label it, cut it, or compare it.
- Moods drive the music: curious, building (rhythm grows), aha (opens up; save it for the moment it clicks), puzzled, calm, silence.`,
  scenes, moods: MOODS, score: { palette: "bright", room: 0.16, moods: { curious: ["curious", 0.4], building: ["driving", 0.55], aha: ["wonder", 0.85], puzzled: ["sneaky", 0.35], calm: ["curious", 0.22], silence: ["none", 0] } }, punch: 1.1, overlay: toothOverlay,
  captions: { font: "BricX", size: 76, color: (t) => t.chalk!, active: (t) => t.board!, edge: (t) => t.board!, box: (t) => t.yellow! },
  transitions: { cut, wipe: wipe("chalk", 0.4, "whoosh"), fade: fade(0.3), push: push(0.3, "whoosh"), whip: whip(0.24), smash: slam(0.18, "thud") },
  defaultTransitions: ["cut", "wipe", "cut", "fade", "push"],
  thumbnail: [["question", 0.8], ["tiles", 0.6], ["circle-lab", 0.6], ["stage", 0.8]],
};
