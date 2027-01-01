import { z } from "zod";
import { saved, type G } from "../../engine/canvas.ts";
import type { Feel, ItemState } from "../../engine/acting.ts";
import { hash, lerp, noise, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import { HUMAN, solve } from "../../engine/rig.ts";
import { num, one } from "../../engine/schema.ts";
import type { Theme } from "../../engine/style.ts";
import { blob, brush, lit, tone } from "./pen.ts";

export const OUTFITS = ["coat", "suit", "dress", "nightgown", "uniform", "robe", "work-clothes", "raincoat", "shroud"] as const;
export const HATS = ["none", "brimmed", "cap", "top-hat", "hood", "bonnet", "helmet", "sou-wester"] as const;
export const HAIR = ["short", "long", "bun", "bald", "curly", "plaits", "wild"] as const;
export const HELD = ["none", "lantern", "candle", "torch", "knife", "axe", "book", "key", "letter", "umbrella", "suitcase", "phone", "shovel", "rope", "cane", "bell"] as const;
export const personLook = {
  outfit: one(OUTFITS, "coat"), hat: one(HATS, "none"), hair: one(HAIR, "short"), holding: one(HELD, "none"),
  build: one(["thin", "average", "stout"], "average"), age: one(["adult", "old"], "adult"), beard: z.boolean().default(false), shade: num(0, 1, 0.12),
};
export interface PersonLook { outfit: (typeof OUTFITS)[number]; hat: (typeof HATS)[number]; hair: (typeof HAIR)[number]; holding: (typeof HELD)[number]; build: "thin" | "average" | "stout"; age: "adult" | "old"; beard: boolean; shade: number }

/** Head front, three-quarter or back view. Origin is the head centre, R its radius. */
export const drawFace = (g: G, R: number, look: PersonLook, feel: Feel, dir: ItemState["dir"], o: { t: number; b: number; th: Theme; seed: number; talk?: number }) => {
  const { t, b, th, seed } = o, ink = tone(th, 0.02), skin = tone(th, 0.88), hair = look.age === "old" ? tone(th, 0.6) : ink, turn = dir === "viewer" ? 0 : 1, back = dir === "away", r = rng("hair", seed);
  const longHair = look.hair === "long" || look.hair === "wild";
  if (longHair) blob(g, spline([[-R * 1.1, -R * 0.4], [0, -R * 1.25], [R * (turn ? 0.75 : 1.1), -R * 0.4], [R * (turn ? 0.1 : 1.2), R * 1.6], [-R * 0.5, R * 2.1], [-R * 1.35, R * 1.7]], true), { fill: hair, seed, b });
  if (longHair) for (let i = 0; i < 9; i++) { const u = i / 8 - 0.5, x = u * R * 2.1; brush(g, spline([[x * 0.5, -R * 0.95], [x * 0.95, -R * 0.2], [x * 1.02 + noise(i, seed) * R * 0.2, R * (1.45 - Math.abs(u) * 0.5)]]), { w: R * (look.age === "old" ? 0.07 : 0.05), color: look.age === "old" ? tone(th, i % 2 ? 0.34 : 0.76) : tone(th, 0.24), seed: seed + i, b, from: 0.3, to: 0.1 }); }
  if (!back) {
    blob(g, spline([[-R * 0.72, -R * 0.55], [0, -R * 0.98], [R * 0.78, -R * 0.5], [R * (0.76 + turn * 0.04), R * 0.2], [R * 0.4 + turn * R * 0.16, R * 0.98], [-R * 0.28 + turn * R * 0.2, R * 1.04], [-R * 0.7, R * 0.35]], true), { fill: skin, seed: seed + 1, b, rough: 0.8 });
    if (turn) blob(g, spline([[R * 0.66, -R * 0.12], [R * 1.12, R * 0.26], [R * 0.7, R * 0.36]], true), { fill: skin, seed: seed + 2, b, rough: 0.5 });
    // the unlit side of the face
    blob(g, spline([[-R * 0.74, -R * 0.5], [-R * 0.34, -R * 0.55], [-R * 0.24 + turn * R * 0.06, R * 0.1], [-R * 0.22, R * 0.98], [-R * 0.62, R * 0.6]], true), { fill: tone(th, 0.5), seed: seed + 3, b, rough: 0.8 });
    const cx = turn * R * 0.26, gap = R * (turn ? 0.29 : 0.36), ey = -R * 0.06, wide = feel === "scared" || feel === "shocked" ? 1.55 : feel === "tired" || feel === "suspicious" ? 0.55 : 1, blink = noise(t * 1.1, seed) > 0.8 ? 0.1 : 1;
    for (const s of [-1, 1]) {
      const x = cx + s * gap, brow = { blank: 0, happy: -0.05, sad: -0.28, angry: 0.34, scared: -0.34, smug: s * 0.2, shocked: -0.1, tired: -0.12, suspicious: 0.22, dead: 0 }[feel];
      if (feel === "dead") { for (const q of [-1, 1]) brush(g, [[x - R * 0.12, ey - q * R * 0.12], [x + R * 0.12, ey + q * R * 0.12]], { w: R * 0.08, color: ink, seed: 3, b, from: 0.8, to: 0.8 }); continue; }
      blob(g, ellipse(x, ey + R * 0.05, R * 0.23, R * 0.21, 14), { fill: tone(th, 0.62), seed: 30 + s, b, rough: 0.6 });
      if (wide > 1) blob(g, ellipse(x, ey, R * 0.17, R * 0.2 * blink, 14), { fill: tone(th, 1), seed: 20 + s, b, rough: 0.4 });
      blob(g, ellipse(x + turn * R * 0.03, ey, R * (wide > 1 ? 0.055 : 0.085), R * 0.12 * (wide > 1 ? 0.55 : wide) * blink, 10), { fill: ink, seed: 10 + s, b, rough: 0.2 });
      const by = ey - R * (0.3 + (wide > 1 ? 0.1 : 0)); brush(g, [[x - R * 0.19, by + s * brow * R * 0.45], [x + R * 0.19, by - s * brow * R * 0.45]], { w: R * 0.1, color: hair === ink ? ink : tone(th, 0.35), seed: 4 + s, b, from: 0.7, to: 0.5 });
    }
    brush(g, turn ? [[cx + R * 0.4, R * 0.05], [cx + R * 0.62, R * 0.32], [cx + R * 0.38, R * 0.36]] : [[cx + R * 0.02, R * 0.02], [cx + R * 0.1, R * 0.34], [cx - R * 0.06, R * 0.36]], { w: R * 0.06, color: tone(th, 0.3), seed: 6, b });
    const my = R * 0.63, mx = cx + turn * R * 0.08, w = R * 0.25, talk = o.talk ?? 0;
    const curve = { blank: 0, happy: 0.14, sad: -0.13, angry: -0.1, scared: -0.05, smug: 0.08, shocked: 0, tired: -0.04, suspicious: -0.02, dead: -0.03 }[feel] * R;
    if (feel === "shocked" || feel === "scared" || talk > 0.15) blob(g, ellipse(mx, my, w * (0.45 + talk * 0.2), R * (feel === "shocked" ? 0.2 : 0.09) + talk * R * 0.13, 16), { fill: ink, seed: 7, b, rough: 0.5 });
    else brush(g, spline([[mx - w, my - curve], [mx, my + curve * 0.7], [mx + w, my - curve]]), { w: R * 0.075, color: ink, seed: 7, b, from: 0.5, to: 0.5 });
    if (look.age === "old") for (const s of [-1, 1]) { brush(g, [[cx + s * R * 0.24, R * 0.32], [cx + s * R * 0.38, R * 0.6]], { w: R * 0.04, color: tone(th, 0.35), seed: 8, b }); brush(g, [[cx + s * R * 0.1, -R * 0.5], [cx + s * R * 0.34, -R * 0.52]], { w: R * 0.035, color: tone(th, 0.4), seed: 9, b }); }
    if (look.beard) blob(g, spline([[-R * 0.62, R * 0.32], [mx - w, my + R * 0.1], [mx, my + R * 0.2], [mx + w, my + R * 0.1], [R * 0.72, R * 0.28], [R * 0.5, R * 1.25], [cx * 0.6, R * 1.6], [-R * 0.45, R * 1.1]], true), { fill: hair, seed: 12, b });
  } else blob(g, ellipse(0, 0, R * 0.8, R), { fill: look.hair === "bald" ? tone(th, 0.6) : hair, seed, b });
  // hair on top
  if (look.hair !== "bald" && look.hat !== "hood") {
    const front = back ? R * 0.7 : -R * 0.5;
    blob(g, spline([[-R * 0.92, back ? R * 0.5 : R * 0.12], [-R * 0.95, -R * 0.6], [-R * 0.1, -R * 1.2], [R * 0.82, -R * 0.72], [R * 0.8, back ? R * 0.5 : -R * 0.22], [R * 0.4, front - R * 0.12], [-R * 0.3, front], [-R * 0.62, back ? R * 0.8 : R * 0.1]], true), { fill: hair, seed: seed + 5, b });
    if (look.hair === "bun") blob(g, ellipse(-R * 0.75, -R * 0.95, R * 0.42, R * 0.38, 20), { fill: hair, seed: 5, b });
    if (look.hair === "curly" || look.hair === "wild") for (let i = 0; i < 12; i++) { const a = Math.PI * (0.85 + (i / 11) * 1.25), k = look.hair === "wild" ? r.range(1.15, 1.7) : 1.02; if (look.hair === "wild") brush(g, [[Math.cos(a) * R * 0.8, Math.sin(a) * R * 0.8], [Math.cos(a + 0.2) * R * k, Math.sin(a + 0.2) * R * k]], { w: R * 0.25, color: hair, seed: i, b, from: 1, to: 0.1 }); else blob(g, ellipse(Math.cos(a) * R * k, Math.sin(a) * R * k, R * 0.27, R * 0.27, 14), { fill: hair, seed: i, b }); }
    if (look.hair === "plaits") for (const s of turn ? [-1] : [-1, 1]) for (let i = 0; i < 5; i++) blob(g, ellipse(s * R * (0.92 + i * 0.03), R * (0.3 + i * 0.32), R * 0.2, R * 0.2, 12), { fill: hair, seed: i, b });
  }
  const dark = tone(th, 0.07), band = th.accent!;
  switch (look.hat) {
    case "brimmed": blob(g, spline([[-R * 1.55, -R * 0.42], [-R * 0.7, -R * 0.75], [R * 0.7, -R * 0.75], [R * 1.6, -R * 0.36], [0, -R * 0.36]], true), { fill: dark, seed: 1, b }); blob(g, spline([[-R * 0.82, -R * 0.6], [-R * 0.66, -R * 1.5], [0, -R * 1.38], [R * 0.68, -R * 1.5], [R * 0.84, -R * 0.6]], true), { fill: dark, seed: 2, b }); brush(g, [[-R * 0.76, -R * 0.78], [R * 0.78, -R * 0.78]], { w: R * 0.15, color: band, seed: 3, b, from: 1, to: 1 }); break;
    case "cap": blob(g, spline([[-R * 0.98, -R * 0.35], [-R * 0.85, -R * 1.1], [R * 0.4, -R * 1.25], [R * 0.95, -R * 0.55]], true), { fill: dark, seed: 1, b }); brush(g, [[R * 0.2, -R * 0.5], [R * 1.45, -R * 0.36]], { w: R * 0.18, color: dark, seed: 2, b, from: 1 }); break;
    case "top-hat": blob(g, [[-R * 0.72, -R * 0.6], [-R * 0.8, -R * 2.1], [R * 0.82, -R * 2.1], [R * 0.72, -R * 0.6]], { fill: dark, seed: 1, b }); brush(g, [[-R * 1.35, -R * 0.58], [R * 1.35, -R * 0.58]], { w: R * 0.2, color: dark, seed: 2, b, from: 0.7, to: 0.7 }); brush(g, [[-R * 0.72, -R * 0.82], [R * 0.72, -R * 0.82]], { w: R * 0.2, color: band, seed: 3, b, from: 1, to: 1 }); break;
    case "hood": blob(g, [...spline([[-R * 1.05, R * 1.25], [-R * 1.35, -R * 0.2], [-R * 0.55, -R * 1.45], [R * 0.6, -R * 1.2], [R * 0.98, -R * 0.2]]), ...(back ? [[R * 0.8, R * 1.2] as P] : spline([[R * 0.8, -R * 0.25], [R * 0.3, -R * 0.72], [-R * 0.5, -R * 0.5], [-R * 0.62, R * 0.5], [-R * 0.25, R * 1.25]]))], { fill: dark, seed: 1, b }); break;
    case "bonnet": blob(g, spline([[-R * 1.15, R * 0.5], [-R * 1.2, -R * 0.8], [0, -R * 1.45], [R * 1.05, -R * 0.85], [R * 0.75, -R * 0.42], [-R * 0.2, -R * 0.62], [-R * 0.7, R * 0.5]], true), { fill: tone(th, 0.72), seed: 1, b }); break;
    case "helmet": blob(g, spline([[-R * 1.05, -R * 0.1], [-R * 0.9, -R * 1.1], [0, -R * 1.42], [R * 0.95, -R * 1.05], [R * 1.1, -R * 0.2], [0, -R * 0.42]], true), { fill: tone(th, 0.3), seed: 1, b }); break;
    case "sou-wester": blob(g, spline([[-R * 1.7, R * 0.25], [-R * 0.8, -R * 1.1], [0.1 * R, -R * 1.4], [R * 0.85, -R * 0.95], [R * 1.4, -R * 0.35], [0, -R * 0.42], [-R * 0.8, R * 0.1]], true), { fill: tone(th, 0.2), seed: 1, b }); break;
  }
};

export const drawHeld = (g: G, item: PersonLook["holding"], h: P, S: number, o: { t: number; b: number; th: Theme }) => {
  const { th, b, t } = o, ink = tone(th, 0.04), pale = tone(th, 0.8), [x, y] = h, sw = Math.sin(t * 2.2) * 0.12, u = S;
  saved(g, () => {
    g.translate(x, y);
    switch (item) {
      case "lantern": g.rotate(sw); brush(g, [[0, 0], [0, u * 0.05]], { w: u * 0.01, color: ink, b }); blob(g, [[-u * 0.035, u * 0.06], [u * 0.035, u * 0.06], [u * 0.045, u * 0.15], [-u * 0.045, u * 0.15]], { fill: th.lamp!, b, rough: 0.6 }); for (const q of [-0.035, 0, 0.035]) brush(g, [[q * u, u * 0.055], [q * u * 1.2, u * 0.155]], { w: u * 0.009, color: ink, b, from: 1, to: 1 }); blob(g, [[-u * 0.05, u * 0.062], [0, u * 0.032], [u * 0.05, u * 0.062]], { fill: ink, b, rough: 0.5 }); blob(g, [[-u * 0.052, u * 0.148], [u * 0.052, u * 0.148], [u * 0.052, u * 0.166], [-u * 0.052, u * 0.166]], { fill: ink, b, rough: 0.5 }); break;
      case "candle": blob(g, [[-u * 0.012, 0], [-u * 0.012, -u * 0.09], [u * 0.012, -u * 0.09], [u * 0.012, 0]], { fill: pale, b, rough: 0.5 }); blob(g, spline([[0, -u * 0.09], [-u * 0.014, -u * 0.112], [noise(t * 8, 1) * u * 0.008, -u * 0.15], [u * 0.014, -u * 0.112]], true), { fill: th.lamp!, b, rough: 0.5 }); break;
      case "torch": brush(g, [[-u * 0.03, 0], [u * 0.06, 0]], { w: u * 0.03, color: ink, b, from: 0.8, to: 1 }); blob(g, ellipse(u * 0.065, 0, u * 0.01, u * 0.02, 10), { fill: th.lamp!, b, rough: 0.4 }); break;
      case "knife": g.rotate(-0.5); blob(g, spline([[0, -u * 0.008], [u * 0.12, -u * 0.012], [u * 0.15, u * 0.012], [0, u * 0.012]], true), { fill: pale, b, rough: 0.5 }); break;
      case "axe": g.rotate(0.35); brush(g, [[0, u * 0.12], [0, -u * 0.24]], { w: u * 0.02, color: tone(th, 0.34), b, from: 1, to: 1 }); blob(g, spline([[0, -u * 0.25], [u * 0.07, -u * 0.28], [u * 0.085, -u * 0.17], [0, -u * 0.19]], true), { fill: pale, b, rough: 0.6 }); break;
      case "book": g.rotate(-0.15); blob(g, [[-u * 0.02, -u * 0.05], [u * 0.08, -u * 0.05], [u * 0.08, u * 0.05], [-u * 0.02, u * 0.05]], { fill: th.accent!, b, rough: 0.6 }); brush(g, [[u * 0.078, -u * 0.045], [u * 0.078, u * 0.045]], { w: u * 0.008, color: pale, b, from: 1, to: 1 }); break;
      case "key": g.strokeStyle = th.lamp!; g.lineWidth = u * 0.01; g.beginPath(); g.arc(0, u * 0.02, u * 0.02, 0, TAU); g.moveTo(0, u * 0.04); g.lineTo(0, u * 0.11); g.lineTo(u * 0.02, u * 0.11); g.moveTo(0, u * 0.09); g.lineTo(u * 0.018, u * 0.09); g.stroke(); break;
      case "letter": g.rotate(-0.2); blob(g, [[-u * 0.02, -u * 0.06], [u * 0.07, -u * 0.06], [u * 0.07, u * 0.05], [-u * 0.02, u * 0.05]], { fill: tone(th, 0.97), b, rough: 0.6 }); for (let i = 0; i < 4; i++) brush(g, [[0, -u * 0.035 + i * u * 0.02], [u * 0.05, -u * 0.035 + i * u * 0.02]], { w: u * 0.005, color: ink, b, seed: i }); break;
      case "umbrella": brush(g, [[0, u * 0.03], [0, -u * 0.42]], { w: u * 0.012, color: ink, b, from: 1, to: 1 }); blob(g, [...spline([[-u * 0.27, -u * 0.32], [-u * 0.16, -u * 0.44], [0, -u * 0.48], [u * 0.16, -u * 0.44], [u * 0.27, -u * 0.32]]), [u * 0.14, -u * 0.35], [0, -u * 0.32], [-u * 0.14, -u * 0.35]], { fill: tone(th, 0.08), b }); break;
      case "suitcase": blob(g, [[-u * 0.09, u * 0.03], [u * 0.09, u * 0.03], [u * 0.09, u * 0.16], [-u * 0.09, u * 0.16]], { fill: tone(th, 0.24), b }); brush(g, spline([[-u * 0.03, u * 0.035], [0, -u * 0.005], [u * 0.03, u * 0.035]]), { w: u * 0.012, color: ink, b, from: 1, to: 1 }); for (const q of [-0.05, 0.05]) brush(g, [[q * u, u * 0.03], [q * u, u * 0.16]], { w: u * 0.012, color: ink, b, from: 1, to: 1 }); break;
      case "phone": g.rotate(-0.2); blob(g, [[-u * 0.018, -u * 0.04], [u * 0.022, -u * 0.04], [u * 0.022, u * 0.035], [-u * 0.018, u * 0.035]], { fill: ink, b, rough: 0.4 }); blob(g, [[-u * 0.013, -u * 0.034], [u * 0.017, -u * 0.034], [u * 0.017, u * 0.028], [-u * 0.013, u * 0.028]], { fill: tone(th, 1), b, rough: 0.3 }); break;
      case "shovel": g.rotate(0.2); brush(g, [[0, -u * 0.18], [0, u * 0.26]], { w: u * 0.018, color: tone(th, 0.34), b, from: 1, to: 1 }); blob(g, spline([[-u * 0.045, u * 0.25], [u * 0.045, u * 0.25], [u * 0.04, u * 0.36], [0, u * 0.4], [-u * 0.04, u * 0.36]], true), { fill: tone(th, 0.6), b, rough: 0.6 }); break;
      case "rope": for (let i = 0; i < 3; i++) { g.strokeStyle = tone(th, 0.6); g.lineWidth = u * 0.012; g.beginPath(); g.ellipse(0, u * 0.05, u * (0.03 + i * 0.012), u * (0.06 + i * 0.01), 0.1 * i, 0, TAU); g.stroke(); } break;
      case "cane": brush(g, [[0, 0], [u * 0.02, u * 0.36]], { w: u * 0.016, color: ink, b, from: 1, to: 0.8 }); break;
      case "bell": g.rotate(sw * 3); blob(g, spline([[-u * 0.012, 0], [u * 0.012, 0], [u * 0.03, u * 0.05], [u * 0.045, u * 0.08], [-u * 0.045, u * 0.08], [-u * 0.03, u * 0.05]], true), { fill: th.lamp!, b, rough: 0.5 }); break;
    }
  });
};

const HOLD = { umbrella: [38, 128], candle: [34, 96], torch: [58, 86], lantern: [46, 74], letter: [30, 104], book: [30, 104], phone: [30, 118] } as Record<string, P>;
const bones = (look: PersonLook, st: Pick<ItemState, "from" | "pose" | "mix">, t: number, seed: number) => solve(st.from, st.pose, st.mix, t + (hash(seed) % 100) / 10, HUMAN, ["stand", "walk", "sneak", "run", "sit"].includes(st.pose) ? HOLD[look.holding] : undefined);
/** Where the face is, as parts of the height from the feet, facing right. */
export const personFace = (look: PersonLook, st: Pick<ItemState, "from" | "pose" | "mix">, t: number, seed: number) => { const [x, y] = bones(look, st, t, seed).head; return { x, y, w: 0.168, h: 0.182 }; };
/** Full figure, feet at 0,0, facing right (caller mirrors). S is standing height in pixels. Returns where light would come from if it is held. */
export const drawPerson = (g: G, look: PersonLook, st: Pick<ItemState, "from" | "pose" | "mix" | "feel" | "dir">, S: number, o: { t: number; b: number; th: Theme; seed: number; rim: string; side: number; talk?: number }): P => {
  const { t, b, th, seed } = o, k = bones(look, st, t, seed), U = (p: P): P => [p[0] * S, p[1] * S];
  const wide = { thin: 0.82, average: 1, stout: 1.42 }[look.build], front = st.dir === "viewer" || st.dir === "away", sh = (front ? 0.105 : 0.07) * wide * S, hipW = (front ? 0.075 : 0.062) * wide * S;
  const pale = look.outfit === "nightgown" || look.outfit === "shroud", cloth = tone(th, pale ? 0.8 : look.shade * 0.55), limb = tone(th, pale ? 0.72 : look.shade * 0.35), skin = tone(th, 0.86);
  const hip = U(k.hip), chest = U(k.chest), head = U(k.head), R = 0.07 * S, ax = Math.sin(k.lean), ay = -Math.cos(k.lean), nx = -ay, ny = ax; // body axis (up) and its normal (forward)
  const hem = { coat: 0.25, suit: 0.02, dress: 0.38, nightgown: 0.42, uniform: 0.07, robe: 0.44, "work-clothes": 0.01, raincoat: 0.3, shroud: 0.45 }[look.outfit] * S;
  const knee: P = [(k.kneeF[0] + k.kneeB[0]) * 0.5 * S, (k.kneeF[1] + k.kneeB[1]) * 0.5 * S], fx = [k.kneeF[0] * S, k.kneeB[0] * S];
  const armOf = (e: P, h: P, s: number): P[] => { const a: P = [chest[0] + (front ? s * sh * 0.86 : 0) - ax * S * 0.02, chest[1] + S * 0.03]; const m = front && s < 0 ? -1 : 1; void m; return spline([a, [a[0] + (e[0] - k.chest[0]) * S, a[1] + (e[1] - k.chest[1]) * S], [a[0] + (h[0] - k.chest[0]) * S, a[1] + (h[1] - k.chest[1]) * S]], false, 6); };
  const aw = 0.058 * S * (0.9 + wide * 0.12), lw = 0.07 * S * (0.85 + wide * 0.18);
  const armB = armOf(k.elbowB, k.handB, -1), armF = armOf(k.elbowF, k.handF, 1), hand = armF[armF.length - 1]!, handB = armB[armB.length - 1]!;
  const arm = (q: G, p: P[], c: string, s: number) => { brush(q, p, { w: aw, color: c, seed: s, b, from: 1.05, to: 0.75 }); const e = p[p.length - 1]!; blob(q, ellipse(e[0], e[1], S * 0.021, S * 0.024, 12), { fill: skin, seed: s, b, rough: 0.5 }); };
  const leg = (q: G, kn: P, ft: P, s: number, off: number) => { const a: P = [hip[0] + off, hip[1]]; brush(q, spline([a, [kn[0] * S + off, kn[1] * S], [ft[0] * S + off, ft[1] * S]], false, 6), { w: lw, color: limb, seed: s, b, from: 1.15, to: 0.6 }); const d = Math.atan2(ft[1] - kn[1], ft[0] - kn[0]) - Math.PI / 2, fxx = ft[0] * S + off, fy = ft[1] * S; brush(q, [[fxx - S * 0.02, fy - S * 0.008], [fxx + Math.cos(d) * S * 0.075, fy + Math.sin(d) * S * 0.075 - S * 0.006]], { w: S * 0.034, color: tone(th, 0.02), seed: s, b, from: 1, to: 0.7 }); };
  const ext = S * 0.62;
  lit(g, { x: -ext, y: -S * 1.32, w: ext * 2, h: S * 1.32 + 24 }, { rim: o.rim, side: o.side, width: Math.max(2, S * 0.005) }, (q) => {
    arm(q, armB, limb, 1);
    const bent = (knee[1] - hip[1]) / S < 0.16;
    if (bent || (look.outfit !== "robe" && look.outfit !== "shroud")) { leg(q, k.kneeB, k.footB, 2, front ? -hipW * 0.5 : 0); leg(q, k.kneeF, k.footF, 3, front ? hipW * 0.5 : 0); }
    // torso with skirt that follows the knees
    const swing = noise(t * 1.1, seed) * S * 0.012, hd: P = [lerp(hip[0], knee[0], Math.min(1, hem / (0.24 * S)) * 0.9), 0], hy = Math.min(-2, hip[1] + hem * Math.max(0.15, Math.min(1, (knee[1] - hip[1]) / (0.2 * S)))), flare = hipW * (1 + (hem / S) * (look.outfit === "dress" || look.outfit === "nightgown" ? 2.6 : 1.5)), lo = Math.min(...fx, hd[0]) - flare * 0.5, hi = Math.max(...fx, hd[0]) + flare * 0.5, bigHem = hem > 0.1 * S;
    const L: P = bigHem ? [Math.min(hd[0] - flare, lo) - swing, hy] : [hip[0] - nx * hipW, hip[1] - ny * hipW + hem], Rr: P = bigHem ? [Math.max(hd[0] + flare, hi) - swing, hy] : [hip[0] + nx * hipW, hip[1] + ny * hipW + hem];
    blob(q, spline([[chest[0] + ax * S * 0.04, chest[1] + ay * S * 0.04], [chest[0] - nx * sh, chest[1] - ny * sh + S * 0.015], [lerp(chest[0], hip[0], 0.6) - nx * hipW * 0.95, lerp(chest[1], hip[1], 0.6) - ny * hipW * 0.95], L, [(L[0] + Rr[0]) / 2, Math.max(L[1], Rr[1]) + S * 0.006], Rr, [lerp(chest[0], hip[0], 0.6) + nx * hipW * 1.1, lerp(chest[1], hip[1], 0.6) + ny * hipW * 1.1], [chest[0] + nx * sh, chest[1] + ny * sh + S * 0.015]], true), { fill: cloth, seed: 4, b });
    brush(q, [chest, head], { w: S * 0.05, color: st.dir === "away" ? tone(th, 0.4) : skin, seed: 5, b, from: 1, to: 1 });
    saved(q, () => { q.translate(head[0], head[1]); q.rotate(k.headTilt); drawFace(q, R, look, st.feel, st.dir, o); });
  }, (q) => {
    const line = tone(th, pale ? 0.35 : 0.5), at = (u: number, f: number): P => [lerp(chest[0], hip[0], u) + nx * sh * f, lerp(chest[1], hip[1], u) + ny * sh * f];
    if (st.dir !== "away") {
      if (look.outfit === "suit" || look.outfit === "uniform") { blob(q, [at(0.02, 0.05), at(0.02, 0.62), at(0.5, 0.42)], { fill: tone(th, 0.85), seed: 6, b, rough: 0.5 }); brush(q, [at(0.05, 0.36), at(0.44, 0.4)], { w: S * 0.016, color: th.accent!, seed: 7, b, from: 0.6, to: 1 }); }
      else if (look.outfit === "coat" || look.outfit === "raincoat") { brush(q, [at(0.04, 0.4), at(1.1, 0.36)], { w: S * 0.007, color: line, seed: 6, b }); for (const u of [0.3, 0.55, 0.8]) blob(q, ellipse(...at(u, 0.16), S * 0.006, S * 0.006, 8), { fill: line, seed: 7, b, rough: 0.3 }); }
      else if (look.outfit === "work-clothes") for (const f of [-0.1, 0.55]) brush(q, [at(0, f), at(0.95, f)], { w: S * 0.014, color: line, seed: 8, b, from: 1, to: 1 });
      else if ((knee[1] - hip[1]) / S > 0.16 && Math.abs(k.lean) < 0.6) if (look.outfit === "nightgown" || look.outfit === "shroud" || look.outfit === "dress" || look.outfit === "robe") for (let i = 0; i < 4; i++) brush(q, [at(0.75 + i * 0.05, -0.5 + i * 0.35), [at(1, -0.5 + i * 0.35)[0] + (i - 1.5) * hem * 0.12, Math.min(-4, hip[1] + hem * 0.86)]], { w: S * 0.007, color: line, seed: 9 + i, b });
    }
    arm(q, armF, tone(th, pale ? 0.66 : look.shade * 0.45 + 0.03), 9);
    // forearm edge so it reads against the coat
    brush(q, armF.map(([x, y]): P => [x + o.side * aw * 0.36, y - aw * 0.18]), { w: Math.max(2, S * 0.006), color: o.rim, seed: 3, b });
    if (look.holding !== "none") drawHeld(q, look.holding, hand, S, o);
  });
  void handB;
  return hand;
};
