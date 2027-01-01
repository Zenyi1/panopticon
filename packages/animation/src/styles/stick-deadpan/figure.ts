import { canvas, fit, font, saved, type G } from "../../engine/canvas.ts";
import type { Feel, ItemState } from "../../engine/acting.ts";
import { hash, noise, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, spline } from "../../engine/paths.ts";
import { PROPS, propOf } from "../../engine/props.ts";
import { solve, type PoseName, type Proportions } from "../../engine/rig.ts";
import { one, optOne } from "../../engine/schema.ts";
import type { Theme } from "../../engine/style.ts";
import { col, COLOURS, colourIn, lump, marker, shape, write } from "./pen.ts";

export const WEAR = ["nothing", "tunic", "robe", "toga", "dress", "coat", "suit", "uniform", "armour", "apron", "cape", "rags", "ruff", "lab-coat"] as const;
export const HATS = ["none", "crown", "laurel", "roman-helmet", "knight-helmet", "steel-helmet", "tricorn", "bicorne", "top-hat", "bowler", "straw-hat", "cap", "bonnet", "powdered-wig", "chef-hat", "mitre", "wizard-hat", "headscarf", "beret", "plague-mask", "halo", "bandage"] as const;
export const HAIR = ["none", "short", "long", "bun", "curly", "balding", "bob", "messy", "plaits", "bowl-cut"] as const;
export const FUZZ = ["none", "moustache", "grand-moustache", "beard", "long-beard", "goatee", "sideburns"] as const;
export const figureLook = { wear: one(WEAR, "nothing"), colour: one(COLOURS, "blue"), hat: one(HATS, "none"), hair: one(HAIR, "none"), hairColour: one(COLOURS, "brown"), fuzz: one(FUZZ, "none"), body: one(["stick", "round", "tall", "tiny"], "stick"), holding: optOne(PROPS) };
export interface Look { wear: (typeof WEAR)[number]; colour: string; hat: (typeof HATS)[number]; hair: (typeof HAIR)[number]; hairColour: string; fuzz: (typeof FUZZ)[number]; body: "stick" | "round" | "tall" | "tiny"; holding?: string }
const SHAPE: Record<Look["body"], Proportions> = {
  stick: { leg: 0.35, torso: 0.27, neck: 0.015, arm: 0.36, head: 0.165, shoulder: 0, hip: 0 }, round: { leg: 0.27, torso: 0.32, neck: 0, arm: 0.35, head: 0.165, shoulder: 0, hip: 0 },
  tall: { leg: 0.47, torso: 0.36, neck: 0.05, arm: 0.46, head: 0.14, shoulder: 0, hip: 0 }, tiny: { leg: 0.19, torso: 0.18, neck: 0, arm: 0.24, head: 0.17, shoulder: 0, hip: 0 },
};

