import { z } from "zod";
import { FEELS, itemBase, lens, type Cam } from "../../engine/acting.ts";
import { canvas, fit, font, saved, trace, wrap, X, Y, H, W, type G } from "../../engine/canvas.ts";
import { alpha, clamp, ease, hash, lerp, mix, noise, ramp, rng, TAU, type P } from "../../engine/math.ts";
import { ellipse, partial, rect, spline } from "../../engine/paths.ts";
import { POSES, STRIDES } from "../../engine/rig.ts";
import { PROPS } from "../../engine/props.ts";
import { at, flag, list, named, num, one, optAt, optText, shotList, text } from "../../engine/schema.ts";
import { fixed } from "../../engine/cues.ts";
import { common, scene, type SceneCtx, type SceneDef, type Sfx, type Theme } from "../../engine/style.ts";
import { SFX } from "../../audio/sfx.ts";
import { CreatureSchema, HEADS, drawCreature, drawHead, resolve, type Creature } from "./creature.ts";
import { blob, boil, brush, hatch, tick, tone, wash } from "./pen.ts";
import { drawFace, drawPerson, personLook, type PersonLook } from "./person.ts";
import { drawForeground } from "./foreground.ts";
import { drawLight, drawPlace, drawWeather, PLACES, TIMES, WEATHER } from "./places.ts";
import { drawProp } from "./props.ts";
import { checkInk, drawStage, LightSchema, stageSchema, stageSounds, PERSON } from "./stage.ts";
import { direct } from "./direct.ts";
import { SCARES, scareSounds } from "./scares.ts";

