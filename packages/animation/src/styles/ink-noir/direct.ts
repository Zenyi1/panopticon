import { cover } from "../../engine/direct.ts";
import { clamp, rng } from "../../engine/math.ts";
import type { DirectCtx, Directed } from "../../engine/style.ts";
import { resolve } from "./creature.ts";
import { isInside } from "./places.ts";
import { SCARE_LENGTH, stirsFor, type Live, type ScareKind, type Stir } from "./scares.ts";
import { blocking, heightOf } from "./stage.ts";

/** The monster of the episode: the one the wheel picks, or the one met most. */
export const inkCast = (beats: { template: string; params: any }[]) => {
  for (const b of beats) if (b.template === "roulette") return b.params.entries.find((e: any) => e.name.toLowerCase() === b.params.landOn.toLowerCase()) ?? null;
  const seen = beats.flatMap(({ params: p }) => [p.creature, p.follower, p.becomes, ...(p.actors ?? []).filter((a: any) => a.kind === "creature").map((a: any) => a.creature)]).filter(Boolean), count = (n: string) => seen.filter((s: any) => s.name === n).length;
  return seen.sort((a: any, b: any) => count(b.name) - count(a.name))[0] ?? null;
};
const lookOf = (it: any) => it && Object.fromEntries(["outfit", "hat", "hair", "holding", "build", "age", "beard", "shade"].map((k) => [k, it[k]]));