/** Head at the origin with radius R: potato outline, two eyes that do not match, a mouth that rarely moves. */
export const drawHead = (g: G, R: number, look: Look, feel: Feel, dir: ItemState["dir"], o: { t: number; b: number; th: Theme; seed: number; talk?: boolean }) => {
  const { t, b, th, seed } = o, ink = th.ink!, r = rng("head", seed), turn = dir === "viewer" ? 0 : 1, back = dir === "away", hair = col(th, look.hairColour), w = Math.max(3.5, R * 0.085), M = (p: P[], s = 1, k = 1, c = ink) => marker(g, p.map(([x, y]): P => [x * R, y * R]), { color: c, w: w * k, seed: seed + s, b, wild: R / 90 }), S = (p: P[], fill: string | null, s = 1, line: string | null = ink) => shape(g, p.map(([x, y]): P => [x * R, y * R]), { fill, line, w, seed: seed + s, b, th, wild: R / 90 });
  if (look.hair === "long" || look.hair === "plaits") S(spline([[-1, -0.5], [0, -1.15], [0.9, -0.5], [turn ? 0.5 : 1.1, 1.2], [-0.2, 1.5], [-1.2, 1.4]], true), hair, 40);
  if (look.hat === "powdered-wig") S(spline([[-1.05, -0.7], [0, -1.35], [1, -0.7], [turn ? 0.4 : 1.35, 0.9], [0, 0.8], [-1.4, 1]], true), "#ffffff", 41);
  S(lump(0, 0, r.range(0.86, 1), r.range(0.92, 1.05), seed, 0.1), look.hat === "roman-helmet" || look.hat === "knight-helmet" ? "#ffffff" : "#ffffff", 2);
  if (!back) {
    const cx = turn * 0.3, gap = turn ? 0.27 : 0.36, ey = -0.12 + r.range(-0.05, 0.05), big = r.chance(0.5) ? 1 : -1, blink = noise(t * 0.8, seed) > 0.86;
    for (const s of [-1, 1]) {
      const x = cx + s * gap, y = ey + s * r.range(-0.03, 0.05), z = (s === big ? 0.125 : 0.085) * (feel === "shocked" || feel === "scared" ? 1.1 : 1);
      if (feel === "dead") { M([[x - 0.12, y - 0.12], [x + 0.12, y + 0.12]], 3); M([[x + 0.12, y - 0.12], [x - 0.12, y + 0.12]], 4); continue; }
      if (feel === "shocked" || feel === "scared") { S(ellipse(x, y, z * 2.3, z * 2.5, 14), "#ffffff", 5 + s); }
      if (blink && feel !== "shocked") M([[x - 0.1, y], [x + 0.1, y]], 5); else { g.fillStyle = ink; g.beginPath(); g.ellipse(x * R, y * R, z * R, z * R * (feel === "tired" || feel === "suspicious" || feel === "smug" ? 0.62 : 1.15), 0, 0, TAU); g.fill(); }
      if (feel === "tired" || feel === "suspicious" || feel === "smug") M([[x - 0.17, y - 0.11], [x + 0.17, y - 0.11]], 6 + s, 0.9);
      const br = { angry: 0.16, sad: -0.13, scared: -0.16, suspicious: s * 0.09, smug: s * -0.07 }[feel as string]; if (br !== undefined) M([[x - 0.18, y - 0.33 + s * br], [x + 0.18, y - 0.33 - s * br]], 8 + s, 1.1);
    }
    const mx = cx + 0.02, my = 0.47, q = { happy: 0.17, smug: 0.06, sad: -0.14, angry: -0.09, scared: -0.05 }[feel as string] ?? 0;
    if (look.fuzz === "beard" || look.fuzz === "long-beard") S(spline([[-0.72, 0.18], [mx - 0.34, 0.34], [mx + 0.34, 0.34], [0.84, 0.12], [0.62, look.fuzz === "long-beard" ? 1.7 : 1.05], [0.1, look.fuzz === "long-beard" ? 2.2 : 1.35], [-0.55, look.fuzz === "long-beard" ? 1.5 : 1]], true), hair, 12);
    if (look.fuzz === "goatee") S(spline([[mx - 0.15, 0.72], [mx + 0.18, 0.72], [mx + 0.03, 1.35]], true), hair, 12);
    if (look.fuzz === "sideburns") for (const s of [-1, 1]) if (!turn || s < 0) S([[s * 0.92, -0.3], [s * 0.62, -0.1], [s * 0.55, 0.6], [s * 0.86, 0.45]], hair, 13 + s);
    if (o.talk && Math.floor(t * 7) % 2 === 0) S(ellipse(mx, my, 0.2, 0.13, 12), ink, 9); else if (feel === "shocked") S(ellipse(mx, my + 0.05, 0.13, 0.2, 12), ink, 9); else M(spline([[mx - 0.24, my - q], [mx, my + q * 0.8], [mx + 0.24, my - q * (feel === "smug" ? 3 : 1)]]), 9, 1.1);
    if (look.fuzz === "moustache") S([[mx - 0.3, my - 0.08], [mx, my - 0.24], [mx + 0.3, my - 0.08], [mx, my - 0.12]], hair, 10); if (look.fuzz === "grand-moustache") for (const s of [-1, 1]) S(spline([[mx, my - 0.24], [mx + s * 0.4, my - 0.1], [mx + s * 0.78, my - 0.36], [mx + s * 0.62, my + 0.03], [mx + s * 0.2, my - 0.02]], true), hair, 10 + s);
  }
  if (look.hair !== "none" && look.hat !== "powdered-wig") {
    if (["short", "long", "bun", "plaits", "bob"].includes(look.hair)) S(spline([[-0.98, 0.05], [-0.86, -0.8], [0, -1.18], [0.88, -0.72], [0.86, -0.42], [0.1, -0.68], [-0.62, -0.4], [-0.78, 0.2]], true), hair, 14);
    if (look.hair === "bowl-cut" || look.hair === "bob") S(spline([[-1.08, look.hair === "bob" ? 0.7 : 0], [-0.95, -0.85], [0, -1.22], [0.95, -0.8], [1.02, -0.56], [-0.5, -0.6], [-0.62, look.hair === "bob" ? 0.75 : 0]], true), hair, 15);
    if (look.hair === "bun") S(ellipse(-0.5, -1.25, 0.36, 0.33, 14), hair, 16);
    if (look.hair === "curly") for (let i = 0; i < 9; i++) { const a = Math.PI * (0.98 + i * 0.13); S(ellipse(Math.cos(a) * 0.95, Math.sin(a) * 0.98, 0.27, 0.27, 10), hair, 17 + i); }
    if (look.hair === "messy") for (let i = 0; i < 11; i++) { const a = Math.PI * (1.02 + i * 0.095); M([[Math.cos(a) * 0.85, Math.sin(a) * 0.9], [Math.cos(a + r.range(-0.2, 0.2)) * r.range(1.2, 1.55), Math.sin(a) * r.range(1.2, 1.55)]], 18 + i, 1.5, hair); }
    if (look.hair === "balding") for (const s of [-1, 1]) for (let i = 0; i < 4; i++) M([[s * 0.86, -0.3 + i * 0.13], [s * 1.18, -0.42 + i * 0.16]], 19 + i, 1.4, hair);
    if (look.hair === "plaits") for (const s of [-1, 1]) if (!turn || s < 0) for (let i = 0; i < 4; i++) S(ellipse(s * 1.02, 0.4 + i * 0.36, 0.2, 0.22, 10), hair, 20 + i);
  }
  const Y = col(th, "yellow"), G2 = col(th, "grey"), B = col(th, "black"), Br = col(th, "brown"), Re = col(th, "red");
  switch (look.hat) {
    case "crown": S([[-0.72, -0.72], [-0.86, -1.5], [-0.4, -1.12], [0, -1.62], [0.38, -1.12], [0.84, -1.5], [0.72, -0.72]], Y, 21); break;
    case "laurel": for (let i = 0; i < 8; i++) { const a = Math.PI * (1.02 + i * 0.137); S(ellipse(Math.cos(a) * 1.02, Math.sin(a) * 0.9 - 0.04, 0.2, 0.1, 9).map(([x, y]): P => [x, y]), col(th, "green"), 22 + i); } break;
    case "roman-helmet": S(spline([[-1.05, 0.5], [-1.08, -0.6], [0, -1.24], [1.04, -0.62], [1.02, -0.36], [-0.55, -0.4], [-0.62, 0.55]], true), G2, 23); S([[-0.55, -1.14], [-0.8, -1.7], [0.75, -1.7], [0.5, -1.12]], Re, 24); break;
    case "knight-helmet": S(spline([[-1.05, 0.9], [-1.1, -0.5], [0, -1.28], [1.1, -0.5], [1.1, 0.9]], true), G2, 23); S([[-0.5 + turn * 0.3, -0.32], [0.62 + turn * 0.3, -0.32], [0.62 + turn * 0.3, 0.02], [-0.5 + turn * 0.3, 0.02]], B, 24); break;
    case "steel-helmet": S(spline([[-1.35, -0.36], [-0.85, -1.02], [0, -1.24], [0.85, -1], [1.35, -0.36], [0, -0.5]], true), col(th, "green"), 23); break;
    case "tricorn": S(spline([[-1.5, -0.95], [-0.6, -1.02], [0, -1.5], [0.6, -1.02], [1.5, -0.95], [0.7, -0.55], [-0.7, -0.55]], true), B, 23); break;
    case "bicorne": S(spline([[-1.6, -0.5], [-0.9, -1.2], [0, -1.62], [0.9, -1.2], [1.6, -0.5], [0, -0.72]], true), B, 23); S(ellipse(0.1, -1.05, 0.16, 0.16, 10), Re, 24); break;
    case "top-hat": S([[-0.68, -0.72], [-0.76, -2.05], [0.76, -2.05], [0.68, -0.72]], B, 23); M([[-1.25, -0.7], [1.25, -0.7]], 24, 2.6); M([[-0.68, -0.98], [0.68, -0.98]], 25, 2.4, Re); break;
    case "bowler": S(spline([[-0.8, -0.7], [-0.68, -1.4], [0, -1.6], [0.68, -1.4], [0.8, -0.7]], true), B, 23); M([[-1.2, -0.7], [1.2, -0.7]], 24, 2.2); break;
    case "straw-hat": S(spline([[-1.6, -0.6], [-0.6, -0.95], [-0.45, -1.45], [0.45, -1.45], [0.6, -0.95], [1.6, -0.6], [0, -0.48]], true), Y, 23); break;
    case "cap": S(spline([[-0.95, -0.45], [-0.8, -1.12], [0.35, -1.25], [0.92, -0.6]], true), G2, 23); M([[0.4, -0.58], [1.45, -0.46]], 24, 2.4); break;
    case "beret": S(spline([[-1.2, -0.75], [-0.3, -1.35], [0.8, -1.05], [0.8, -0.72]], true), Re, 23); M([[-0.2, -1.3], [-0.15, -1.52]], 24); break;
    case "bonnet": S(spline([[-1.2, 0.5], [-1.25, -0.6], [-0.2, -1.42], [0.75, -0.95], [0.2, -0.75], [-0.55, -0.2], [-0.6, 0.6]], true), col(th, "cream"), 23); break;
    case "headscarf": S(spline([[-1.15, 0.9], [-1.1, -0.6], [0, -1.22], [0.95, -0.62], [0.5, -0.62], [-0.45, -0.3], [-0.5, 0.95]], true), Re, 23); break;
    case "powdered-wig": S(spline([[-1, -0.3], [-0.85, -1.1], [0, -1.45], [0.9, -1], [0.85, -0.5], [0, -0.72], [-0.7, -0.3]], true), "#ffffff", 23); break;
    case "chef-hat": S(spline([[-0.7, -0.68], [-0.72, -1.2], [-1.05, -1.7], [-0.3, -2.1], [0.4, -2.1], [1.05, -1.65], [0.72, -1.2], [0.7, -0.68]], true), "#ffffff", 23); break;
    case "mitre": S([[-0.72, -0.68], [-0.92, -1.35], [0, -2.25], [0.92, -1.35], [0.72, -0.68]], col(th, "cream"), 23); M([[0, -0.75], [0, -1.9]], 24, 1.6, Y); break;
    case "wizard-hat": S([[-1.3, -0.58], [-0.5, -0.86], [0.2, -2.6], [0.62, -0.86], [1.3, -0.58]], col(th, "blue"), 23); break;
    case "plague-mask": S(spline([[-0.1, -0.35], [0.8, -0.25], [2, 0.5], [0.7, 0.45], [0, 0.5]], true), Br, 23); S(ellipse(0.35, -0.08, 0.2, 0.2, 12), "#ffffff", 24); M([[-1.25, -0.6], [1.15, -0.72]], 25, 2.6); S([[-0.7, -0.68], [-0.6, -1.35], [0.55, -1.4], [0.65, -0.74]], B, 26); break;
    case "halo": M(ellipse(0, -1.5, 0.75, 0.2, 24), 23, 1.4, Y); break;
    case "bandage": M([[-0.95, -0.5], [0.92, -0.3]], 23, 3, "#ffffff"); M([[-0.95, -0.62], [0.92, -0.42]], 24, 0.7); M([[-0.95, -0.36], [0.92, -0.17]], 25, 0.7); break;
  }
};