export const MOODS = ["uneasy", "calm", "dread", "panic", "sorrow", "silence"] as const;
export const TRANSITIONS = ["cut", "bleed", "fade", "blackout", "iris", "smash", "whip", "push"] as const;
/** Ways to get from one picture to the next inside a beat. */
const CUTS = ["cut", "smash", "whip", "push", "blackout"] as const;
const base = common(MOODS, TRANSITIONS, SFX);
const still: Cam = { x: 50, y: 45, zoom: 1.02, tilt: 0, shake: 0 };
const mood = (c: SceneCtx<any>, rage: number, off = 0) => ({ t: tick(c.t) + off, b: boil(c.t), rage, moving: false, theme: c.theme });
/** One line of lettering with an ink edge. */
const label = (g: G, th: Theme, s: string, x: number, y: number, o: { size: number; max: number; font?: string; color?: string; align?: "center" | "left"; edge?: boolean; lines?: number }) => saved(g, () => {
  const f = fit(g, o.font ?? "GotischX", s, o.max, o.size * 1.1 * (o.lines ?? 1), o.size, 20, 1);
  g.textAlign = o.align ?? "center"; g.lineJoin = "round";
  f.lines.forEach((l, i) => { const yy = y + (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.33; if (o.edge !== false) { g.strokeStyle = tone(th, 0.02); g.lineWidth = f.size * 0.17; g.strokeText(l, x, yy); } g.fillStyle = o.color ?? tone(th, 0.97); g.fillText(l, x, yy); });
});

// ------------------------------------------------------------------ roulette
/** The wheel has stopped by two seconds, whatever the words do; the name is lettered when it is spoken. */
const landing = (c: { params: any; dur: number; cue: SceneCtx<any>["cue"] }) => Math.min(2, c.dur * 0.7, Math.max(0.6, c.cue(c.params.landAt))), naming = (c: Parameters<typeof landing>[0]) => clamp(c.cue(c.params.landAt), landing(c) + 0.1, landing(c) + 2);
const roulette = scene({
  id: "roulette",
  summary: "The wheel of monsters. Slices show each creature's face; it spins, slows, ticks and lands on `landOn`, whose name is then lettered underneath. It always stops within two seconds; its winner then lunges out of the wheel. Change wheel, place and entries every episode; land on the words that name it.",
  schema: z.strictObject({
    entries: list(CreatureSchema, 12, 4), landOn: text(40), landAt: at.default(0.68), turns: num(2, 9, 4), wheel: one(["carnival", "clock", "bone", "well", "tarot"], "carnival"),
    place: one(PLACES, "void"), heading: optText(40), angle: one(["front", "tilted", "low"], "front"), ...base,
  }).superRefine((v, c) => { if (!v.entries.some((e) => e.name.toLowerCase() === v.landOn.toLowerCase())) c.addIssue({ code: "custom", path: ["landOn"], message: `must be the name of one of the entries (${v.entries.map((e) => e.name).join(", ")})` }); }),
  examples: [{ entries: [{ name: "The Tollkeeper", body: "gaunt", head: "lantern" }, { name: "Mother Eel", body: "serpent" }, { name: "The Hollow Stag", body: "quadruped", head: "stag-skull", crown: "antlers" }, { name: "Miss Evergrey", body: "wraith" }, { name: "Applewife", body: "rooted" }, { name: "Hundred Hands", body: "centipede" }], landOn: "The Hollow Stag", landAt: 0.7, wheel: "bone", place: "forest", angle: "tilted" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), n = p.entries.length, k = p.entries.findIndex((e) => e.name.toLowerCase() === p.landOn.toLowerCase()), tl = landing(c), won = ramp(t, tl, 0.35), slice = TAU / n;
    drawPlace(c, { ...still, zoom: 1.05 + t * 0.006 }, p.place, "night", hash(p.place, seed), "behind");
    g.fillStyle = alpha(tone(th, 0), 0.42); g.fillRect(0, 0, W, H); drawForeground(c);
    const u = clamp(t / tl), spin = (1 - (1 - u) ** 3) * p.turns * TAU + slice * 0.32 * (u >= 1 ? Math.exp(-(t - tl) * 6) * Math.cos((t - tl) * 14) * 0.35 : 0), rot = -Math.PI / 2 - (k + 0.5) * slice - p.turns * TAU + spin;
    const R = p.heading ? 405 : 430, cx = W * 0.49, cy = H * (p.heading ? 0.362 : 0.345), ring = { carnival: 0.3, clock: 0.6, bone: 0.84, well: 0.34, tarot: 0.12 }[p.wheel], faces = c.memo("faces", () => { // the winner looks as it will later; the others must not look alike
      const isLand = (n: string) => n.toLowerCase() === p.landOn.toLowerCase(), used = new Set<string>(p.entries.filter((e) => isLand(e.name) || e.head).map((e) => resolve(e).head)), spare = HEADS.filter((h) => h !== "none" && !used.has(h)); let k = hash(seed) % 11;
      return p.entries.map((e) => { const r = resolve(e); if (isLand(e.name) || e.head) return r; const free = spare.filter((h) => !used.has(h)); if (!free.length) return r; const h = free[k++ % free.length]!; used.add(h); return resolve({ ...e, head: h }); });
    });
    saved(g, () => {
      const zoom = 1 + ease("smooth", won) * 0.07; g.translate(cx, cy); g.scale(zoom, zoom);
      if (p.angle === "tilted") g.transform(1, 0.05, -0.07, 0.96, 0, 0); if (p.angle === "low") g.transform(1.02, 0, 0, 0.88, 0, 18);
      g.shadowColor = "rgba(0,0,0,.7)"; g.shadowBlur = 60; g.shadowOffsetY = 26; blob(g, ellipse(0, 0, R + 46, R + 46, 60), { fill: tone(th, 0.04), seed, b }); g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0;
      blob(g, ellipse(0, 0, R + 34, R + 34, 60), { fill: tone(th, ring), seed: seed + 1, b });
      for (let i = 0; i < 24; i++) { // the rim tells the wheels apart
        const a = (i / 24) * TAU + (p.wheel === "clock" ? 0 : rot), x = Math.cos(a), y = Math.sin(a), q = R + 17;
        if (p.wheel === "carnival") { const on = (i + Math.floor(t * 6)) % 3 === 0 || won >= 1; blob(g, ellipse(x * q, y * q, 11, 11, 12), { fill: on ? th.lamp! : tone(th, 0.5), seed: i, b, rough: 0.5 }); }
        else if (p.wheel === "clock") brush(g, [[x * (q - 14), y * (q - 14)], [x * (q + 12), y * (q + 12)]], { w: i % 6 ? 6 : 15, color: tone(th, 0.03), seed: i, b, from: 1, to: 1 });
        else if (p.wheel === "bone") brush(g, [[x * (R + 6), y * (R + 6)], [Math.cos(a + 0.03) * (R + 88), Math.sin(a + 0.03) * (R + 88)]], { w: 26, color: tone(th, 0.84), seed: i, b, from: 1, to: 0.05 });
        else if (p.wheel === "well") blob(g, [[x * (R + 4) - y * 48, y * (R + 4) + x * 48], [x * (R + 62) - y * 54, y * (R + 62) + x * 54], [x * (R + 62) + y * 54, y * (R + 62) - x * 54], [x * (R + 4) + y * 48, y * (R + 4) - x * 48]], { fill: tone(th, 0.2 + (i % 3) * 0.07), seed: i, b });
        else brush(g, spline([[x * (R + 6), y * (R + 6)], [Math.cos(a + 0.06) * (R + 34), Math.sin(a + 0.06) * (R + 34)], [Math.cos(a + 0.13) * (R + 6), Math.sin(a + 0.13) * (R + 6)]]), { w: 7, color: th.lamp!, seed: i, b });
      }
      saved(g, () => {
        g.rotate(rot); const blur = 1 - u;
        for (let i = 0; i < n; i++) {
          const a0 = i * slice, mid = a0 + slice / 2, win = i === k && won > 0, arc = [[0, 0] as P, ...ellipse(0, 0, R, R, 14, a0, a0 + slice)];
          const col = win ? th.accent! : tone(th, i % 2 ? 0.2 : n % 2 && i === n - 1 ? 0.28 : 0.36);
          g.globalAlpha = 1; blob(g, arc, { fill: col, seed: i + seed, b, rough: 0.8 }); if (won > 0 && !win) { g.globalAlpha = won * 0.62; blob(g, arc, { fill: tone(th, 0.02), seed: i + seed, b, rough: 0.8 }); g.globalAlpha = 1; }
          saved(g, () => { g.rotate(mid); g.translate(R * 0.64, 0); g.rotate(Math.PI / 2); const f = faces[i]!, big = Math.min(76, R * 0.62 * Math.sin(slice / 2)) * (win ? 1 + 0.18 * ease("back", won) : 1); g.globalAlpha = won > 0 && !win ? 1 - won * 0.7 : 1 - blur * 0.25; g.translate(0, f.head === "stag-skull" || f.crown === "antlers" ? big * 0.45 : 0); const kx = f.crown === "antlers" ? 0.72 : f.crown === "none" ? 1 : 0.84; blob(g, ellipse(0, -big * 0.25, big * 1.32, big * 1.5, 30), { fill: tone(th, win ? 0.03 : i % 2 ? 0.44 : 0.13), seed: i, b }); drawHead(g, { ...f, head: f.head === "none" ? "round" : f.head, extras: [] }, big * kx, { ...mood(c, win ? won : 0.1), t: tick(t) + i }); });
        }
        for (let i = 0; i < n; i++) brush(g, [[0, 0], [Math.cos(i * slice) * R, Math.sin(i * slice) * R]], { w: 11, color: tone(th, 0.03), seed: i, b, from: 1, to: 1 });
      });
      blob(g, ellipse(0, 0, 62, 62, 30), { fill: tone(th, 0.04), seed: 3, b }); blob(g, ellipse(0, 0, 40, 40, 24), { fill: p.wheel === "clock" || p.wheel === "tarot" ? th.lamp! : tone(th, 0.8), seed: 4, b });
      // pointer flicks on every slice edge
      const phase = (((rot + Math.PI / 2) / slice) % 1 + 1) % 1, kick = u < 1 ? Math.max(0, 1 - phase * 5) * 0.32 * Math.min(1, (1 - u) * 6) : 0;
      saved(g, () => { g.translate(0, -R - 62); g.rotate(kick); blob(g, spline([[-34, -34], [34, -34], [26, 14], [0, 92], [-26, 14]], true), { fill: tone(th, 0.97), seed: 5, b }); blob(g, ellipse(0, -14, 13, 13, 14), { fill: th.accent!, seed: 6, b }); });
    });
    if (p.heading) label(g, th, p.heading, W * 0.48, H * 0.082, { size: 76, max: 800, font: "Gotisch" });
    // the winner leaves the wheel and comes at the viewer
    const out = ease("back", ramp(t, tl + 0.5, 0.45)), named = ramp(t, naming(c), 0.35); if (out > 0) saved(g, () => {
      const f = faces[k]!, tall = Math.min({ "stag-skull": 0.6, melted: 0.62, long: 0.78, lantern: 0.84 }[f.head as string] ?? 1, f.crown === "antlers" ? 0.66 : f.crown === "none" ? 1 : 0.84), /* between the heading and its name */ near = 1 + Math.min(0.3, (t - tl) * 0.07), R2 = 235 * tall * out * near; g.fillStyle = alpha(tone(th, 0), 0.5 * clamp(out)); g.fillRect(0, 0, W, H);
      g.translate(lerp(cx, W * 0.48, out), lerp(cy - R * 0.64, H * 0.34, out)); const q = g.createRadialGradient(0, 0, 30, 0, 0, 560); q.addColorStop(0, alpha(th.accent!, 0.85 * clamp(out))); q.addColorStop(0.6, alpha(th.accent!, 0.3 * clamp(out))); q.addColorStop(1, alpha(th.accent!, 0)); g.fillStyle = q; g.fillRect(-620, -620, 1240, 1240);
      g.translate(0, f.head === "stag-skull" || f.crown === "antlers" ? R2 * 0.5 : 0); g.rotate(noise(t * 1.3, 5) * 0.09); drawHead(g, { ...f, head: f.head === "none" ? "round" : f.head }, R2, mood(c, 0.3 + 0.7 * named, k));
    });
    if (named > 0) saved(g, () => { const e = ease("back", named), y = H * 0.598; g.translate(W * 0.48, y); g.scale(e, e); g.rotate(-0.015); blob(g, spline([[-460, -62], [0, -78], [450, -58], [470, 10], [440, 70], [0, 80], [-450, 66], [-474, 4]], true), { fill: tone(th, 0.02), seed: 8, b, rough: 3 }); label(g, th, p.entries[k]!.name, 0, 0, { size: 112, max: 820, color: tone(th, 1) }); });
  },
  sounds(c) {
    const n = c.params.entries.length, tl = landing(c), out: Sfx[] = [], N = Math.round(c.params.turns * n); let last = -1;
    for (let i = 1; i <= N; i++) { const at = tl * (1 - (1 - i / N) ** (1 / 3)); if (at - last > 0.045) { out.push({ at, id: "clack", gain: 0.5 + 0.4 * (at / tl) }); last = at; } }
    return [...out, { at: tl + 0.05, id: "boom" }, { at: tl + 0.5, id: "growl", gain: 0.6 }, { at: naming(c), id: "sting", gain: 0.6 }];
  },
});

// ------------------------------------------------------------------ stat bars
const BAR = ["ink", "candles", "tallies", "eyes", "vials"] as const;
const drawBar = (g: G, th: Theme, kind: (typeof BAR)[number], o: { label: string; v: number; x: number; y: number; w: number; h: number; t: number; b: number; hot: number; seed: number }) => {
  const { y, h, v, b, seed, t } = o, dark = tone(th, 0.03), pale = tone(th, 0.93), hot = o.hot > 0.5 ? th.accent! : pale;
  label(g, th, o.label, o.x, y, { size: h * 0.74, max: o.w * 0.33, align: "left", font: "GrenzeX", color: hot });
  const x = o.x + o.w * 0.37, w = o.w * 0.63, by = y, bh = h * 0.5, fr = clamp(v / 100, 0, 1.5);
  if (kind === "ink" || kind === "vials") {
    blob(g, rect(x - 7, by - bh / 2 - 7, w + 14, bh + 14), { fill: dark, seed, b, rough: 1.2 }); blob(g, rect(x, by - bh / 2, w, bh), { fill: tone(th, kind === "vials" ? 0.5 : 0.24), seed: seed + 1, b, rough: 0.8 });
    if (fr > 0.004) { const e = x + w * fr, wob = kind === "vials" ? Math.sin(t * 5) * 5 : 0; blob(g, [[x, by - bh / 2 + 3], [e + wob, by - bh / 2 + 3], [e + 12 * noise(t * 4, seed), by], [e - wob, by + bh / 2 - 3], [x, by + bh / 2 - 3]], { fill: o.hot > 0.5 || v > 85 ? th.accent! : pale, seed: seed + 2, b, rough: 2 }); if (fr > 1) for (let i = 0; i < 4; i++) brush(g, spline([[x + w, by], [x + w + 24, by - 40 + i * 26], [x + w + 50, by - 70 + i * 46]]), { w: 8, color: th.accent!, seed: i, b }); }
    for (let i = 1; i < 4; i++) brush(g, [[x + (w * i) / 4, by - bh / 2], [x + (w * i) / 4, by - bh / 2 + 14]], { w: 5, color: dark, seed: i, b, from: 1, to: 1 });
  } else {
    const n = 10, step = w / n;
    for (let i = 0; i < Math.max(n, Math.ceil(fr * n)); i++) {
      const on = clamp(fr * n - i), cx = x + step * (i + 0.5), red = i >= 10 || o.hot > 0.5;
      if (kind === "candles") { const ch = bh * 0.75; blob(g, rect(cx - 11, by + bh * 0.5 - ch, 22, ch), { fill: on > 0.5 ? pale : tone(th, 0.3), seed: i, b, rough: 0.8 }); if (on > 0.3) { const f = noise(t * 9 + i, seed) * 5, fy = by + bh * 0.5 - ch; blob(g, spline([[cx, fy], [cx - 9, fy - 12], [cx + f, fy - 34 * on], [cx + 9, fy - 12]], true), { fill: red ? th.accent! : th.lamp!, seed: i, b, rough: 0.6 }); } else brush(g, spline([[cx, by + bh * 0.5 - ch], [cx + 6, by - bh * 0.6], [cx - 4, by - bh * 0.95]]), { w: 4, color: tone(th, 0.4), seed: i, b }); }
      else if (kind === "tallies") { const slash = i % 5 === 4; if (on > 0) brush(g, partial(slash ? [[cx - step * 4.2, by + bh * 0.42], [cx - step * 0.4, by - bh * 0.42]] : [[cx, by - bh * 0.6], [cx + 3, by + bh * 0.6]], on), { w: 13, color: red ? th.accent! : pale, seed: i, b, from: 0.9, to: 0.5 }); else if (!slash) blob(g, ellipse(cx, by, 4, 4, 8), { fill: tone(th, 0.42), seed: i, b, rough: 0.4 }); }
      else { const q = step * 0.4, op = 0.08 + on * 0.62; blob(g, spline([[cx - q, by], [cx, by - q * op], [cx + q, by], [cx, by + q * op]], true), { fill: on > 0.1 ? pale : tone(th, 0.35), seed: i, b, rough: 0.7 }); if (on > 0.3) { blob(g, ellipse(cx + noise(t * 0.8, seed) * 7, by, q * 0.32, q * 0.32, 12), { fill: red ? th.accent! : dark, seed: i, b, rough: 0.3 }); } }
    }
  }
};
const Bar = named("Bar", z.strictObject({ label: text(22), value: num(0, 150, 50), at: optAt }));

/** Every bar is in by two and a half seconds; one spoken of later swells again on its word. */
const barAt = (c: Pick<SceneCtx<any>, "cue">, q: { at?: any }, i: number) => { const first = 0.6 + i * 0.35, said = q.at === undefined ? first : c.cue(q.at); return { at: Math.min(said, first), said }; };
const reveal = scene({
  id: "reveal",
  summary: "Meet the creature: its body, name and stat bars filling quickly, then swelling on the word that names them. Layouts: poster (creature above, bars below), looming (huge, leaning over the bars), specimen (drawing pinned to paper with bars as notes), tarot (a card).",
  schema: z.strictObject({ creature: CreatureSchema, epithet: optText(60), bars: list(Bar, 5), barStyle: one(BAR, "ink"), layout: one(["poster", "looming", "specimen", "tarot"], "poster"), place: one(PLACES, "void"), enter: one(["rise", "step-in", "unfold", "flash"], "rise"), rage: num(0, 1, 0.25), ...base }),
  examples: [{ creature: { name: "The Tollkeeper", body: "gaunt", head: "lantern", crown: "none", extras: ["chains"], limbLength: 1.5 }, epithet: "He only takes what you were about to use", bars: [{ label: "Hunger", value: 30, at: "hunger" }, { label: "Patience", value: 95, at: "patience" }, { label: "Mercy", value: 10, at: "mercy" }], barStyle: "candles", layout: "looming", place: "tunnel" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), cr = c.memo("cr", () => resolve(p.creature)), paper = p.layout === "specimen" || p.layout === "tarot", nb = p.bars.length;
    const e = ease("out", clamp(t / 0.9)), big = p.layout === "looming", wide = ["quadruped", "spider", "hulking", "serpent"].includes(cr.body);
    drawPlace(c, { ...still, zoom: 1.03 + t * 0.008 }, p.place, "night", hash(p.place, seed), "behind");
    const barTop = H * (0.632 - nb * 0.049), floor = nb ? barTop - H * (big ? -0.09 : 0.012) : H * 0.6, nameY = H * 0.112;
    if (paper) saved(g, () => {
      g.fillStyle = alpha(tone(th, 0), 0.6); g.fillRect(0, 0, W, H); g.translate(W * 0.49, H * 0.35); g.rotate(p.layout === "tarot" ? 0.012 : -0.018); g.scale(0.92 + 0.08 * e, 0.92 + 0.08 * e);
      const w = 900, h = H * 0.6; blob(g, rect(-w / 2 + 14, -h / 2 + 20, w, h), { fill: "#000000", seed: 1, rough: 2 }); saved(g, () => { trace(g, rect(-w / 2, -h / 2, w, h)); g.clip(); wash(g, -w / 2, -h / 2, w, h, tone(th, 0.95), tone(th, 0.82), seed, 0.06); });
      if (p.layout === "tarot") { for (const [i, ww] of [[24, 9], [44, 4]] as const) for (const s of [[[-w / 2 + i, -h / 2 + i], [w / 2 - i, -h / 2 + i]], [[-w / 2 + i, h / 2 - i], [w / 2 - i, h / 2 - i]], [[-w / 2 + i, -h / 2 + i], [-w / 2 + i, h / 2 - i]], [[w / 2 - i, -h / 2 + i], [w / 2 - i, h / 2 - i]]] as [P, P][]) brush(g, s, { w: ww, color: tone(th, 0.06), seed: i, b, from: 1, to: 1 }); for (let i = 0; i < 28; i++) { const a = (i / 28) * TAU; brush(g, [[Math.cos(a) * 150, -h * 0.12 + Math.sin(a) * 150], [Math.cos(a) * (i % 2 ? 470 : 400), -h * 0.12 + Math.sin(a) * (i % 2 ? 470 : 400)]].map(([x, y]): P => [clamp(x!, -w / 2 + 60, w / 2 - 60), y!]), { w: 7, color: alpha(th.accent!, 0.4), seed: i, from: 0.2, to: 0.8 }); } }
      else for (const s of [-1, 1]) { blob(g, ellipse(s * w * 0.46, -h * 0.475, 13, 13, 14), { fill: th.accent!, seed: 2, b }); }
    });
    // creature
    const room = floor - H * (p.epithet ? 0.205 : 0.165), hh = Math.min(room / (cr.crown === "antlers" || cr.crown === "halo" ? 1.22 : 1.08), wide ? W * 0.8 : cr.body === "blob" || cr.body === "rooted" ? W * 0.85 : W * 1.4), rage = clamp(p.rage + (big ? 0.25 * ease("smooth", ramp(t, c.dur * 0.6, 0.6)) : 0));
    const swell = p.bars.reduce((m, q, i) => { const d = t - barAt(c, q, i).said; return d < 0 ? m : Math.max(m, Math.min(1, d / 0.12) * Math.exp(-d * 1.8)); }, 0), near = 1 + 0.05 * swell + Math.min(0.08, t * 0.012);
    saved(g, () => {
      g.beginPath(); g.rect(0, 0, W, nb && !big ? floor + 12 : H); g.clip(); g.translate(W * 0.47 + noise(t * 0.7, 8) * 16, floor); g.scale(near, near);
      if (p.enter === "rise") g.translate(0, (1 - e) * hh); else if (p.enter === "step-in") g.translate((1 - e) * W * 0.8, 0); else if (p.enter === "unfold") g.scale(0.3 + 0.7 * e, e); else g.globalAlpha = ramp(t, 0.1, 0.22);
      drawCreature(g, cr, hh, mood(c, clamp(rage + swell * 0.7)), { side: 1, color: paper ? tone(th, 0.4) : tone(th, 0.94) });
    });
    if (big && nb) { const gr = g.createLinearGradient(0, barTop - 200, 0, barTop + 60); gr.addColorStop(0, alpha(tone(th, 0), 0)); gr.addColorStop(1, alpha(tone(th, 0), 0.86)); g.fillStyle = gr; g.fillRect(0, barTop - 200, W, H); }
    drawForeground(c);
    const nm = ramp(t, 0.35, 0.4), nc = paper ? tone(th, 0.03) : tone(th, 1); if (nm > 0) saved(g, () => { g.globalAlpha = nm; label(g, th, cr.name, W * 0.48, nameY - (1 - nm) * 30, { size: 124, max: 830, color: nc, edge: !paper }); if (p.epithet) label(g, th, p.epithet, W * 0.48, nameY + 92, { size: p.epithet.length > 34 ? 60 : 68, max: 900, font: "GrenzeM", color: paper ? tone(th, 0.25) : tone(th, 0.86), edge: !paper, lines: 1 }); });
    if (nb && paper) { g.fillStyle = alpha(tone(th, 0.03), 0.93); blob(g, [[W * 0.085, barTop - 26], [W * 0.895, barTop - 34], [W * 0.9, H * 0.637], [W * 0.08, H * 0.633]], { fill: tone(th, 0.05), seed: 4, b, rough: 2 }); }
    p.bars.forEach((q, i) => { const { at: s, said } = barAt(c, q, i), k = ease("out", ramp(t, s, 0.45)), now = t >= said && t < said + 1.1 ? 1 : 0; if (t < s - 0.15) return; saved(g, () => { g.globalAlpha = ramp(t, s - 0.15, 0.15); if (now) { const z = 1 + 0.05 * Math.exp(-(t - said) * 3); g.translate(W * 0.48, barTop + H * (0.022 + i * 0.049)); g.scale(z, z); g.translate(-W * 0.48, -barTop - H * (0.022 + i * 0.049)); } drawBar(g, th, p.barStyle, { label: q.label, v: q.value * k, x: W * 0.12, y: barTop + H * (0.022 + i * 0.049), w: W * 0.74, h: 86, t: tick(t), b, hot: now, seed: i * 7 }); }); });
  },
  sounds: (c) => [{ at: 0, id: c.params.enter === "flash" ? "sting" : "boom", gain: 0.7 }, ...c.params.bars.map((q, i) => ({ at: barAt(c, q, i).said, id: i % 2 ? "scrape" : "thud", gain: 0.5 }))],
});

const stats = scene({
  id: "stat-change",
  summary: "The bars again, mid-story: one of them moves, and that is the scare. Values above 100 burst out of the frame. The creature waits in the dark behind and reacts when a bar changes. Keep the same Creature and barStyle as its reveal.",
  schema: z.strictObject({ creature: CreatureSchema, bars: list(named("ChangingBar", z.strictObject({ label: text(22), from: num(0, 150, 50), to: num(0, 150, 50), at: optAt, dur: num(0.05, 6, 0.5) })), 5, 1), barStyle: one(BAR, "ink"), reaction: one(["lunge", "stare", "shudder", "lights-out", "none"], "stare"), place: one(PLACES, "void"), ...base }),
  examples: [{ creature: { name: "The Tollkeeper", body: "gaunt", head: "lantern" }, bars: [{ label: "Hunger", from: 30, to: 30 }, { label: "Patience", from: 95, to: 0, at: "stopped waiting", dur: 0.4 }], barStyle: "candles", reaction: "lights-out", mood: "dread" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), cr = c.memo("cr", () => resolve(p.creature)), moves = p.bars.filter((q) => q.from !== q.to), hitAt = moves.length ? Math.min(...moves.map((q) => c.cue(q.at, 0.5))) : c.dur * 0.5, h = ramp(t, hitAt, 0.25), since = t - hitAt;
    const quake = since > 0 ? Math.exp(-since * 3) * (p.reaction === "shudder" ? 34 : 16) : 0; g.translate(noise(t * 30, 1) * quake, noise(t * 30, 2) * quake);
    const lit = p.reaction === "lights-out" ? 1 - ease("smooth", ramp(t, hitAt, 0.45)) : 1; // the dark falls once; it does not strobe
    drawPlace(c, { ...still, zoom: 1.12 + t * 0.012 }, p.place, "night", hash(p.place, seed), "behind"); g.fillStyle = alpha(tone(th, 0), lerp(0.93, 0.5, lit)); g.fillRect(-60, -60, W + 120, H + 120);
    drawForeground(c, 1 - lit);
    // the creature is always readable: a pool of light behind it, a rim along it, and its own eyes when the room goes dark
    const lunge = p.reaction === "lunge" ? ease("back", h) : 0, room = H * 0.29 / (cr.crown === "antlers" || cr.crown === "halo" ? 1.22 : 1.06), H0 = Math.min(room, ["quadruped", "spider", "hulking", "serpent"].includes(cr.body) ? W * 0.7 : 9999), gx = W * 0.48, gy = H * 0.29, hot = p.reaction === "none" ? 0 : h, q = g.createRadialGradient(gx, gy, 40, gx, gy, 520);
    q.addColorStop(0, mix(tone(th, 0.62), th.accent!, hot * 0.8)); q.addColorStop(0.55, alpha(mix(tone(th, 0.45), th.accent!, hot * 0.8), 0.42)); q.addColorStop(1, alpha(tone(th, 0.3), 0)); saved(g, () => { g.globalAlpha = lerp(0.42, 0.62, lit); g.fillStyle = q; g.fillRect(-60, 0, W + 120, H * 0.62); });
    saved(g, () => { g.translate(W * 0.48, H * 0.436 + lunge * H * 0.03); const z = 1 + lunge * 0.16; g.scale(z, z); drawCreature(g, cr, H0, mood(c, p.reaction === "none" ? 0 : h * (p.reaction === "stare" ? 0.45 : 1)), { side: 1, color: mix(tone(th, 0.95), th.accent!, hot * 0.55) }); });
    label(g, th, cr.name, W * 0.48, H * 0.1, { size: 88, max: 800, lines: 1 });
    const n = p.bars.length, step = Math.min(H * 0.082, (H * 0.2) / n), y0 = H * 0.44; blob(g, [[W * 0.07, y0 - 30], [W * 0.9, y0 - 40], [W * 0.91, y0 + n * step + 24], [W * 0.06, y0 + n * step + 16]], { fill: tone(th, 0.03), seed: 9, b, rough: 3 });
    p.bars.forEach((q, i) => { const s = c.cue(q.at, 0.5), k = q.from === q.to ? 0 : ease(q.dur < 0.8 ? "snap" : "smooth", ramp(t, s, q.dur)), hot = k > 0 ? 1 : 0; saved(g, () => { if (hot) g.translate(noise(t * 12, i) * 5 * Math.exp(-(t - s)), 0); drawBar(g, th, p.barStyle, { label: q.label, v: lerp(q.from, q.to, k), x: W * 0.12, y: y0 + step * (i + 0.42), w: W * 0.72, h: Math.min(130, step * 0.96), t: tick(t), b, hot, seed: i * 7 }); }); });
  },
  sounds: (c) => c.params.bars.filter((q) => q.from !== q.to).flatMap((q) => [{ at: c.cue(q.at, 0.5), id: "sting" }, { at: c.cue(q.at, 0.5), id: "boom", gain: 0.8 }]),
});

// ------------------------------------------------------------------ close-ups
const Look = named("Look", z.strictObject(personLook));
const lookOf = (l: PersonLook | undefined): PersonLook => l ?? { outfit: "coat", hat: "none", hair: "short", holding: "none", build: "average", age: "adult", beard: false, shade: 0.12 };
const closeup = scene({
  id: "closeup",
  summary: "Fill the frame with one detail that changes at `changeAt`. face: a person's expression turns from feel to feelAfter. eye: a pupil widens and shows the creature reflected. creature-face: it opens its mouth. hand: reaches for the prop. keyhole: something looks back. under-door: feet stop outside. object: one prop in a pool of light.",
  schema: z.strictObject({ subject: one(["face", "eye", "creature-face", "hand", "keyhole", "under-door", "object"]), look: Look.optional(), creature: CreatureSchema.optional(), prop: one(PROPS, "key"), label: optText(40), feel: one(FEELS, "blank"), feelAfter: one(FEELS, "scared"), changeAt: at.default(0.55), clawed: flag(false), place: one(PLACES, "void"), ...base }),
  examples: [{ subject: "keyhole", creature: { name: "Miss Evergrey" }, changeAt: "looking back", place: "bedroom" }, { subject: "face", look: { hair: "long", age: "old" }, feel: "tired", feelAfter: "shocked", changeAt: 0.6 }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), s = c.cue(p.changeAt), k = ease("out", ramp(t, s, 0.25)), rush = (p as any).rush ? 1 : 0, zoom = 1.02 + Math.min(0.2, t * 0.045) + k * 0.06 + rush * (0.1 * t + 0.35 * (1 - ease("out", ramp(t, 0, 0.16)))), cr = p.creature ? c.memo("cr", () => resolve(p.creature!)) : null, most = rush && (p as any).line && cr ? 448 / ((cr.crown === "antlers" ? 190 : 270) * (cr.head === "long" || cr.head === "lantern" ? 1.5 : 1.16)) : 9; // the face stays below a last line
    drawPlace(c, { ...still, zoom: 1.5 + t * 0.01 }, p.place, "night", hash(p.place, seed), "behind"); g.fillStyle = alpha(tone(th, 0), p.subject === "object" ? 0.35 : 0.5); g.fillRect(0, 0, W, H); if (["hand", "object"].includes(p.subject)) drawForeground(c);
    const line = (p as any).line as string | undefined; if (rush) { const gr = g.createRadialGradient(W * 0.49, H * 0.36, 60, W * 0.49, H * 0.36, 900); gr.addColorStop(0, alpha(th.accent!, 0.85)); gr.addColorStop(0.55, alpha(mix(th.accent!, "#000000", 0.5), 0.6)); gr.addColorStop(1, alpha("#000000", 0)); g.fillStyle = gr; g.fillRect(0, 0, W, H); if (line) g.save(); }
    g.translate(W * 0.49 + rush * noise(t * 24, 5) * 12 * Math.exp(-t * 1.5), H * (line ? 0.4 : 0.37)); g.scale(Math.min(zoom, most), Math.min(zoom, most)); const ink = tone(th, 0.02);
    if (p.subject === "hand") { const gr = g.createRadialGradient(120, 80, 20, 120, 80, 700); gr.addColorStop(0, alpha(tone(th, 0.6), 0.9)); gr.addColorStop(1, alpha(tone(th, 0.4), 0)); g.fillStyle = gr; g.fillRect(-700, -900, 1500, 1800); }
    switch (p.subject) {
      case "face": { const R = 330, L = lookOf(p.look); blob(g, spline([[-560, 1100], [-430, R * 1.55], [-120, R * 1.15], [160, R * 1.15], [440, R * 1.5], [600, 1100]], true), { fill: tone(th, L.shade * 0.5), seed, b, rough: 2 }); // the coat below: lapels, buttons and a lit shoulder, so the body carries on under the captions
        for (const s of [-1, 1]) { brush(g, spline([[s * 130, R * 1.2], [s * 210, R * 1.9], [s * 40, 860], [s * 34, 1140]]), { w: 26, color: tone(th, 0.3), seed: s + 2, b, from: 0.5, to: 1 }); brush(g, spline([[s * 470, R * 1.62], [s * 560, 860], [s * 610, 1140]]), { w: 12, color: tone(th, s > 0 ? 0.62 : 0.24), seed: s + 5, b }); hatch(g, spline([[s * 260, 760], [s * 540, 800], [s * 600, 1140], [s * 250, 1140]], true), { angle: 1.2 * s, gap: 30, w: 6, color: tone(th, 0.2), seed: s + 7 }); }
        for (const y of [850, 960, 1070]) { blob(g, ellipse(2, y, 19, 19, 14), { fill: tone(th, 0.55), seed: y, b, rough: 0.6 }); blob(g, ellipse(-1, y - 3, 6, 6, 8), { fill: tone(th, 0.1), seed: y, b, rough: 0.3 }); } blob(g, [[-110, R * 0.6], [130, R * 0.6], [150, R * 1.5], [-120, R * 1.5]], { fill: tone(th, 0.5), seed: 2, b }); g.translate(noise(tick(t) * (k ? 14 : 0.7), 2) * (k ? 5 : 8), noise(tick(t) * 0.5, 3) * 7); drawFace(g, R, L, k > 0.4 ? p.feelAfter : p.feel, "viewer", { t, b, th, seed }); hatch(g, spline([[-R * 0.7, -R * 0.3], [-R * 0.2, -R * 0.5], [-R * 0.2, R * 0.9], [-R * 0.55, R * 0.7]], true), { angle: 1, gap: 20, w: 7, color: tone(th, 0.16), seed }); break; }
      case "creature-face": if (cr) { const R = cr.crown === "antlers" ? 190 : 270; if (p.subject === "creature-face") { blob(g, spline([[-620, 1300], [-480, R * 1.9], [-150, R], [150, R], [480, R * 1.9], [620, 1300]], true), { fill: ink, seed, b, rough: 4 }); } g.translate(0, cr.crown === "antlers" ? 90 : 0); g.rotate(noise(t * 0.4, 2) * 0.07); drawHead(g, { ...cr, head: cr.head === "none" ? "round" : cr.head }, R, { ...mood(c, k), t: tick(t) * (1 + rush * 2) }); if (rush && line && t > 0.35) { g.restore(); saved(g, () => { g.globalAlpha = ramp(t, 0.35, 0.3); label(g, th, line, W * 0.48, H * 0.1, { size: 104, max: 860, lines: 2, font: "GotischX" }); }); } else if (rush && line) g.restore(); } else label(g, th, "?", 0, 0, { size: 400, max: 500 }); break;
      case "eye": {
        const w = 460, op = 0.52 + k * 0.26 - (noise(t * 1.2, seed) > 0.86 ? 0.45 : 0), lid = (d: number) => spline([[-w, 30], [-w * 0.45, -w * op * 0.86 * d], [w * 0.1, -w * op * d], [w * 0.66, -w * op * 0.58 * d], [w, 0]]), lo = spline([[w, 0], [w * 0.5, w * op * 0.56], [-w * 0.1, w * op * 0.7], [-w * 0.6, w * op * 0.46], [-w, 30]]);
        blob(g, spline([[-760, -700], [760, -700], [900, 1700], [-900, 1700]], true), { fill: tone(th, 0.62), seed: 1, b }); hatch(g, spline([[-700, -560], [600, -560], [w, -w * 0.4], [-w, -w * 0.4]], true), { angle: 0.35, gap: 26, w: 9, color: tone(th, 0.26), seed }); hatch(g, rect(-700, w * 0.52, 1400, 300), { angle: -0.4, gap: 30, w: 8, color: tone(th, 0.34), seed });
        const eye = [...lid(1), ...lo]; blob(g, eye, { fill: tone(th, 1), seed: 3, b }); saved(g, () => { trace(g, eye, true); g.clip(); const lx = noise(t * 0.8, 4) * 60 * (1 - k), R = 205, pr = lerp(78, 142, k); blob(g, ellipse(lx, -10, R, R, 50), { fill: tone(th, 0.36), seed: 4, b }); for (let i = 0; i < 40; i++) { const a = (i / 40) * TAU; brush(g, [[lx + Math.cos(a) * pr, -10 + Math.sin(a) * pr], [lx + Math.cos(a) * R * 0.95, -10 + Math.sin(a) * R * 0.95]], { w: 9, color: tone(th, i % 2 ? 0.12 : 0.62), seed: i, b }); } blob(g, ellipse(lx, -10, pr, pr, 40), { fill: "#000000", seed: 5, b }); if (cr && k > 0) saved(g, () => { trace(g, ellipse(lx, -10, pr, pr, 30)); g.clip(); g.globalAlpha = k; const gr = g.createRadialGradient(lx, 20, 5, lx, 20, pr); gr.addColorStop(0, tone(th, 0.5)); gr.addColorStop(1, "#000"); g.fillStyle = gr; g.fillRect(lx - pr, -pr, pr * 2, pr * 2.4); g.translate(lx, pr * 0.78); drawCreature(g, cr, pr * 1.25, mood(c, 0.7), { side: 1, color: tone(th, 0.7) }); }); blob(g, ellipse(lx + 74, -88, 30, 24, 16), { fill: tone(th, 1), seed: 6, b }); hatch(g, [...lid(1), [w, -30], [-w, -30]], { angle: 0.1, gap: 20, w: 9, color: tone(th, 0.45), seed: 4 }); });
        brush(g, lid(1), { w: 40, color: ink, seed: 7, b, from: 0.3, to: 0.4 }); brush(g, lo, { w: 14, color: ink, seed: 8, b }); for (let i = 0; i < 13; i++) { const q = lid(1)[Math.floor((i / 12) * (lid(1).length - 1))]!, a = lerp(-2.5, -0.6, i / 12); brush(g, spline([q, [q[0] + Math.cos(a) * 50, q[1] + Math.sin(a) * 60], [q[0] + Math.cos(a + 0.25) * 96, q[1] + Math.sin(a + 0.25) * 104]]), { w: 15, color: ink, seed: i, b, from: 1, to: 0.05 }); }
        brush(g, spline([[-w * 0.95, -w * 0.86], [-w * 0.2, -w * 1.16 - k * 30], [w * 0.9, -w * 0.88]]), { w: 62, color: ink, seed: 9, b }); break;
      }
      case "hand": {
        const col = p.clawed ? tone(th, 0.03) : tone(th, 0.84), sleeve = tone(th, p.clawed ? 0.02 : 0.2), gap = lerp(330, 96, ease("smooth", ramp(t, s - 1.1, 1.3))), sh = noise(tick(t) * 9, 2) * 6; saved(g, () => { g.translate(230, 300); drawProp(g, p.prop, 400 / objSize(p.prop), { b, th, rim: th.lamp!, side: -1, seed, set: 0, label: p.label }); });
        g.translate(150 - gap + sh, 70); brush(g, spline([[-900, 420], [-520, 210], [-250, 70]]), { w: 260, color: sleeve, seed: 1, b, from: 1.2, to: 0.9 }); blob(g, spline([[-290, 0], [-120, -60], [-20, -20], [-30, 90], [-150, 150], [-290, 140]], true), { fill: col, seed: 2, b, rough: 2 });
        for (let i = 0; i < 5; i++) { const q: [P, number, number] = ([[[-190, -20], -1.05, 150], [[-40, -10], -0.36, 210], [[-26, 26], -0.06, 230], [[-34, 62], 0.2, 205], [[-60, 100], 0.46, 150]] as [P, number, number][])[i]!, a = q[1] + Math.sin(t * 2 + i) * 0.03, l = q[2] * (p.clawed ? 1.3 : 1), m: P = [q[0][0] + Math.cos(a) * l * 0.5, q[0][1] + Math.sin(a) * l * 0.5 - 12], e: P = [q[0][0] + Math.cos(a + 0.14) * l, q[0][1] + Math.sin(a + 0.14) * l]; brush(g, spline([q[0], m, e]), { w: p.clawed ? 44 : 50, color: tone(th, p.clawed ? 0.5 : 0.1), seed: i, b, from: 1.2, to: p.clawed ? 0.12 : 0.85 }); brush(g, spline([q[0], m, e]), { w: p.clawed ? 34 : 41, color: col, seed: i, b, from: 1.25, to: p.clawed ? 0.05 : 0.8 }); if (!p.clawed) blob(g, ellipse(e[0] - 6, e[1] - 6, 11, 8, 10), { fill: tone(th, 0.97), seed: i, b, rough: 0.5 }); }
        break;
      }
      case "keyhole": {
        const hole = [...ellipse(0, -120, 190, 190, 36, Math.PI * 0.68, Math.PI * 2.32), [170, 420] as P, [-170, 420] as P]; blob(g, rect(-900, -1100, 1800, 2300), { fill: tone(th, 0.09), seed: 1 }); for (let i = -4; i <= 4; i++) brush(g, [[i * 150 + 40, -1000], [i * 150 + 30, 1100]], { w: 8, color: tone(th, 0.02), seed: i, b }); blob(g, spline([[-290, -440], [290, -440], [330, 100], [290, 560], [-290, 560], [-330, 100]], true), { fill: tone(th, 0.26), seed: 2, b }); // the rail and lower panel of the door
        blob(g, rect(-900, 640, 1800, 120), { fill: tone(th, 0.15), seed: 4, b }); brush(g, [[-900, 764], [900, 764]], { w: 14, color: ink, seed: 5, b }); for (const x of [-560, 60]) { blob(g, rect(x, 812, 500, 420), { fill: tone(th, 0.045), seed: x, b }); brush(g, [[x + 20, 834], [x + 480, 834]], { w: 9, color: tone(th, 0.32), seed: x, b }); hatch(g, rect(x + 30, 850, 440, 340), { angle: 0.9, gap: 34, w: 6, color: tone(th, 0.13), seed: x }); }
        for (const y of [-385, 505]) blob(g, ellipse(0, y, 20, 20, 14), { fill: tone(th, 0.06), seed: 3, b });
        saved(g, () => { trace(g, hole, true); g.clip(); wash(g, -260, -400, 520, 900, tone(th, 0.72), tone(th, 0.4), seed); brush(g, [[-200, 250], [200, 250]], { w: 10, color: tone(th, 0.15), seed: 3 }); if (cr) { if (k < 1) saved(g, () => { g.translate(20 - k * 300, 300); drawCreature(g, cr, 330 + k * 500, mood(c, 0.1), { side: 1, color: tone(th, 0.95) }); }); if (k > 0) { g.fillStyle = alpha("#000000", k); g.fillRect(-300, -500, 600, 1000); saved(g, () => { const o = ease("out", ramp(t, s + 0.25, 0.25)) * (noise(t * 1.4, 3) > 0.8 ? 0.1 : 1); g.translate(noise(t * 1.3, 1) * 16, -60); blob(g, spline([[-150, 0], [0, -112 * o], [150, 0], [0, 100 * o]], true), { fill: tone(th, 1), seed: 4, b }); if (o > 0.5) { blob(g, ellipse(0, 0, 66, 66, 30), { fill: th.accent!, seed: 5, b }); blob(g, ellipse(0, 0, 24, 40, 18), { fill: "#000000", seed: 6, b }); } }); } } }); brush(g, [...hole, hole[0]!], { w: 15, color: ink, seed: 7, b, from: 1, to: 1 }); break;
      }
      case "under-door": {
        blob(g, rect(-900, -1100, 1800, 1420), { fill: tone(th, 0.12), seed: 1 }); for (const [x, y, w, h] of [[-430, -900, 380, 520], [50, -900, 380, 520], [-430, -300, 380, 470], [50, -300, 380, 470]] as const) { blob(g, rect(x, y, w, h), { fill: tone(th, 0.05), seed: x, b }); blob(g, rect(x + 22, y + 24, w - 44, h - 48), { fill: tone(th, 0.17), seed: y, b }); }
        const gy = 262; blob(g, rect(-900, gy, 1800, 84), { fill: th.lamp!, seed: 2, b }); wash(g, -900, gy + 84, 1800, 1200, tone(th, 0.3), tone(th, 0.02), seed); saved(g, () => { g.globalAlpha = 0.55; const gr = g.createLinearGradient(0, gy + 84, 0, gy + 620); gr.addColorStop(0, th.lamp!); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; trace(g, [[-520, gy + 84], [520, gy + 84], [800, gy + 640], [-800, gy + 640]], true); g.fill(); });
        const walk = ramp(t, Math.max(0, s - 1.6), 1.6), x0 = lerp(-900, -40, ease("out", walk)); for (const i of [0, 1]) { const step = walk < 1 ? Math.max(0, Math.sin(walk * 13 + i * Math.PI)) * 46 : 0, x = x0 + i * 210; blob(g, spline([[x - 62, gy - 8 - step], [x + 62, gy - 8 - step], [x + 74, gy + 84 - step], [x - 74, gy + 84 - step]], true), { fill: ink, seed: i, b }); if (cr?.hands === "claws" || p.clawed) for (const j of [-1, 0, 1]) brush(g, [[x + j * 44, gy + 50 - step], [x + j * 62, gy + 128 - step]], { w: 32, color: ink, seed: j, b, from: 1, to: 0.05 }); saved(g, () => { g.globalAlpha = 0.72; blob(g, [[x - 66, gy + 84], [x + 66, gy + 84], [x * 1.5 + 120, gy + 660], [x * 1.5 - 120, gy + 660]], { fill: "#000000", seed: i, b }); }); } break;
      }
      case "object": { const gr = g.createRadialGradient(0, 0, 30, 0, 0, 620); gr.addColorStop(0, alpha(tone(th, 0.75), 0.75)); gr.addColorStop(1, alpha(tone(th, 0.5), 0)); g.fillStyle = gr; g.fillRect(-700, -900, 1400, 1800); g.fillStyle = "rgba(0,0,0,.45)"; g.beginPath(); g.ellipse(0, 300, 300, 34, 0, 0, TAU); g.fill(); g.translate(0, 300 - k * 26 * Math.abs(Math.sin((t - s) * 9)) * Math.exp(-Math.max(0, t - s) * 2)); g.rotate(k * noise(t * 16, 2) * 0.05 * Math.exp(-Math.max(0, t - s))); drawProp(g, p.prop, 560 / objSize(p.prop), { b, th, rim: tone(th, 1), side: 1, seed, set: k, label: ["sign", "gravestone"].includes(p.prop) ? p.label : undefined }); if (p.label && !["sign", "gravestone"].includes(p.prop)) label(g, th, p.label, 0, 120, { size: 78, max: 780, font: "Gotisch" }); break; }
    }
  },
  sounds: (c) => [{ at: c.cue(c.params.changeAt), id: { face: "breath", eye: "sting", "creature-face": "growl", hand: "creak", keyhole: "sting", "under-door": "creak", object: "drip" }[c.params.subject], gain: 0.8 }, ...(c.params.subject === "under-door" ? [{ at: Math.max(0, c.cue(c.params.changeAt) - 1.6), id: "footsteps" }] : [])],
});
import { propOf } from "../../engine/props.ts";
const objSize = (n: string) => propOf(n).size;

