import { bleed, cut, dip, fade, flash, iris, push, whip } from "../../engine/transitions.ts";
import type { StyleDef } from "../../engine/style.ts";
import { paperOverlay } from "./pen.ts";
import { MOODS, scenes } from "./scenes.ts";
import { inkCast } from "./direct.ts";

export const inkNoir: StyleDef = {
  id: "ink-noir", name: "Ink Noir",
  description: "Hand-inked 2D horror: black brush shapes with a thin lit edge, washes on grained paper, a boiling line, parallax sets and pools of light. Two or three tones plus one accent.",
  theme: { ink: "#0b0a0e", wash: "#5a6874", paper: "#e2d6bc", accent: "#b3202a", lamp: "#e8b04a" },
  themeHelp: "ink, wash (the middle tone; tints every set), paper, accent, lamp",
  guide: `## Directing this style
- Keep it moving: something new to see every 1.5 to 2 seconds. Sentences are short, and a sentence over 3 seconds wants two or three pictures: use \`shots\` in \`stage\`, each starting on a quoted word. What you leave quiet is filled for you with closer angles, weather, flicker and things in the dark, but your own cuts tell the story better.
- In \`shots\`, vary \`frame\` (wide, medium, close, extreme, low, high) and aim it with \`on: id\`; change actors, light or place only when the story does. \`whip\` for a turn of the head, \`smash\` for a shock, \`push\` for running.
- Build, then hit. Place \`scares\` on the exact word: behind, lunge, grab, closer (lights out, nearer each time), chase, swarm, face, arrive. Two to four in an episode, a different kind each time, each after a beat that lets us expect something else. The music climbs into each by itself.
- End on \`ending\`, always: the creature fully seen and doing something to somebody. Never end on an empty room, a fade or a line of text alone.
- \`still: true\` switches the automatic cuts and movement off. Use it at most once, for the breath before the biggest scare.
- Build most of the story from \`stage\`, with a different place, light, framing and blocking each time. Use the wheel, reveal, stat-change, closeup, written, passage and shadow-play as punctuation, each at most once or twice.
- Decide the light first. \`candle\`, \`lamp\` or \`torch\` \`on\` an actor's id carries the light with them; what is outside it is hidden, so walk things into it. \`eyes-only\` leaves almost nothing but \`eyes\` actors.
- Glimpse the creature early (in the first 5 seconds), small, far away or half seen, and bring it nearer each time. Repeat exactly the same Creature object in every shot it appears in (anything you leave out is derived from its name, so the name alone is enough to keep it consistent).
- Keep each person's look identical from shot to shot; they are recognised by outfit, hat and hair.
- Draw what the story needs and the prop list lacks with \`sketches\`: a few filled shapes read better than many lines.
- Colour is rare: accent red only for what matters.
- Moods drive the music: calm, uneasy, dread (heartbeat), panic (pulse), sorrow, silence. Drop to silence just before a scare.
- The strip below the captions dresses itself (mist, and often ground, boards, candles, papers, roots, railings, water or nothing, by place and episode). Place nothing you need there.
- Lettering on props is kept whole: the camera eases out or across rather than cut it. Leave room anyway: signs and labelled buildings belong near x 30..65.
- Lettering and speech never cover a face: they move aside or shrink, and you are told when there is no room. Somebody who vanishes or walks out on a quoted word is gone by the end of it. A person who travels in or on something \`rides\` its id and is not given moves of their own.
- Never ask for strobing. Lightning strikes closer than half a second are merged into one.
- \`transition\`: cut most of the time; bleed for a change of place; blackout for lost time; smash (a short soft swell of light) for a shock; iris for old-story chapters.`,
  scenes, moods: MOODS, cast: inkCast, score: { palette: "dark", room: 0.3, moods: { uneasy: ["tension", 0.4], calm: ["curious", 0.3], dread: ["dread", 0.55], panic: ["chase", 0.85], sorrow: ["sad", 0.4], silence: ["none", 0] } }, overlay: paperOverlay,
  captions: { font: "GrenzeX", size: 86, color: (t) => t.paper!, active: () => "#ffffff", edge: (t) => t.ink!, box: (t) => t.accent!, wobble: 0.012 },
  transitions: { cut, bleed: bleed("ink", 0.55, "whoosh"), fade: fade(0.4), blackout: dip("ink", 0.5), iris: iris("ink", 0.65), whip: whip(0.22), push: push(0.3, "whoosh"), smash: flash("paper", 0.36, "boom") },
  defaultTransitions: ["cut", "cut", "bleed", "cut", "whip", "cut", "blackout"],
  thumbnail: [["reveal", 0.8], ["roulette", 0.95], ["closeup", 0.8], ["stage", 0.6]],
};
