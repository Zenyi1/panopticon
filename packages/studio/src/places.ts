/** Finding and changing exact places in a script, leaving everything else byte for byte as it was. */
import type { SceneSpec, Script } from "@pan/core";
import { words } from "./text.ts";

/** "title", "description" or a beat id. */
export type Place = string;
/** `onScreen` set: replaces that lettering. Otherwise `text` replaces the whole title, description or narration line. */
export interface Fix { where: Place; onScreen?: string; text: string }

const CUE = /^(at|.*At)$/;
/** Keys that never hold lettering, whatever their value looks like. */
const NOT_TEXT = /^(at|.*At|id|on|follow|d|fill|line|colou?r|mood|transition|sfx|template|type|do|how|kind|prop|place|setting|rider)$/;
/** Lettering a viewer can read, as opposed to ids and choices such as "rowing-boat". */
const readable = (key: string, v: string) => !NOT_TEXT.test(key) && v.trim().length > 1 && (/^(text|title|label|heading|name|epithet|thought|note|tex|stats|facts|caption|sub|subtitle|after|before|dates|quote)$/.test(key) || /[\s\d]|^\p{Lu}/u.test(v.trim()));

const mapStrings = (v: unknown, key: string, f: (key: string, v: string) => unknown): unknown =>
  typeof v === "string" ? f(key, v) : Array.isArray(v) ? v.map((x) => mapStrings(x, key, f)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapStrings(x, k, f)])) : v;
const strings = (scene: SceneSpec, want: (key: string, v: string) => boolean) => { const out: string[] = []; mapStrings(scene.params, "", (k, v) => { if (want(k, v)) out.push(v); return v; }); return out; };

export const lettering = (scene: SceneSpec) => [...new Set(strings(scene, readable))];
/** Ids and choices, which say what is drawn. */
export const drawn = (scene: SceneSpec) => [...new Set(strings(scene, (k, v) => !readable(k, v) && !/^(at|.*At|d|sfx|id|on|follow|fill|line|transition)$/.test(k) && v.length > 1))];

/** Parameters that only an animator cares about. */
const TECHNICAL = /^(d|fill|line|colou?r|transition|sfx|sounds?|captions|id)$/;
/** A shot in words: who and what is there, what they do and when. No coordinates, sizes or colours. */
export function plainShot(scene: SceneSpec): string {
  const say = (v: unknown, key: string): string => {
    if (/^(at|.*At)$/.test(key)) return typeof v === "string" ? `when "${v}" is said` : typeof v === "number" ? `${Math.round(v * 100)}% into the shot` : "";
    if (TECHNICAL.test(key) && key !== "id") return "";
    if (typeof v === "string") return v.trim() ? `${key}: ${v}` : "";
    if (v === true) return key;
    if (Array.isArray(v)) { const xs = v.map((x) => typeof x === "string" ? x : say(x, "")).filter(Boolean); return xs.length ? `${key ? `${key}: ` : ""}${xs.join("; ")}` : ""; }
    if (v && typeof v === "object") { const xs = Object.entries(v).map(([k, x]) => say(x, k)).filter(Boolean); return xs.length ? `${key ? `${key} ` : ""}(${xs.join(", ")})` : ""; }
    return "";
  };
  return `${scene.template} ${say(scene.params ?? {}, "")}`.trim();
}

const norm = (s: string) => ` ${words(s).join(" ")} `;
/** Every place whose words contain the phrase. Very short phrases say too little to search for. */
export function placesWith(s: Script, phrase: string): Place[] {
  const p = norm(phrase);
  if (words(phrase).length < 3) return [];
  return [...(norm(s.title).includes(p) ? ["title"] : []), ...(norm(s.description).includes(p) ? ["description"] : []),
    ...s.beats.filter((b) => [b.narration, ...lettering(b.scene)].some((t) => norm(t).includes(p))).map((b) => b.id)];
}
/** Accepts "Beat b16", "B16" or "Description"; null when it names nothing in this script. */
export function toPlace(s: Script, where: string): Place | null {
  const w = where.trim().toLowerCase();
  if (w === "title" || w === "description") return w;
  return s.beats.find((b) => b.id.toLowerCase() === w || w.split(/[^\w-]+/).includes(b.id.toLowerCase()))?.id ?? (/^(title|description)\b/.exec(w)?.[1] ?? null);
}

// -------------------------------------------------------------------- cues
const letters = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const cueWords = (s: string) => s.split(/[\s—–-]+/).map(letters).filter(Boolean);
/** Index of the word at which a quoted cue starts, or -1. */
function cueAt(narration: string, cue: string): number {
  const want = letters(cue.replace(/\s*[+-]\d*\.?\d+\s*s?$/, "")), w = cueWords(narration);
  if (!want) return -1;
  return w.findIndex((_, i) => { let acc = ""; for (let j = i; j < w.length && acc.length < want.length; j++) acc += w[j]; return acc === want || (want.length >= 4 && acc.startsWith(want)); });
}
/** An action tied to a word that is no longer spoken keeps its moment as a fraction of the shot. */
export const recue = (scene: SceneSpec, before: string, after: string): SceneSpec => ({
  ...scene, params: mapStrings(scene.params, "", (k, v) => {
    if (!CUE.test(k) || cueAt(after, v) >= 0) return v;
    const i = cueAt(before, v);
    return i < 0 ? v : Number((i / Math.max(1, cueWords(before).length)).toFixed(2));
  }) as Record<string, unknown>,
});

/** Applies fixes to the allowed places only. The same lettering is changed wherever it appears. */
export function applyFixes(s: Script, fixes: Fix[], allowed: ReadonlySet<Place>): Script {
  let out = s;
  const beat = (id: string, f: (b: Script["beats"][number]) => Script["beats"][number]) => { out = { ...out, beats: out.beats.map((b) => (b.id === id ? f(b) : b)) }; };
  for (const x of fixes) {
    const where = toPlace(out, x.where), text = x.text.replace(/\s+/g, " ").trim();
    if (!where || !allowed.has(where) || !text) continue;
    if (x.onScreen) {
      const from = x.onScreen.trim(), b = out.beats.find((y) => y.id === where);
      if (!b || !lettering(b.scene).some((t) => t.trim() === from)) continue;
      out = { ...out, beats: out.beats.map((y) => lettering(y.scene).some((t) => t.trim() === from) ? { ...y, scene: { ...y.scene, params: mapStrings(y.scene.params, "", (k, v) => (readable(k, v) && v.trim() === from ? text : v)) as Record<string, unknown> } } : y) };
    } else if (where === "title") out = { ...out, title: text.slice(0, 100) };
    else if (where === "description") out = { ...out, description: text };
    else beat(where, (b) => (b.narration === text ? b : { ...b, narration: text, scene: recue(b.scene, b.narration, text) }));
  }
  return out;
}
