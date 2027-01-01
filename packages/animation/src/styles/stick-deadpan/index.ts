import { addPan, buf, filter, midi, noiseHit, pad, pluck, reed, reverb, thump, tuba } from "../../audio/dsp.ts";
import { noise, rng } from "../../engine/math.ts";
import { cut, fade, iris, pageDrop, push, slam, whip } from "../../engine/transitions.ts";
import type { MusicCtx, StyleDef } from "../../engine/style.ts";
import { paper } from "./pen.ts";
import { MOODS, scenes } from "./scenes.ts";

/** A small tired band: tuba on the beat, plucks off it, and a clarinet that wanders in when it feels like it. */
const music = (c: MusicCtx): [Float32Array, Float32Array] => {
  const L = buf(c.dur), R = buf(c.dur), r = rng("stick-music", c.seed), key = r.int(41, 47), beat = 60 / r.int(100, 124), prog = r.pick([[0, 0, 4, 0], [0, 3, 4, 0], [0, 5, 1, 4], [0, 4, 0, 4]]), maj = [0, 2, 4, 5, 7, 9, 11], min = [0, 2, 3, 5, 7, 8, 11], tune = Array.from({ length: 16 }, () => (r.chance(0.5) ? r.int(0, 9) : -1));
  for (let bar = 0; bar * beat * 4 < c.dur; bar++) {
    const t0 = bar * beat * 4, m = (n: string) => c.mood(n, t0 + beat), quiet = 1 - m("silence"), doom = m("doom"), busy = m("busy"), pomp = Math.max(m("pompous"), m("triumphant")), awk = m("awkward"), sc = doom > 0.5 ? min : maj, deg = (d: number) => key + sc[((d % 7) + 7) % 7]! + 12 * Math.floor(d / 7), ch = prog[bar % 4]!; if (quiet < 0.05) continue;
    if (doom > 0.5) { addPan(L, R, tuba(midi(deg(ch) - 12), beat * 3.4), t0, 0.32 * quiet); addPan(L, R, pad(midi(deg(ch + 2)), beat * 4.3, bar, 1.2), t0, 0.14 * quiet, 0.3); addPan(L, R, thump(80, 38, 0.2), t0, 0.5 * quiet); continue; }
    if (awk > 0.5) { for (const [i, d] of [[0, 0], [2.5, 2], [3, 1]] as const) addPan(L, R, pluck(midi(deg(ch + d) + 12), 0.5, 0.4, bar + i + 1), t0 + i * beat, 0.34 * quiet, 0.2); continue; }
    for (let i = 0; i < 4; i++) {
      const t = t0 + i * beat; if (i % 2 === 0) addPan(L, R, tuba(midi(deg(ch + (i ? 4 : 0)) - 12), beat * 0.7), t, 0.34 * quiet, -0.1); else for (const d of [0, 2, 4]) addPan(L, R, pluck(midi(deg(ch + d) + 12), 0.35, 0.55, i + d + 1), t + d * 0.004, 0.17 * quiet, 0.35);
      if (busy > 0.4) { addPan(L, R, pluck(midi(deg(ch + [0, 2, 4, 7][i]!) + 24), 0.25, 0.7, i + 3), t + beat / 2, 0.2 * busy * quiet, -0.4); addPan(L, R, filter("hp", noiseHit(0.05, 0.0005, 0.014, i + 1), 5000), t + beat / 2, 0.08 * busy * quiet, 0.3); }
      if (pomp > 0.4) { addPan(L, R, reed(midi(deg(ch + [4, 4, 7, 9][i]!) + 12), beat * 0.8), t, 0.13 * pomp * quiet, 0.2); if (i % 2 === 0) addPan(L, R, filter("bp", noiseHit(0.12, 0.001, 0.03, i + 5), 1800), t, 0.2 * pomp * quiet); }
    }
    if (bar % 4 >= 2 && pomp < 0.4) for (let i = 0; i < 8; i++) { const n = tune[(bar % 2) * 8 + i]!; if (n >= 0) addPan(L, R, reed(midi(deg(n) + 12) * (1 + noise(bar * 8 + i, 2) * 0.004), beat * 0.42), t0 + (i * beat) / 2, 0.11 * quiet, -0.25); }
  }
  reverb(L, R, 0.09, 0.62, 0.5); return [L, R];
};

export const stickDeadpan: StyleDef = {
  id: "stick-deadpan", name: "Stick Deadpan",
  description: "Terrible felt-tip drawings with excellent timing: potato-headed stick figures, colouring-in that misses the lines, handwritten labels and terrible maps, played completely straight.",
  theme: { paper: "#f6f0df", ink: "#23222a", red: "#d9503f", blue: "#5b93cf", green: "#79ab62", yellow: "#f2c744", orange: "#e9924a", brown: "#b07d55", grey: "#b4b3ad", pink: "#efabb8", cream: "#f7e3b0" },
  themeHelp: "paper, ink, red, blue, green, yellow, orange, brown, grey, pink, cream",
  guide: `## Directing this style
- The narration stays calm; the pictures betray it. Show the consequence the sentence leaves out, one beat late.
- Timing is the joke. Things snap into place on the exact word (cue by quoting it). Keep a joke coming every 1.5 to 2 seconds: a sentence over 3 seconds wants two or three pictures, with \`shots\` in \`stage\` starting on quoted words (the claim, the reality, the face of whoever is responsible).
- In \`shots\`, \`frame: close\` with \`on: id\` is a reaction; \`smash\` is a correction; \`whip\` is meanwhile. Quiet stretches are covered for you with cutaways and passers-by; \`still: true\` turns that off for one deadpan hold, once per episode.
- End on \`ending\`: a visual punchline that pays off something shown earlier, with a dry \`line\`.
- Build most shots from \`stage\` with a new set and arrangement each time. Use each other template once or twice at most.
- Give every person a fixed Look (hat, wear, colour, hair, fuzz) and repeat it exactly in every shot.
- Labels with arrows are for dry facts and corrections. Keep them under six words; three on screen is plenty.
- \`sketches\` draw whatever is missing. Two or three clumsy filled shapes are in character; neat ones are not.
- Faces: \`blank\` is the default and usually the funniest. Change it once per shot.
- Numbers, dates and quotations must be true. Jokes go at the decision-makers, never at victims or at any people as a group.
- The strip below the captions draws its own ground, props and a passer-by; leave it alone. The camera eases out rather than cut a labelled prop in half, but keep signs near x 30..65 anyway.
- Keep feet at y 60..64 and labels at y 8..30, x 10..88.
- Moods drive the music: deadpan (oompah), busy, pompous, triumphant, doom, awkward (almost nothing), silence.
- \`transition\`: cut nearly always.`,
  scenes, moods: MOODS, music, overlay: paper,
  captions: { font: "MaliB", size: 80, color: (t) => t.ink!, active: (t) => t.ink!, edge: (t) => t.paper!, box: (t) => t.yellow!, wobble: 0.02 },
  transitions: { cut, whip: whip(0.22), push: push(0.28, "slide"), page: pageDrop("paper", 0.35, "paper"), fade: fade(0.3), iris: iris("ink", 0.6), smash: slam(0.18, "thud") },
  defaultTransitions: ["cut", "cut", "cut", "whip", "cut", "page"],
  thumbnail: [["face", 0.85], ["bio", 0.7], ["versus", 0.6], ["armies", 0.3], ["stage", 0.7]],
};