/** Cuts a described stage into pictures: closer on whoever does something, back again, a scare where one is asked for, and never long without news. */
export const direct = (c: DirectCtx<any>): Directed[] => {
  let p = c.params; const dur = c.dur, cast = c.cast as any, r = rng("direct", c.seed, c.index), cue = (a: any) => c.cue(a), at = (t: number) => clamp(t, 0, dur);
  const { items } = blocking(c as any, 0), person = items.findIndex((x: any) => x.kind === "person"), beast = items.findIndex((x: any) => x.kind === "creature"), edgy = ["uneasy", "dread", "panic", "silence"].includes(p.mood);
  const scares: { kind: ScareKind; t: number; spec: any; target: number }[] = p.scares.map((s: any) => ({ kind: s.kind, t: at(cue(s.at)), spec: s.creature ?? (items[beast] as any)?.creature ?? cast, target: s.target ? items.findIndex((x: any) => x.id === s.target) : person })).filter((s: any) => s.spec).sort((a: any, b: any) => a.t - b.t);
  // the last picture of a video is the creature, seen whole, doing something
  if (c.last && !p.still && !scares.length && cast && dur > 2.3) scares.push({ kind: "arrive", t: Math.max(dur * 0.4, dur - 2.3), spec: cast, target: person });
  const out: Directed[] = [], put = (t: number, params: any, o: Partial<Directed> = {}) => { out.push({ t, params, ...o }); };
  const face = (t: number, spec: any, extra: any = {}): [number, any, Partial<Directed>] => [t, { subject: "creature-face", look: undefined, creature: spec, prop: "key", label: undefined, feel: "blank", feelAfter: "scared", changeAt: c.abs(t + 0.08), clawed: false, place: p.place, mood: p.mood, sounds: p.sounds, captions: p.captions, still: false, rush: true, line: p.line, ...extra }, { scene: "closeup" }];
  const onWords = p.words.some((w: any) => p.sketches.some((s: any) => w.x > s.x - s.size / 2 && w.x < s.x + s.size / 2 && w.y < s.y + 3 && w.y > s.y - s.size * 0.62)); // lettering that labels a drawing must stay on it
  const stirs: Stir[] = [];

  const stir = (t: number) => { const haunted = edgy && cast && beast < 0 && !scares.length && !c.last && !stirs.some((s) => s.kind === "glimpse") && p.mood !== "silence", pool = stirsFor(p.place, p.weather, haunted); if (stirs.some((s) => Math.abs(cue(s.at) - t) < 1.2)) return; stirs.push({ at: c.abs(t), kind: pool[(c.seed + stirs.length * 7 + c.index) % pool.length]!, side: r.chance(0.5) ? 1 : -1 }); };

  const pictures = (a: number, b: number, after: { target: number } | null) => cover({ c, p, items, r, quiet: 1.85, cycle: ["close", "medium", "low", "close", "high"], at: (t) => blocking(c as any, t), height: heightOf as any, locked: onWords, letters: p.words.map((w: any) => ({ from: cue(w.at), to: w.until === undefined ? dur + 1 : cue(w.until) })), put, out, stir, stirs, whip: p.mood === "panic" ? 0.4 : 0 }, a, b, after);
  let from = 0, after: { target: number } | null = null;
  scares.forEach((s, n) => {
    const t = Math.max(s.t, from), next = scares[n + 1]?.t ?? dur, final = c.last && n === scares.length - 1; let to = Math.min(next, t + SCARE_LENGTH[s.kind]); if (dur - to < 0.8 || final) to = Math.min(next, dur); if (to - t < 0.35) return;
    pictures(from, t, after);
    const actor = beast >= 0 && (items[beast] as any).creature.name === s.spec.name ? beast : -1, live = (step: number): Live => ({ kind: s.kind, at: c.abs(t), spec: s.spec, target: s.target, actor, step }), base = { ...p, stirs: [], camera: [], frame: undefined, words: final ? [] : p.words }, left = to - t, tell = s.target >= 0;
    const cr = resolve(s.spec), blind = (cr.eyes === 0 || cr.eyeSize < 0.4) && cr.mouth === "none"; if (s.kind === "face" && blind) { s.kind = "lunge"; }
    const withFace = (k: number) => { if (blind) return; if (left > k + 0.45) put(...face(t + k, s.spec)); };
    if (s.kind === "face") put(...face(t, s.spec));
    else if (s.kind === "lunge") { put(t, { ...base, camera: p.camera.filter((m: any) => cue(m.at) <= t), scare: live(0) }); withFace(0.62); }
    else if (s.kind === "behind") { put(t, { ...base, frame: "medium", onItem: s.target, scare: live(0), turned: true }, { transition: "smash" }); if (tell && left > 1.5) put(t + 1.05, { ...base, frame: "close", onItem: s.target, scare: live(1), turned: true, shaken: true }); if (final) withFace(1.9); }
    else if (s.kind === "grab") { put(t, { ...base, frame: tell ? "wide" : undefined, onItem: s.target, scare: live(0) }); if (final) withFace(1.15); }
    else if (s.kind === "closer") { put(t, { ...base, scare: live(0) }); withFace(1.48); }
    else if (s.kind === "chase") {
      if (!isInside(p.place) && p.place !== "void") put(t, { through: ["road", "platform"].includes(p.place) ? "street" : p.place, time: p.time, weather: p.weather, who: tell ? lookOf(items[s.target]) : undefined, gait: "run", feel: "scared", feelAfter: "shocked", follower: s.spec, noticeAt: c.abs(t), gapFrom: 62, gapTo: 24, direction: c.seed % 2 ? "left" : "right", speed: 1.5, light: p.light.kind === "torch" ? "torch" : "lamp", mood: p.mood, sounds: p.sounds, captions: p.captions, still: true, chase: c.abs(t) }, { scene: "passage", transition: "whip" });
      else put(t, { ...base, frame: "wide", onItem: s.target, scare: live(0) }, { transition: "whip" });
      if (left > 2) put(...face(t + Math.max(1.3, left - 1), s.spec));
    }
    else if (s.kind === "swarm") { put(t, { ...base, scare: live(0) }); if (final) withFace(1.7); }
    else { put(t, { ...base, scare: live(0) }, { transition: "smash" }); if (left > 1.9) put(t + Math.min(1.05, left * 0.45), { ...base, scare: live(1) }); withFace(Math.max(1.15, Math.min(left - 0.95, 2.2))); }
    if (s.kind === "grab" && tell) p = { ...p, actors: p.actors.map((x: any) => (x === items[s.target] ? { ...x, actions: [...x.actions, { at: c.abs(t), do: "vanish", how: "cut", dur: 0 }] } : x)) }; // taken is taken
    from = to; after = s.kind === "grab" ? null : { target: s.target };
  });
  if (from < dur - 0.05) pictures(from, dur, after);
  return out.sort((a, b) => a.t - b.t);
};
