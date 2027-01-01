import { cut, fade, iris, pageDrop, push, slam, whip } from "../../engine/transitions.ts";
import type { StyleDef } from "../../engine/style.ts";
import { paper } from "./pen.ts";
import { MOODS, scenes } from "./scenes.ts";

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
  scenes, moods: MOODS, score: { palette: "comic", room: 0.12, moods: { deadpan: ["playful", 0.45], busy: ["driving", 0.7], pompous: ["triumph", 0.55], doom: ["dread", 0.6], awkward: ["sneaky", 0.3], triumphant: ["triumph", 0.85], silence: ["none", 0] } }, overlay: paper,
  captions: { font: "MaliB", size: 80, color: (t) => t.ink!, active: (t) => t.ink!, edge: (t) => t.paper!, box: (t) => t.yellow!, wobble: 0.02 },
  transitions: { cut, whip: whip(0.22), push: push(0.28, "slide"), page: pageDrop("paper", 0.35, "paper"), fade: fade(0.3), iris: iris("ink", 0.6), smash: slam(0.18, "thud") },
  defaultTransitions: ["cut", "cut", "cut", "whip", "cut", "page"],
  thumbnail: [["face", 0.85], ["bio", 0.7], ["versus", 0.6], ["armies", 0.3], ["stage", 0.7]],
};
