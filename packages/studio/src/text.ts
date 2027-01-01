/** Counting, comparing and patching scripts. No outside services here. */
import { createHash } from "node:crypto";
import { type ChannelConfig, type Script, type Store } from "@pan/core";
import { toSpeech } from "@pan/voice";
import { isExplainer, REST } from "./explainer.ts";

export const hashOf = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
export const narrationOf = (s: Script) => s.beats.map((b) => b.narration.trim()).join(" ");
export const holdOf = (s: Script) => s.beats.reduce((n, b) => n + (b.holdSeconds ?? 0), 0);

/** Words as the voice says them: "1,234" counts as six. */
export const spokenWords = (text: string, language = "en-us") => toSpeech(text, language).reduce((n, w) => n + (w.say.match(/[\p{L}\p{N}'’]+/gu)?.length ?? 0), 0);

// ------------------------------------------------------------------ length
/** TikTok only pays for videos longer than a minute, whatever the channel file says. */
export function lengthRange(c: ChannelConfig) {
  const min = Math.max(61.5, c.targetSeconds.min);
  return { min, max: Math.max(c.targetSeconds.max, min + 8) };
}
/** Spoken words per minute over the whole video, pauses included. Explanations are heard once and need thinking time. */
export const wpmRange = (c: ChannelConfig) => isExplainer(c) ? { min: 160, max: 180 } : { min: 175, max: 205 };
/** Silence a script of this channel is expected to hold. */
export const restOf = (c: ChannelConfig) => isExplainer(c) ? REST.typical : 0;
/** Where the voice itself should be, without the silences. Inside `from`..`to` the channel's own speed stands. */
const aims = (c: ChannelConfig) => isExplainer(c) ? { from: 172, to: 180, low: 175, high: 177 } : { from: 180, to: 200, low: 184, high: 196 };
const paceKey = (c: ChannelConfig) => `studio:pace:${c.voice.id}`;
/** Words per second at speed 1. Starts as an estimate and is measured from then on. */
const natural = (store: Store, c: ChannelConfig) => Number(store.setting(paceKey(c))) || 2.75;
/** The channel's speed, moved only when that voice would otherwise leave the range. */
export function readingSpeed(store: Store, c: ChannelConfig) {
  const wpm = natural(store, c) * c.voice.speed * 60, a = aims(c), aim = wpm < a.from ? a.low : wpm > a.to ? a.high : wpm;
  return Number(Math.min(1.35, Math.max(0.8, c.voice.speed * aim / wpm)).toFixed(3));
}
/** Spoken words per second for this voice, pauses included. */
export const pace = (store: Store, c: ChannelConfig) => natural(store, c) * readingSpeed(store, c);
export function recordPace(store: Store, c: ChannelConfig, script: Script, durationSec: number, speed: number) {
  const wps = spokenWords(narrationOf(script), c.language) / Math.max(1, durationSec - holdOf(script)) / speed;
  if (wps < 1 || wps > 6) return;
  const old = Number(store.setting(paceKey(c)));
  store.setSetting(paceKey(c), (old ? old * 0.6 + wps * 0.4 : wps).toFixed(3));
}
export const predictSeconds = (store: Store, c: ChannelConfig, s: Script) => spokenWords(narrationOf(s), c.language) / pace(store, c) + holdOf(s);

// -------------------------------------------------------------- similarity
const STOP = new Set("a an the and or but if of to in on at by for with from into as is are was were be been being it its this that these those he she they them his her their i you we my your our me him us not no so do does did had has have will would can could one there then than when what who how why which all out up down about just only more very every".split(" "));
export const words = (s: string) => s.normalize("NFKD").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const content = (s: string) => new Set(words(s).filter((w) => !STOP.has(w) && w.length > 2).map((w) => w.replace(/(ies|es|s|ed|ing)$/, "")));
const grams = (s: string, n: number) => { const w = words(s), out = new Set<string>(); for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" ")); return out; };
const shared = <T>(a: Set<T>, b: Set<T>) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };

/** Share of the shorter text's four-word phrases that also appear in the other. */
export function textOverlap(a: string, b: string) {
  const x = grams(a, 4), y = grams(b, 4), m = Math.min(x.size, y.size);
  return m ? shared(x, y) / m : 0;
}
/** Two pitches about the same thing, even in different words. */
export function ideaOverlap(a: { title: string; premise: string }, b: { title: string; premise: string }) {
  const x = content(`${a.title} ${a.premise}`), y = content(`${b.title} ${b.premise}`), m = Math.min(x.size, y.size);
  const tx = content(a.title), ty = content(b.title), tm = Math.min(tx.size, ty.size);
  return Math.max(m >= 6 ? shared(x, y) / m : 0, tm >= 2 ? shared(tx, ty) / Math.max(tx.size, ty.size) : 0);
}

/** What a shot looks like: its template plus the choices inside it, ignoring timing, wording and exact positions. */
function look(scene: Script["beats"][number]["scene"]): Set<string> {
  const out = new Set<string>();
  const walk = (v: unknown, key: string) => {
    if (typeof v === "string") { if (!/^(id|on|follow|name|tex|note|at|.*At|text|label|title|caption|mood|transition)$/.test(key) && v.length <= 24 && !v.includes(" ")) out.add(`${key}=${v}`); }
    else if (Array.isArray(v)) { out.add(`${key}#${v.length}`); v.forEach((x) => walk(x, key)); }
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(scene.params, "");
  return out;
}
const shotLikeness = (a: Script["beats"][number]["scene"], b: typeof a) => {
  if (a.template !== b.template) return 0;
  const x = look(a), y = look(b), all = x.size + y.size - shared(x, y);
  return all ? 0.25 + 0.75 * (shared(x, y) / all) : 1;
};
/** 0..1: how much of one storyboard can be laid over the other in order. */
export function sceneOverlap(a: Script, b: Script) {
  let row = new Array<number>(b.beats.length + 1).fill(0);
  for (const x of a.beats) {
    const next = [0];
    b.beats.forEach((y, j) => next.push(Math.max(row[j + 1]!, next[j]!, row[j]! + shotLikeness(x.scene, y.scene))));
    row = next;
  }
  return row.at(-1)! / Math.max(a.beats.length, b.beats.length);
}

// ----------------------------------------------------------------- patches
export interface Patch { title?: string; description?: string; remove?: string[]; beats: (Script["beats"][number] & { after?: string })[] }
/** Applies changed, added and removed beats to a script. */
export function applyPatch(s: Script, p: Patch): Script {
  const gone = new Set(p.remove ?? []);
  const beats = s.beats.filter((b) => !gone.has(b.id));
  for (const { after, ...b } of p.beats) {
    const i = beats.findIndex((x) => x.id === b.id);
    if (i >= 0) { beats[i] = b; continue; }
    const k = after ? beats.findIndex((x) => x.id === after) : beats.length - 1;
    beats.splice(k < 0 ? beats.length : k + 1, 0, b);
  }
  return { ...s, title: p.title ?? s.title, description: p.description ?? s.description, beats: beats.length ? beats : s.beats };
}