/** A prop in felt tip, `h` px tall, standing on y = 0. `set` opens doors, tilts and so on by a simple lean. */
const labelFit = (h: number) => ({ size: Math.min(60, h * 0.24), max: Math.max(120, h * 0.86) });
const signs = new Map<string, { w: number; h: number }>();
/** How large the lettering of a labelled thing of this height comes out. */
export const signBox = (label: string, h: number) => { const key = `${label}|${Math.round(h)}`; let b = signs.get(key); if (!b) { const o = labelFit(Math.round(h)), g = canvas(4, 4).g, f = fit(g, "MaliB", label, o.max, o.size * 3.36 + 2, o.size, 22, 1.12); g.font = font("MaliB", f.size); b = { w: Math.max(...f.lines.map((l) => g.measureText(l).width)) + 14, h: f.lines.length * f.lh }; if (signs.size > 300) signs.clear(); signs.set(key, b); } return b; };
export const drawThing = (g: G, name: string, h: number, o: { b: number; th: Theme; seed: number; label?: string; set?: number; w?: number }) => {
  const k = h / 100, { th, b, seed } = o;
  saved(g, () => {
    if (o.set) g.rotate(o.set * 0.35);
    propOf(name).parts.forEach((p, i) => p.lines.forEach((l, j) => { const q = l.map(([x, y]): P => [(x - 50) * k, (y - 100) * k]); if (p.tone === null) marker(g, q, { color: th.ink!, w: Math.max(3, o.w ?? 5.5), seed: seed + i * 5 + j, b, wild: 0.7 }); else shape(g, q, { fill: col(th, p.colour), th, seed: seed + i * 5 + j, b, w: o.w ?? 6.5, wild: 0.8 }); }));
    if (o.label) write(g, o.label, 0, name === "sign" ? -h * 0.72 : -h * 0.48, { ...labelFit(h), th, lines: 3 });
  });
};

