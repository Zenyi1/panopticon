import { addPan, buf, mallet, midi, pad, pluck, reverb, thump, noiseHit, filter } from "../../audio/dsp.ts";
import { noise, rng } from "../../engine/math.ts";
import { cut, fade, push, whip, wipe, slam } from "../../engine/transitions.ts";
import type { MusicCtx, StyleDef } from "../../engine/style.ts";
import { toothOverlay } from "./draw.ts";
import { MOODS, scenes } from "./scenes.ts";

/** Marimba and plucked strings over soft pads; it thickens while an argument builds and opens up on the answer. */
const music = (c: MusicCtx): [Float32Array, Float32Array] => {
  const L = buf(c.dur), R = buf(c.dur), r = rng("chalk-music", c.seed), key = r.int(48, 55), beat = 60 / r.int(92, 116), prog = r.pick([[0, 5, 3, 4], [0, 3, 5, 4], [0, 2, 3, 4], [5, 3, 0, 4], [0, 4, 5, 3]]), scale = [0, 2, 4, r.chance(0.3) ? 6 : 5, 7, 9, 11], deg = (d: number) => key + scale[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7);
  const pat = Array.from({ length: 8 }, (_, i) => (i === 0 || r.chance(0.62) ? r.pick([0, 2, 4, 7, 9]) : -1)), pat2 = Array.from({ length: 8 }, () => (r.chance(0.4) ? r.pick([4, 7, 9, 11]) : -1));
  for (let bar = 0; bar * beat * 4 < c.dur; bar++) {
    const t0 = bar * beat * 4, ch = prog[bar % 4]!, m = (n: string) => c.mood(n, t0 + beat), quiet = 1 - m("silence") * 0.95, build = m("building"), aha = m("aha"), calm = m("calm"), puz = m("puzzled");
    for (const [i, d] of [0, 2, 4].entries()) addPan(L, R, pad(midi(deg(ch + d) + (puz > 0.5 && i === 1 ? -1 : 0)), beat * 4.6, bar * 3 + i, 1.1), t0, (0.13 + aha * 0.09 + calm * 0.05) * quiet, i * 0.5 - 0.5);
    for (let i = 0; i < 8; i++) {
      const t = t0 + (i * beat) / 2, p = (bar >> 2) % 2 ? pat2[i]! : pat[i]!; if (p >= 0 && !(calm > 0.5 && i % 2)) addPan(L, R, mallet(midi(deg(ch + p) + 12), 0.8, 0.35), t, (0.24 + aha * 0.08) * quiet * (puz > 0.5 && i > 3 ? 0.2 : 1) * (0.85 + 0.15 * noise(bar * 8 + i, 3)), noise(i * 2.1, 5) * 0.7);
      if ((build > 0.4 || aha > 0.4) && i % 2 === 1) addPan(L, R, pluck(midi(deg(ch + [0, 2, 4, 2][i >> 1]!)), 0.5, 0.5, i + 1), t, 0.2 * Math.max(build, aha) * quiet, 0.4);
      if ((build > 0.4 || aha > 0.4) && bar % 1 === 0) addPan(L, R, filter("hp", noiseHit(0.05, 0.0004, 0.012, i + 7), 6000), t, 0.05 * quiet, -0.3);
    }
    addPan(L, R, mallet(midi(deg(ch) - 12), 1.1, 0.05), t0, 0.34 * quiet); addPan(L, R, mallet(midi(deg(ch) - 12), 0.9, 0.05), t0 + beat * 2.5, 0.22 * quiet);
    if (aha > 0.4) { addPan(L, R, thump(110, 48, 0.09), t0, 0.35 * aha); addPan(L, R, thump(110, 48, 0.09), t0 + beat * 2, 0.35 * aha); if (bar % 2 === 0) for (let i = 0; i < 4; i++) addPan(L, R, mallet(midi(deg(ch + i * 2) + 24), 0.9, 0.2), t0 + i * beat * 0.25, 0.12 * aha, i * 0.4 - 0.6); }
  }
  reverb(L, R, 0.16, 0.74, 0.35);
  return [L, R];
};