// ------------------------------------------------------------------ writing
const written = scene({
  id: "written", quiet: true,
  summary: "Something to read, written as it is spoken: rules pinned to a door, a note, a phone conversation, a diary, a gravestone. Lines appear at their `at`; a line can be struck out (`strikeAt`) or be in another hand (`hand: accent`). Good for a list of rules; vary `surface`.",
  schema: z.strictObject({
    surface: one(["note", "door", "blackboard", "diary", "phone", "newspaper", "stone", "wall"], "note"), title: optText(44), numbered: flag(false),
    lines: list(named("Line", z.strictObject({ text: text(110), at: optAt, strikeAt: optAt, hand: one(["plain", "accent"], "plain"), side: one(["left", "right"], "left") })), 8, 1), place: one(PLACES, "void"), ...base,
  }),
  examples: [{ surface: "door", title: "House rules", numbered: true, lines: [{ text: "Lock up before ten.", at: "before ten" }, { text: "Never answer the third knock.", at: "third knock", strikeAt: 0.9 }], place: "corridor" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), ink = tone(th, 0.04), pale = tone(th, 0.95), S = p.surface, dark = ["door", "blackboard", "stone", "wall"].includes(S);
    drawPlace(c, { ...still, zoom: 1.35 + t * 0.01 }, p.place, "night", hash(p.place, seed), "behind"); g.fillStyle = alpha(tone(th, 0), 0.55); g.fillRect(0, 0, W, H); drawForeground(c);
    g.translate(W * 0.485, H * 0.355); const z = 0.98 + (t / c.dur) * 0.05; g.scale(z, z); g.rotate((dark ? 0 : -0.022) + Math.sin(seed) * 0.008);
    const w = S === "phone" ? 660 : 890, h = H * 0.57, x0 = -w / 2, y0 = -h / 2, back = (v: number, r = 1.4) => { blob(g, rect(x0 + 14, y0 + 20, w, h), { fill: "#000000", seed: 1, rough: 2 }); blob(g, rect(x0, y0, w, h), { fill: tone(th, v), seed: 2, rough: r }); };
    c.memo("noop", () => 0);
    if (S === "door") { back(0.2); for (let i = 1; i < 6; i++) brush(g, [[x0 + (w * i) / 6, y0], [x0 + (w * i) / 6, y0 + h]], { w: 9, color: tone(th, 0.06), seed: i, from: 1, to: 1 }); hatch(g, rect(x0, y0, w, h), { angle: 1.55, gap: 34, w: 5, color: tone(th, 0.11), seed }); }
    else if (S === "wall") { hatch(g, rect(-W, -H, W * 2, H * 2), { angle: -0.8, gap: 40, w: 7, color: tone(th, 0.12), seed }); }
    else if (S === "stone") { blob(g, [...spline([[x0, y0 + h], [x0, y0 + 220], [x0 + 130, y0 + 30], [0, y0 - 24], [x0 + w - 130, y0 + 30], [x0 + w, y0 + 220], [x0 + w, y0 + h]])], { fill: tone(th, 0.47), seed: 2, rough: 3 }); saved(g, () => { trace(g, rect(x0 + 6, y0 + 120, w - 12, h - 126)); g.clip(); hatch(g, rect(x0, y0 + 60, w * 0.8, h * 1.3), { angle: -1, gap: 34, w: 6, color: tone(th, 0.34), seed, to: 0.42 }); }); }
    else if (S === "blackboard") { back(0.08); for (const q of [rect(x0 - 18, y0 - 18, w + 36, 28), rect(x0 - 18, y0 + h - 10, w + 36, 28)]) blob(g, q, { fill: tone(th, 0.3), seed: 5, b }); for (let i = 0; i < 9; i++) { g.save(); g.globalAlpha = 0.05; brush(g, spline([[x0 + 60, y0 + 90 + i * 110], [0, y0 + 60 + i * 110], [x0 + w - 60, y0 + 120 + i * 110]]), { w: 90, color: pale, seed: i }); g.restore(); } }
    else if (S === "phone") { blob(g, rect(x0 - 26, y0 - 40, w + 52, h + 80), { fill: ink, seed: 3, b }); blob(g, rect(x0, y0, w, h), { fill: tone(th, 0.3), seed: 2 }); }
    else { back(0.93, 3); if (S === "diary") { brush(g, [[x0 + 70, y0], [x0 + 70, y0 + h]], { w: 5, color: th.accent!, seed: 3, from: 1, to: 1 }); for (let y = y0 + 190; y < y0 + h - 30; y += 84) brush(g, [[x0 + 20, y], [x0 + w - 20, y]], { w: 3, color: tone(th, 0.68), seed: y, from: 1, to: 1 }); } if (S === "note") blob(g, ellipse(0, y0 + 26, 15, 15, 14), { fill: th.accent!, seed: 3, b }); }
    const fnt = S === "newspaper" ? "GrenzeX" : S === "phone" ? "GrenzeM" : "Gotisch", col = dark || S === "phone" ? pale : ink, pad = S === "phone" ? 40 : S === "diary" ? 100 : 66; let y = y0 + 60;
    if (p.title) { label(g, th, p.title, S === "diary" ? 30 : 0, y + 44, { size: S === "newspaper" ? 104 : 84, max: w - pad * 2, color: S === "phone" ? tone(th, 0.7) : col, edge: false }); if (S !== "phone") brush(g, [[x0 + pad, y + 112], [x0 + w - pad, y + 108]], { w: 8, color: col, seed: 4, b, from: 0.5, to: 0.3 }); y += 150; }
    // one size for every line, chosen so the finished page fits
    const fitAll = c.memo("lay", () => { for (let s = S === "phone" ? 56 : 86; ; s -= 3) { g.font = font(fnt, s); const rows = p.lines.map((l, i) => wrap(g, (p.numbered ? `${i + 1}. ` : "") + l.text, S === "phone" ? w * 0.72 : w - pad * 2)), tot = rows.reduce((a, r) => a + r.length * s * 1.1 + s * (S === "phone" ? 1 : 0.55), 0); if (tot < y0 + h - y - 20 || s < 32) return { s, rows, gap: Math.min(s * 0.5, (y0 + h - y - 20 - tot) / (p.lines.length + 1)) }; } });
    const s = fitAll.s; g.font = font(fnt, s); g.textAlign = "left"; y += Math.max(0, fitAll.gap);
    p.lines.forEach((l, i) => {
      const rows = fitAll.rows[i]!, st = l.at === undefined ? (0.05 + (i / p.lines.length) * 0.75) * c.dur : c.cue(l.at), chars = rows.join("").length, p1 = ramp(t, st, Math.min(1.6, chars * 0.035)); let left = Math.ceil(p1 * chars); const top = y; g.fillStyle = l.hand === "accent" ? th.accent! : col;
      if (S === "phone") { const bw = Math.max(...rows.map((r) => g.measureText(r).width)) + 50, bh = rows.length * s * 1.1 + 34, bx = l.side === "right" ? x0 + w - 30 - bw : x0 + 30, e = ease("back", ramp(t, st, 0.25)); if (e > 0) saved(g, () => { g.translate(bx + (l.side === "right" ? bw : 0), y + bh); g.scale(e, e); g.translate(-bx - (l.side === "right" ? bw : 0), -y - bh); g.fillStyle = l.hand === "accent" ? th.accent! : l.side === "right" ? tone(th, 0.86) : tone(th, 0.52); g.beginPath(); g.roundRect(bx, y, bw, bh, 30); g.fill(); g.fillStyle = l.hand !== "accent" && l.side === "right" ? ink : tone(th, 1); rows.forEach((r, k) => g.fillText(r, bx + 25, y + 17 + s * (0.8 + k * 1.1))); }); y += bh + s * 0.4 + fitAll.gap; return; }
      rows.forEach((r, k) => { const show = r.slice(0, Math.max(0, left)); left -= r.length; if (show) g.fillText(show, x0 + pad + noise(i + k, seed) * 5, y + s * (0.8 + k * 1.1) + (b % 2) * 0.8); });
      if (l.strikeAt !== undefined) { const q = ramp(t, c.cue(l.strikeAt), 0.35); rows.forEach((r, k) => { const ww = g.measureText(r).width, yy = top + s * (0.52 + k * 1.1); if (q > 0) for (const o of [-5, 9]) brush(g, partial([[x0 + pad - 12, yy + o], [x0 + pad + ww + 14, yy - o]], q), { w: 13, color: th.accent!, seed: k + o, b, from: 0.8, to: 0.3 }); }); }
      y += rows.length * s * 1.1 + s * 0.55 + fitAll.gap;
    });
  },
  sounds: (c) => c.params.lines.flatMap((l, i) => [{ at: l.at === undefined ? (0.05 + (i / c.params.lines.length) * 0.75) * c.dur : c.cue(l.at), id: c.params.surface === "phone" ? "pop" : ["door", "wall", "stone"].includes(c.params.surface) ? "scrape" : c.params.surface === "blackboard" ? "chalk" : "pencil", gain: 0.6 }, ...(l.strikeAt !== undefined ? [{ at: c.cue(l.strikeAt), id: "scrape" }] : [])]),
});

