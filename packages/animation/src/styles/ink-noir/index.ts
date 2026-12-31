import { bleed, cut, dip, fade, flash, iris } from "../../engine/transitions.ts";
import type { StyleDef } from "../../engine/style.ts";
import { music } from "./music.ts";
import { paperOverlay } from "./pen.ts";
import { MOODS, scenes } from "./scenes.ts";

export const inkNoir: StyleDef = {
  id: "ink-noir", name: "Ink Noir",
  description: "Hand-inked 2D horror: black brush shapes with a thin lit edge, washes on grained paper, a boiling line, parallax sets and pools of light. Two or three tones plus one accent.",
  theme: { ink: "#0b0a0e", wash: "#5a6874", paper: "#e2d6bc", accent: "#b3202a", lamp: "#e8b04a" },
  themeHelp: "ink, wash (the middle tone; tints every set), paper, accent, lamp",
  guide: `## Directing this style
- Dread comes from what is held back. Let a shot sit almost still, then move one thing on one word.
- Build most of the story from \`stage\`, with a different place, light, framing and blocking each time. Use the wheel, reveal, stat-change, closeup, written, passage and shadow-play as punctuation, each at most once or twice.
- Decide the light first. \`candle\`, \`lamp\` or \`torch\` \`on\` an actor's id carries the light with them; what is outside it is hidden, so walk things into it. \`eyes-only\` leaves almost nothing but \`eyes\` actors.
- Keep the creature small, far away or half seen until the turn. Repeat exactly the same Creature object in every shot it appears in (anything you leave out is derived from its name, so the name alone is enough to keep it consistent).
- Keep each person's look identical from shot to shot; they are recognised by outfit, hat and hair.
- Draw what the story needs and the prop list lacks with \`sketches\`: a few filled shapes read better than many lines.
- Colour is rare: accent red only for what matters.
- Moods drive the music: calm, uneasy, dread (heartbeat), panic (pulse), sorrow, silence. Drop to silence just before a scare.
- The strip below the captions dresses itself (mist, and candles, briars, graves or water, chosen per video). Place nothing you need there.
- Lettering on props is kept whole: the camera eases out or across rather than cut it. Leave room anyway: signs and labelled buildings belong near x 30..65.
- Never ask for strobing. Lightning strikes closer than half a second are merged into one.
- \`transition\`: cut most of the time; bleed for a change of place; blackout for lost time; smash (a short soft swell of light) for a shock; iris for old-story chapters.`,
  scenes, moods: MOODS, music, overlay: paperOverlay,
  captions: { font: "GrenzeX", size: 86, color: (t) => t.paper!, active: () => "#ffffff", edge: (t) => t.ink!, box: (t) => t.accent!, wobble: 0.012 },
  transitions: { cut, bleed: bleed("ink", 0.8, "whoosh"), fade: fade(0.6), blackout: dip("ink", 0.8), iris: iris("ink", 0.9), smash: flash("paper", 0.36, "boom") },
  defaultTransitions: ["cut", "cut", "bleed", "cut", "blackout", "fade"],
  thumbnail: [["reveal", 0.8], ["roulette", 0.95], ["closeup", 0.8], ["stage", 0.6]],
};
