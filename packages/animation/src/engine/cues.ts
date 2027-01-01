import type { WordTiming } from "@pan/core";
import { clamp } from "./math.ts";

const letters = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** "stairs +0.5" -> { phrase: "stairs", plus: 0.5 } */
export const parseCue = (s: string) => {
  const m = s.match(/^(.*?)(?:\s*([+-]\d*\.?\d+)\s*s?)?$/s)!;
  return m[1]!.trim() ? { phrase: m[1]!.trim(), plus: m[2] ? clamp(Number(m[2]), -10, 10) : 0 } : { phrase: s, plus: 0 };
};
/** Where the phrase starts, as a word index, matching whole words from the left. -1 when absent. */
const findWords = (words: string[], phrase: string): number => phraseIn(words, phrase)[0];
/** First and last word of the phrase. */
const phraseIn = (words: string[], phrase: string): [number, number] => {
  const want = letters(phrase), L = words.map(letters);
  if (!want) return [-1, -1];
  for (let i = 0; i < L.length; i++) {
    if (!L[i]) continue;
    let acc = "", j = i;
    for (; j < L.length && acc.length < want.length; j++) acc += L[j];
    if (acc === want || (acc.startsWith(want) && want.length >= 4)) return [i, j - 1];
  }
  return [-1, -1];
};
export const cueInNarration = (narration: string, cue: string) => findWords(narration.split(/[\s—–-]+/), parseCue(cue).phrase) >= 0 || findWords(narration.split(/\s+/), parseCue(cue).phrase) >= 0;

export type At = number | string;
/** Visit every cue in params: any property called `at` or ending in `At`. */
const isCue = (k: string) => k === "at" || k.endsWith("At") || k === "until" || k === "draw" || k === "lightning";
export const walkCues = (v: unknown, f: (cue: At, path: string) => void, path = "params"): void => {
  if (Array.isArray(v)) v.forEach((x, i) => walkCues(x, f, `${path}[${i}]`));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) {
    if (isCue(k) && (typeof x === "string" || typeof x === "number")) f(x, `${path}.${k}`);
    else if (isCue(k) && Array.isArray(x)) x.forEach((c, i) => { if (typeof c === "string") f(c, `${path}.${k}[${i}]`); }); // number pairs are positions
    else walkCues(x, f, `${path}.${k}`);
  }
};
/** A moment fixed in seconds from the start of the beat, for cues that must survive being moved to another shot. */
export const fixed = (sec: number) => `@${sec.toFixed(3)}`;
/** A copy of params with every numeric cue replaced. */
export const mapCues = <T>(v: T, f: (n: number) => At): T => {
  if (Array.isArray(v)) return v.map((x) => mapCues(x, f)) as T;
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, isCue(k) && typeof x === "number" ? f(x) : k === "lightning" && Array.isArray(x) ? x.map((q) => (typeof q === "number" ? f(q) : q)) : isCue(k) ? x : mapCues(x, f)])) as T;
};
/** How long the words of a cue take to say, in seconds; null for cues that are not words of this beat. */
export const spokenFor = (at: At | undefined, words: WordTiming[]): number | null => {
  if (typeof at !== "string" || at[0] === "@") return null; const [i, j] = phraseIn(words.map((w) => w.text), parseCue(at).phrase); return i < 0 ? null : Math.max(0.1, words[j]!.end - words[i]!.start);
};
/** Whoever vanishes or walks out on a word has gone by the time the word is over; a long way out is started a little early rather than run. */
export const punctual = <T>(v: T, words: WordTiming[], cue: (a: At) => number): T => {
  if (Array.isArray(v)) return v.map((x) => punctual(x, words, cue)) as T;
  if (!v || typeof v !== "object") return v; const o = v as any;
  if (!Array.isArray(o.actions)) return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, x && typeof x === "object" ? punctual(x, words, cue) : x])) as T;
  const broad = (o.kind === "creature" ? 30 : 12) * (o.scale ?? 1) + 6;
  return { ...o, actions: o.actions.map((a: any) => {
    const out = a.do === "move" && a.x !== undefined && (a.x <= -4 || a.x >= 104), said = a.do === "vanish" || out ? spokenFor(a.at, words) : null; if (said === null) return a;
    const end = Math.max(0.1, said - 0.04); if (a.do === "vanish") return a.dur > end ? { ...a, dur: end } : a;
    const x = a.x < 50 ? Math.min(a.x, -broad) : Math.max(a.x, 100 + broad), t = cue(a.at), early = Math.min(t, Math.max(0, Math.min(0.7, a.dur - end)));
    return { ...a, x, at: early > 0 ? fixed(t - early) : a.at, dur: Math.min(a.dur, end + early) };
  }) };
};
/** Turns cues into seconds from the start of the shot. Numbers are fractions of the shot; text is spoken words. */
export const cueResolver = (dur: number, words: WordTiming[], narration: string, params: unknown) => {
  const memo = new Map<string, number>();
  const texts: string[] = [];
  walkCues(params, (c) => { if (typeof c === "string" && !texts.includes(c)) texts.push(c); });
  const nar = narration.split(/\s+/);
  return (at: At | undefined, fallback = 0): number => {
    if (at === undefined) return fallback * dur;
    if (typeof at === "number") return clamp(at) * dur;
    const hit = memo.get(at);
    if (hit !== undefined) return hit;
    const { phrase, plus } = parseCue(at);
    let t: number;
    const i = findWords(words.map((w) => w.text), phrase);
    if (i >= 0) t = words[i]!.start;
    else {
      const j = findWords(nar, phrase);
      if (j >= 0) {
        const f = nar.slice(0, j).join(" ").length / Math.max(1, narration.length);
        const a = words[0]?.start ?? 0, b = words[words.length - 1]?.end ?? dur;
        t = a + f * (b - a);
      } else t = (dur * (texts.indexOf(at) + 1)) / (texts.length + 1.5); // still previews have no narration
    }
    t = clamp(t + plus, 0, dur);
    memo.set(at, t);
    return t;
  };
};