// ------------------------------------------------------------------ moving
const OUT = ["forest", "field", "shore", "swamp", "graveyard", "street", "snowfield", "mountain"] as const;
const passage = scene({
  id: "passage",
  summary: "Travelling sideways through a place that keeps going, with an optional follower that closes in (`gapFrom` to `gapTo`, percent of frame) or is only noticed at `noticeAt`. Use for journeys and chases.",
  schema: z.strictObject({ through: one(OUT, "forest"), time: one(TIMES, "night"), weather: one(WEATHER, "none"), who: Look.optional(), gait: one(["walk", "run", "sneak", "crawl"], "walk"), feel: one(FEELS, "blank"), feelAfter: one(FEELS, "scared"), follower: CreatureSchema.optional(), noticeAt: optAt, gapFrom: num(10, 90, 60), gapTo: num(4, 90, 28), direction: one(["left", "right"], "right"), speed: num(0.2, 3, 1), light: one(["moon", "lamp", "candle", "torch"], "moon"), ...base }),
  examples: [{ through: "snowfield", weather: "snow", who: { outfit: "raincoat", hat: "hood", holding: "lantern" }, gait: "walk", follower: { name: "The Hollow Stag" }, noticeAt: "behind me", light: "lamp" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, dir = p.direction === "right" ? 1 : -1, v = { walk: 190, run: 620, sneak: 90, crawl: 70 }[p.gait] * p.speed, tt = tick(t), b = boil(t), nt = p.noticeAt === undefined ? c.dur * 0.6 : c.cue(p.noticeAt), k = ramp(t, nt, 0.5);
    const cam: Cam = { x: 50, y: 45, zoom: 1.02 + k * 0.05, tilt: 0, shake: p.gait === "run" ? 1 : 0 };
    drawPlaceScroll(c, cam, p.through, p.time, hash(p.through, seed), t * v * dir, false);
    const who: PersonLook = lookOf(p.who), px = W * (dir > 0 ? 0.62 : 0.38), rim = p.light === "moon" ? tone(th, 0.92) : th.lamp!;
    if (p.follower) { const cr = c.memo("cr", () => resolve(p.follower!)), gap = X(lerp(p.gapFrom, p.gapTo, ease("smooth", t / c.dur))), show = p.noticeAt === undefined ? 1 : 0.16 + 0.84 * k; saved(g, () => { g.globalAlpha = show; g.translate(px - dir * gap, Y(62)); g.scale(dir, 1); drawCreature(g, cr, PERSON * Math.min(1.5, cr.height), { ...mood(c, k * 0.7), moving: true, t: tt * (p.gait === "run" ? 1.6 : 1) }, { side: dir, color: tone(th, 0.85) }); }); }
    saved(g, () => { g.translate(px, Y(62)); g.scale(dir, 1); drawPerson(g, who, { from: p.gait, pose: p.gait, mix: 1, feel: k > 0.5 && p.follower ? p.feelAfter : p.feel, dir: "right" }, PERSON, { t: tt, b, th, seed: 7, rim, side: 1 }); });
    drawPlaceScroll(c, cam, p.through, p.time, hash(p.through, seed), t * v * dir, true); drawWeather(c, p.weather, 0.8);
    drawLight(c, { kind: p.light, x: 50, y: 40, radius: 1, strength: 0.95 }, px + dir * 110, Y(62) - PERSON * 0.5, dir > 0 ? 0 : Math.PI, 1, []);
  },
  sounds: (c) => [...Array.from({ length: Math.min(60, Math.floor(c.dur * STRIDES[c.params.gait]! * 2)) }, (_, i) => { const hz = STRIDES[c.params.gait]! * 2, ph = (hash(7) % 100) / 10, n = Math.ceil(ph * hz - 0.5) + i; return { at: Math.ceil(((n + 0.5) / hz - ph) * 12 - 1e-6) / 12, id: "step", gain: c.params.gait === "run" ? 0.9 : 0.55 }; }), ...(c.params.follower && c.params.noticeAt !== undefined ? [{ at: c.cue(c.params.noticeAt), id: "sting", gain: 0.7 }] : [])],
});
import { layersOf } from "./places.ts";
import { MARGIN } from "../../engine/acting.ts";
const drawPlaceScroll = (c: SceneCtx<any>, cam: Cam, place: (typeof OUT)[number], time: (typeof TIMES)[number], seed: number, off: number, front: boolean) => {
  const w = W * (1 + 2 * MARGIN), h = H * (1 + 2 * MARGIN), ls = c.memo("scroll", () => layersOf(place, time, seed, c.theme).map((l) => { const s = canvas(w, h); s.g.translate(W * MARGIN, H * MARGIN); l.paint(s.g); return { depth: l.depth, img: s.c }; }));
  for (const l of ls) if ((l.depth > 1) === front) saved(c.g, () => {
    lens(c.g, { ...cam, x: 50 }, l.depth, c.t, c.seed); const o = l.depth <= 0.1 ? W * MARGIN : off * l.depth + W * MARGIN;
    // neighbouring tiles are mirrored so edges always meet
    for (let i = Math.floor(o / w) - 1; i <= Math.floor((o + W * 1.2) / w); i++) { const x = i * w - o; if (x > W * 1.15 || x + w < -W * 0.15) continue; saved(c.g, () => { c.g.translate(x, -H * MARGIN); if (((i % 2) + 2) % 2) { c.g.translate(w, 0); c.g.scale(-1, 1); } c.g.drawImage(l.img, 0, 0); }); }
  });
};

const shadow = scene({
  id: "shadow-play",
  summary: "Someone small stands by a lamp and their shadow fills the wall. At `changeAt` the shadow stops matching them: it becomes the creature, or moves on its own.",
  schema: z.strictObject({ who: Look.optional(), pose: one(POSES, "stand"), poseAfter: one(POSES, "stand"), becomes: CreatureSchema.optional(), changeAt: at.default(0.55), place: one(["bedroom", "parlour", "corridor", "cellar", "kitchen", "attic", "ward", "library"], "bedroom"), ...base }),
  examples: [{ who: { outfit: "nightgown", hair: "long", holding: "candle" }, pose: "reach", becomes: { name: "Applewife", body: "rooted" }, changeAt: "its own shadow", place: "bedroom" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, s = c.cue(p.changeAt), k = ramp(t, s, 0.7), fl = noise(t * 8, 3) * 0.02;
    drawPlace(c, still, p.place, "dusk", hash(p.place, seed), "behind"); const who = lookOf(p.who), S = PERSON * 0.62, th2 = { ...th, paper: th.ink!, wash: th.ink!, accent: th.ink!, lamp: th.ink! };
    saved(g, () => { const sh = c.memo("sh", () => canvas(W / 2, H / 2)); sh.g.clearRect(0, 0, W / 2, H / 2); saved(sh.g, () => { sh.g.scale(0.5, 0.5); sh.g.translate(W * 0.62, H * 0.64); sh.g.scale(1 + fl, 1 + fl); const cr = p.becomes && c.memo("cr", () => resolve(p.becomes!)); if (k < 1) { sh.g.globalAlpha = cr ? 1 - k : 1; drawPerson(sh.g, who, { from: p.pose, pose: cr ? p.pose : p.poseAfter, mix: cr ? 1 : ease("smooth", k), feel: "blank", dir: "away" }, PERSON * 1.75, { t: tick(t), b: 0, th: th2, seed, rim: th.ink!, side: 1 }); } if (cr && k > 0) { sh.g.globalAlpha = k; drawCreature(sh.g, cr, PERSON * 1.7, { ...mood(c, k), theme: th2 }, { side: 1, color: th.ink! }); } }); g.globalAlpha = 0.74; g.filter = "blur(7px)"; g.drawImage(sh.c, 0, 0, W, H); g.filter = "none"; });
    saved(g, () => { g.translate(W * 0.3, Y(63)); drawProp(g, "table", PERSON * 0.62, { b: boil(t), th, rim: th.lamp!, side: 1, seed, set: 0 }); g.translate(0, -PERSON * 0.62 * 0.336); drawProp(g, "table-lamp", PERSON * 0.62, { b: boil(t), th, rim: th.lamp!, side: 1, seed, set: 0 }); });
    saved(g, () => { g.translate(W * 0.6, Y(64)); drawPerson(g, who, { from: p.pose, pose: p.pose, mix: 1, feel: k > 0.6 ? "scared" : "blank", dir: "right" }, S, { t: tick(t), b: boil(t), th, seed, rim: th.lamp!, side: -1 }); });
    drawLight(c, { kind: "lamp", x: 30, y: 50, radius: 1.7, strength: 0.9 }, W * 0.36, H * 0.46, 0, 1, []);
  },
  sounds: (c) => [{ at: c.cue(c.params.changeAt), id: "whisper" }, { at: c.cue(c.params.changeAt), id: "riser", gain: 0.5 }],
});

const card = scene({
  id: "title",
  summary: "A few large words on an ink splash. For the episode title, a chapter break or a last line. Do not use it twice in a row.",
  schema: z.strictObject({ text: text(60), sub: optText(70), splash: one(["blot", "claw", "drip", "ring", "none"], "blot"), place: one(PLACES, "void"), ...base }),
  examples: [{ text: "He keeps what you drop", sub: "and he is never in a hurry", splash: "claw", place: "tunnel" }],
  draw(c) {
    const { g, t, params: p, theme: th, seed } = c, b = boil(t), e = ease("out", ramp(t, 0, 0.6)), r = rng("splash", seed); drawPlace(c, { ...still, zoom: 1.05 + t * 0.012 }, p.place, "night", hash(p.place, seed), "behind"); g.fillStyle = alpha(tone(th, 0), 0.42); g.fillRect(0, 0, W, H); drawForeground(c); g.translate(W * 0.485, H * 0.36);
    if (p.splash === "blot" || p.splash === "drip") { blob(g, spline(Array.from({ length: 22 }, (_, i): P => { const a = (i / 22) * TAU, q = (i % 2 ? r.range(0.9, 1.25) : 0.92) * e; return [Math.cos(a) * 470 * q, Math.sin(a) * 330 * q]; }), true), { fill: tone(th, 0.02), seed, b, rough: 3 }); for (let i = 0; i < 20; i++) { const a = r() * TAU, q = r.range(400, 640) * e, z = r.range(4, 26); blob(g, ellipse(Math.cos(a) * q, Math.sin(a) * q * 0.74, z, z, 12), { fill: tone(th, 0.02), seed: i, b }); } if (p.splash === "drip") for (let i = 0; i < 8; i++) { const x = r.range(-340, 340), l = r.range(120, 460) * ramp(t, 0.3, 2.6); brush(g, [[x, 210], [x, 270 + l]], { w: r.range(16, 40), color: tone(th, 0.02), seed: i, b, from: 1, to: 0.7 }); } }
    if (p.splash === "claw") for (let i = 0; i < 4; i++) brush(g, partial(spline([[-300 + i * 170, -520], [-250 + i * 170, 0], [-380 + i * 170, 520]]), clamp(e * 1.6 - i * 0.18)), { w: 120, color: i === 1 ? th.accent! : tone(th, 0.02), seed: i, b, from: 0.1, to: 0.05, rough: 1.6 });
    if (p.splash === "ring") brush(g, partial(ellipse(0, 0, 460, 430, 60, -1.2, TAU - 1), e), { w: 84, color: tone(th, 0.02), seed, b, from: 0.9, to: 0.1, rough: 1.6 });
    const f = c.memo("f", () => fit(g, "GotischX", p.text, 800, 560, 190, 60, 0.95)); g.font = font("GotischX", f.size); g.textAlign = "center"; g.lineJoin = "round"; f.lines.forEach((l, i) => { const q = ease("out", ramp(t, 0.12 + i * 0.16, 0.35)); saved(g, () => { g.globalAlpha = q; const y = (i - (f.lines.length - 1) / 2) * f.lh + f.size * 0.33; g.translate(0, y); g.scale(1.12 - 0.12 * q, 1.12 - 0.12 * q); g.strokeStyle = tone(th, 0.02); g.lineWidth = f.size * 0.16; g.strokeText(l, 0, 0); g.fillStyle = tone(th, 0.98); g.fillText(l, 0, 0); }); });
    if (p.sub) { g.globalAlpha = ramp(t, 0.8, 0.5); label(g, th, p.sub, 0, (f.lines.length * f.lh) / 2 + 80, { size: 60, max: 780, font: "GrenzeM", lines: 2 }); }
  },
  sounds: () => [{ at: 0, id: "boom" }],
});

const stage = scene({
  id: "stage",
  summary: "The director's scene, and the one to use most: any place, weather and light, with actors, creatures, props and your own drawings moving on cue under a moving camera. Stage one clear action per shot. Actors stand at y 58..64; nearer means larger scale and layer front. Put things in the light. A creature's `rage` (0..1) can be driven with the `set` action; `set` 1 opens a door.",
  schema: z.strictObject({ ...stageSchema, shots: shotList(stageSchema, CUTS), ...base }),
  examples: [
    { place: "corridor", light: { kind: "candle", on: "ida" }, actors: [{ kind: "person", id: "ida", x: 30, scale: 0.9, outfit: "nightgown", hair: "plaits", holding: "candle", actions: [{ at: "walked", do: "move", x: 52, dur: 2.4 }, { at: "stopped", do: "feel", feel: "scared" }] }, { kind: "creature", creature: { name: "Applewife", body: "rooted" }, x: 74, scale: 0.6, layer: "back", actions: [{ at: "waiting", do: "appear", how: "fade", dur: 1.5 }] }], camera: [{ at: "stopped", follow: "ida", zoom: 1.7, dur: 0.6 }], mood: "dread" },
    { place: "ward", light: { kind: "lamp", x: 40, y: 20 }, actors: [{ kind: "person", id: "nurse", x: 36, outfit: "uniform", hair: "bun" }], scares: [{ at: "behind her", kind: "behind", creature: { name: "The Night Porter" }, target: "nurse" }], shots: [{ at: "counted", frame: "close", on: "nurse" }, { at: "seven", transition: "smash", frame: "wide" }], mood: "dread" },
    { place: "shore", weather: "rain", light: { kind: "moon" }, lightning: ["flash"], props: [{ prop: "boat", x: 64, y: 64, scale: 1.3 }], sketches: [{ x: 24, y: 63, size: 26, strokes: [{ d: "M10 100 L20 40 L50 10 L80 40 L90 100 Z", fill: "ink", line: "paper", width: 2 }] }], words: [{ text: "Nobody rowed it here", at: 0.6, y: 14 }], camera: [{ at: 0, zoom: 1.1 }, { at: "boat", x: 64, zoom: 1.8, dur: 2 }] },
  ],
  check: (c) => checkInk(c as any), draw: (c) => drawStage(c as any), sounds: (c) => stageSounds(c as any), enliven: direct,
});

const ENDINGS = { arrive: "steps out of the dark", lunge: "goes for the viewer", grab: "takes them", behind: "is at their back", closer: "is nearer each time the light returns", swarm: "is many", chase: "runs them down", face: "fills the picture" } satisfies Record<(typeof SCARES)[number], string>;
/** The same stage, set up so that the creature is seen and does something. */
const finale = (p: any, abs: (t: number) => string) => ({
  place: p.place, time: p.time, weather: p.weather, amount: 0.6, light: p.light, lightning: [], props: [], sketches: [], words: [], camera: [], drift: "in", shots: undefined,
  actors: [...(p.who ? [{ kind: "person", id: "who", x: 30, y: 62, scale: 1, rotate: 0, facing: "right", layer: "mid", actions: [], pose: p.pose, feel: p.feel, ...p.who }] : []), ...(["arrive", "lunge", "chase"].includes(p.act) ? [{ kind: "creature", creature: p.creature, x: p.who ? 76 : 50, y: 58, scale: 0.55, rotate: 0, facing: "left", layer: "back", rage: 0.1, actions: [{ at: abs(0.5), do: "scale", to: 0.66, dur: 1.2, ease: "smooth" }] }] : [])],
  scares: [{ at: p.at, kind: p.act, creature: p.creature, target: p.who ? "who" : undefined }], mood: p.mood, transition: p.transition, sounds: p.sounds, captions: p.captions, still: p.still, line: p.line,
});
const ending = scene({
  id: "ending",
  summary: `How a horror episode ends: the creature fully seen, acting, and held on a strong last picture (never a fade to nothing). At \`at\` it ${Object.entries(ENDINGS).map(([k, v]) => `${v} (${k})`).join(", ")}. Leave 1.5 s or more after \`at\`, with holdSeconds if the words run out. \`line\` is lettered over the last picture.`,
  schema: z.strictObject({ creature: CreatureSchema, act: one(SCARES, "arrive"), at: at.default(0.45), who: Look.optional(), pose: one(POSES, "stand"), feel: one(FEELS, "scared"), place: one(PLACES, "void"), time: one(TIMES, "night"), weather: one(WEATHER, "none"), light: LightSchema.default({ kind: "moon", x: 50, y: 38, on: undefined, radius: 1.3, strength: 1 }), line: optText(50), ...base }),
  examples: [{ creature: { name: "The Tollkeeper", body: "gaunt", head: "lantern" }, act: "grab", at: "paid", who: { outfit: "raincoat", hair: "bun", holding: "lantern" }, place: "tunnel", line: "Exact change only", mood: "panic" }],
  enliven: (c) => direct({ ...c, last: true, params: finale(c.params, c.abs) as any }).map((q) => ({ scene: "stage", ...q })),
  draw(c) { // outside a video: whatever the director would be showing now
    const t0 = -c.cue("@0"), pics = direct({ ...c, last: true, cast: c.params.creature, abs: (t: number) => fixed(t0 + t), params: finale(c.params, (t) => fixed(t0 + t)) as any }), k = pics.findLastIndex((q) => q.t <= c.t + 1e-6), q = pics[Math.max(0, k)]!;
    const s = scenes.find((x) => x.id === (q.scene ?? "stage"))!; s.draw({ ...c, t: c.t - q.t, dur: (pics[k + 1]?.t ?? c.dur) - q.t, params: q.params, cue: (a, f) => c.cue(a, f) - q.t, cast: c.params.creature });
  },
  sounds: (c) => scareSounds({ kind: c.params.act } as any, c.cue(c.params.at)),
});
void itemBase; void ({} as Creature);
export const scenes: SceneDef[] = [stage, ending, roulette, reveal, stats, closeup, written, passage, shadow, card];