export const chalkVector: StyleDef = {
  id: "chalk-vector", name: "Chalk Vector",
  description: "Visual maths on a dark board: exact geometry drawn in clean chalk lines, graphs, morphing shapes, cut-and-slide proofs and equations written symbol by symbol.",
  theme: { board: "#113b34", chalk: "#fbf6e6", yellow: "#ffd029", coral: "#ff6242", blue: "#45b8ff", green: "#7be34a", pink: "#ff7dbb" },
  themeHelp: "board, chalk, yellow, coral, blue, green, pink",
  guide: `## Directing this style
- The picture does the proving. One idea per shot, and something must be changing while it is explained: never talk over a finished diagram.
- Every 1.5 to 2 seconds something new must be drawn, moved, recoloured, measured or looked at more closely. Put each on a quoted word. Quiet stretches get a push-in and a light on the newest object for you; \`still: true\` turns that off.
- A sentence over 4 seconds wants a second picture: \`shots\` in \`stage\`, each starting on a quoted word. \`focus: { x, y, zoom }\` is a close-up of a point on the same board; \`objects\` and \`steps\` replace the drawing; what you leave out carries on, already drawn.
- End on \`ending\`: the tempting wrong answer scratched out and the true one slammed in. \`result\` must be exactly what was shown to be true.
- Use \`stage\` for your own diagrams (most shots). The other templates each demonstrate one kind of thing well; use each at most twice and do not open every episode with \`question\`.
- Continuity makes a proof feel like one evolving drawing: repeat an object with the same place, size and colour at the start of the next shot (\`dur: 0\` makes it already there), then change it.
- Colour carries meaning. Give a quantity one colour and use it for the shape, its label and its symbol in the equation (\\color{yellow}{a}).
- Say it in plain words in the narration; put at most a few symbols on screen. Check every number and every coordinate: shapes are drawn exactly as given, so a wrong length is a wrong proof.
- Maths strings use a LaTeX subset: ^ _ \\frac \\sqrt \\sum \\int \\lim \\binom \\pi Greek \\times \\cdot \\pm \\le \\ge \\ne \\approx \\infty \\to \\Rightarrow \\ldots \\text{...} \\color{name}{...}. Remember to double the backslashes in JSON.
- fn accepts x, k, numbers, + - * / ^, sin cos tan exp ln log sqrt abs floor pi e.
- Framing is automatic: \`stage\` scales and centres whatever is on the board to fill the space above the captions, and follows as things appear, so choose units that suit the maths and never shrink a drawing to make it fit. \`fit: "none"\` turns this off (then stay inside x -4.6..4.4, y -4..5).
- A camera step zooms relative to that framing (1 = everything fits, 2 = twice as close) and is held to the drawing: it cannot end on empty board or push the subject under the captions. Labels away from the target can still leave the frame, so fade them first.
- Writing is always on top of shapes, with a clear edge, so a label may sit on the thing it names. Keep it 0.6 units or more from other writing; use size 0.5 or more.
- Curves given as points need \`smooth: true\`. For a circle seen at an angle use \`circle\` with \`squash\` (0.3 = seen from low down).
- The strip below the captions looks after itself: margin sketches and results already found. Finished equation lines climb the board, and \`equation\` keeps the previous shot's picture above it.
- No shot should be one lone still shape: build it, label it, cut it, or compare it.
- Moods drive the music: curious, building (rhythm grows), aha (opens up; save it for the moment it clicks), puzzled, calm, silence.`,
  scenes, moods: MOODS, music, punch: 1.1, overlay: toothOverlay,
  captions: { font: "BricX", size: 76, color: (t) => t.chalk!, active: (t) => t.board!, edge: (t) => t.board!, box: (t) => t.yellow! },
  transitions: { cut, wipe: wipe("chalk", 0.4, "whoosh"), fade: fade(0.3), push: push(0.3, "whoosh"), whip: whip(0.24), smash: slam(0.18, "thud") },
  defaultTransitions: ["cut", "wipe", "cut", "fade", "push"],
  thumbnail: [["question", 0.8], ["tiles", 0.6], ["circle-lab", 0.6], ["stage", 0.8]],
};