export const drawFigure = (g: G, look: Look, st: { from: PoseName; pose: PoseName; mix: number; dir: ItemState["dir"]; flip: 1 | -1; feel: Feel; moving?: boolean }, h: number, o: { t: number; b: number; th: Theme; seed: number; talk?: boolean }) => {
  const { b, th, seed } = o, ink = th.ink!, prop = SHAPE[look.body], q = solve(st.from, st.pose, st.mix > 0.5 ? 1 : 0, o.t + (seed % 9), prop, look.holding && ["stand", "walk", "run"].includes(st.pose) ? [40, 100] : undefined), P1 = (p: P): P => [p[0] * h, p[1] * h], w = Math.max(5, h * 0.0125);
  const limb = (a: P, m: P, e: P, s: number) => marker(g, spline([P1(a), P1(m), P1(e)]), { color: ink, w, seed: seed + s, b }), foot = (f: P, s: number) => marker(g, [P1(f), [f[0] * h + h * 0.05, f[1] * h - 2]], { color: ink, w, seed: seed + s, b });
  const hop = st.moving ? Math.abs(Math.sin(o.t * 9)) * h * 0.02 : 0; g.save(); g.translate(0, -hop);
  const ch = P1(q.chest), hp = P1(q.hip), L = Math.hypot(hp[0] - ch[0], hp[1] - ch[1]) || 1, u: P = [(hp[0] - ch[0]) / L, (hp[1] - ch[1]) / L], n: P = [-u[1], u[0]], at = (d: number, s: number): P => [ch[0] + u[0] * d * L + n[0] * s * h, ch[1] + u[1] * d * L + n[1] * s * h], c = look.colour === "none" ? null : col(th, look.colour), fat = look.body === "round" ? 1.9 : 1, long = look.wear === "robe" || look.wear === "dress" || look.wear === "toga" || look.wear === "lab-coat", stand = Math.abs(q.footF[1] - q.footB[1]) < 0.1 && q.hip[1] < -0.14, hem = long && stand ? 1 + (prop.leg / prop.torso) * (look.wear === "toga" || look.wear === "lab-coat" ? 0.55 : 0.82) : 1.12;
  if (look.wear === "cape") shape(g, [at(0, 0.04), at(0, -0.05), at(1.9, 0.17), at(2, -0.02)].map((p): P => p), { fill: c, th, seed: seed + 50, b, w });
  limb(q.chest, q.elbowB, q.handB, 1); limb(q.hip, q.kneeB, q.footB, 2); limb(q.hip, q.kneeF, q.footF, 3); foot(q.footB, 4); foot(q.footF, 5);
  const torso = (top: number, bot: number, fill: string | null, s = 51) => shape(g, spline([at(-0.04, top), at(0.3, top * 1.12 * fat), at(hem, bot * fat), at(hem + 0.03, 0), at(hem, -bot * fat), at(0.3, -top * 1.12 * fat), at(-0.04, -top)], true, 5), { fill, th, seed: seed + s, b, w });
  switch (look.wear) {
    case "nothing": case "cape": if (look.body === "round") shape(g, lump((ch[0] + hp[0]) / 2, (ch[1] + hp[1]) / 2, h * 0.14, L * 0.62, seed, 0.06), { fill: "#ffffff", th, seed, b, w }); else marker(g, [ch, hp], { color: ink, w, seed, b }); break;
    case "tunic": case "coat": case "uniform": case "rags": torso(0.055, 0.085, c); break;
    case "robe": case "dress": torso(0.05, look.wear === "dress" ? 0.15 : 0.11, c); break;
    case "toga": torso(0.055, 0.105, "#ffffff"); marker(g, [at(0, 0.055), at(0.5, -0.03), at(1, -0.09)], { color: c ?? ink, w: w * 2, seed, b }); break;
    case "suit": torso(0.055, 0.075, col(th, "black")); shape(g, [at(0, 0.03), at(0, -0.03), at(0.55, 0)], { fill: "#ffffff", th, seed, b, w: w * 0.6 }); marker(g, [at(0.06, 0), at(0.42, 0)], { color: c ?? col(th, "red"), w: w * 1.5, seed, b }); break;
    case "armour": torso(0.06, 0.08, col(th, "grey")); marker(g, [at(0.45, 0.07 * fat), at(0.45, -0.07 * fat)], { color: ink, w: w * 0.6, seed, b }); break;
    case "apron": torso(0.05, 0.08, c); shape(g, [at(0.3, 0.04), at(0.3, -0.04), at(1.25, -0.06), at(1.25, 0.06)], { fill: "#ffffff", th, seed: seed + 3, b, w: w * 0.7 }); break;
    case "lab-coat": torso(0.055, 0.09, "#ffffff"); marker(g, [at(0, 0), at(hem, 0)], { color: ink, w: w * 0.6, seed, b }); break;
    case "ruff": torso(0.06, 0.1, c); shape(g, lump(ch[0], ch[1], h * 0.12, h * 0.035, seed + 8, 0.3), { fill: "#ffffff", th, seed: seed + 4, b, w: w * 0.7 }); break;
  }
  if (look.wear === "uniform") { marker(g, [at(0.8, 0.075 * fat), at(0.8, -0.075 * fat)], { color: ink, w: w * 1.2, seed, b }); for (const d of [0.2, 0.42, 0.62]) { g.fillStyle = col(th, "yellow"); g.beginPath(); g.arc(...at(d, 0), w * 0.9, 0, TAU); g.fill(); } }
  if (look.wear === "coat") marker(g, [at(0.05, 0), at(hem, -0.01)], { color: ink, w: w * 0.6, seed, b });
  if (look.wear === "rags") for (const [d, s] of [[0.4, 0.03], [0.8, -0.03]] as P[]) shape(g, [at(d, s), at(d, s - 0.03), at(d + 0.2, s - 0.03), at(d + 0.2, s)], { fill: col(th, "brown"), th, seed: seed + 5, b, w: w * 0.5 });
  saved(g, () => { g.translate(...P1(q.head)); g.rotate(q.headTilt); drawHead(g, prop.head * h * 0.98, look, st.feel, st.dir, { ...o, talk: o.talk }); });
  if (look.holding) { const [x, y] = P1(q.handF), s = Math.min(0.55, Math.max(0.17, propOf(look.holding).size)) * h; saved(g, () => { g.translate(x + h * 0.01, y + s * (GRIP[look.holding!] ?? (s > h * 0.4 ? 0.62 : 0.4))); drawThing(g, look.holding!, s, { b, th, seed: seed + 60, w: w * 0.8 }); }); }
  limb(q.chest, q.elbowF, q.handF, 6); g.restore();
};
/** Where along its height a thing is held: 0 at the bottom, 1 at the top. */
const GRIP: Record<string, number> = { umbrella: 0.1, sword: 0.12, axe: 0.25, flag: 0.3, lantern: 0.95, bucket: 0.95, suitcase: 0.95, bell: 0.95, balloon: 0.02, candle: 0.2, tulip: 0.2, knife: 0.2 };
/** Where the face is, as parts of the height `PERSON * scale` from the feet, facing right. */
export const figureFace = (look: Look, st: Pick<ItemState, "from" | "pose" | "mix">, t: number, seed: number) => { const p = SHAPE[look.body], [x, y] = solve(st.from, st.pose, st.mix > 0.5 ? 1 : 0, t + (seed % 9), p, look.holding && ["stand", "walk", "run"].includes(st.pose) ? [40, 100] : undefined).head; return { x, y, w: p.head * 2.06, h: p.head * 2.1 }; };
/** Tiny people for crowds: a head, a line and two legs. */
export const mini = (g: G, x: number, y: number, h: number, o: { color: string; t: number; seed: number; th: Theme; down?: number; arm?: boolean }) => saved(g, () => {
  const j = o.down ? 0 : Math.max(0, noise(o.t * 5, o.seed)) * h * 0.06; g.translate(x, y - j); if (o.down) g.rotate(o.down * (o.seed % 2 ? 1.5 : -1.5)); const w = Math.max(2.5, h * 0.04), s = noise(o.t * 3, o.seed) * h * 0.03;
  g.strokeStyle = o.th.ink!; g.lineWidth = w; g.lineCap = "round"; g.beginPath(); g.moveTo(-h * 0.11 + s, 0); g.lineTo(0, -h * 0.32); g.lineTo(h * 0.11 + s, 0); g.moveTo(0, -h * 0.32); g.lineTo(0, -h * 0.62); g.moveTo(-h * 0.17, -h * 0.4); g.lineTo(0, -h * 0.55); g.lineTo(h * 0.2, -h * (o.arm ? 0.75 : 0.42)); if (o.arm) { g.moveTo(h * 0.2, -h * 0.4); g.lineTo(h * 0.2, -h * 1.15); } g.stroke();
  colourIn(g, [[-h * 0.1, -h * 0.6], [h * 0.1, -h * 0.6], [h * 0.12, -h * 0.28], [-h * 0.12, -h * 0.28]], o.color, { th: o.th, seed: o.seed, off: 2 }); g.fillStyle = "#fff"; g.beginPath(); g.arc(0, -h * 0.77, h * 0.17, 0, TAU); g.fill(); g.stroke(); g.fillStyle = o.th.ink!; for (const e of [-1, 1]) { g.beginPath(); g.arc(h * (0.03 + e * 0.06), -h * 0.79, h * 0.022, 0, TAU); g.fill(); }
});
export const seedOf = (l: Look, s: number) => hash(l.hat, l.hair, l.wear, l.colour, l.fuzz, l.body, s) % 9999;
