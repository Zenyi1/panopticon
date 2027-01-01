import { MOODS } from "@pan/core";
import { clamp, rng, type Rng } from "../engine/math.ts";

export type Mood = (typeof MOODS)[number];
/** What the music is asked to do from `start` on. */
export interface Ask { start: number; mood: Mood; energy: number }
/** Something the picture does that the music should land with; w 0..1. */
export interface Hit { at: number; w: number }
export interface Section { start: number; end: number; mood: Mood; energy: number; index: number }
/** One beat of the music. */
export interface Beat {
  t: number; d: number; /** place in the bar, and the bar in its section */ i: number; bar: number; /** beats in the bar */ meter: number;
  section: Section; mood: Mood; /** 0..1 */ e: number; chord: Chord; next: Chord; /** first beat of a chord, and how long the chord lasts */ fresh: boolean; hold: number;
  /** starts a section or sits on a cut of the script */ anchor: boolean; /** 0..1 over the last seconds before the climax */ build: number; after: boolean;
}
/** Semitones above the tonic; the first is the bass. */
export interface Chord { name: string; root: number; notes: number[] }
export interface Plan { seed: number; dur: number; root: number; tempo: number; meter: number; sections: Section[]; beats: Beat[]; /** the moment the whole video leads to */ climax: number; /** music stops dead from here to the climax */ hush: number; /** last note */ finish: number; hits: Hit[]; scale: (m: Mood) => number[]; r: Rng }

const CHORDS: Record<string, [number, number[]]> = {
  i: [0, [0, 3, 7]], iv: [5, [0, 3, 7]], v: [7, [0, 3, 7]], V: [7, [0, 4, 7]], VI: [8, [0, 4, 7]], III: [3, [0, 4, 7]], VII: [10, [0, 4, 7]], bII: [1, [0, 4, 7]], iio: [2, [0, 3, 6]], i9: [0, [0, 3, 7, 14]], tri: [6, [0, 4, 7]],
  I: [0, [0, 4, 7]], ii: [2, [0, 3, 7]], iii: [4, [0, 3, 7]], IV: [5, [0, 4, 7]], vi: [9, [0, 3, 7]], II: [2, [0, 4, 7]], IV7: [5, [0, 4, 7, 11]], I9: [0, [0, 4, 7, 14]], V7: [7, [0, 4, 7, 10]], bVII: [10, [0, 4, 7]], ivm: [5, [0, 3, 7]], Vs: [7, [0, 5, 7]], vii: [11, [0, 3, 6]],
};
export const chord = (name: string): Chord => { const [root, q] = CHORDS[name]!; return { name, root, notes: q.map((k) => root + k) }; };
const PROG: Record<Mood, string[]> = {
  none: ["i"], dread: ["i bII i iio", "i i bII v", "i tri i bII", "i VI bII i"], tension: ["i VI iv V", "i iv i V", "i VII VI V", "i9 VI iio V"], chase: ["i i VI V", "i VII i V", "i bII i V", "i III VI V"],
  sneaky: ["i iv i V7", "i i iio V7", "i VI iio V7"], playful: ["I IV V I", "I vi ii V7", "I I IV V7", "I II V7 I", "I V7 I V7"], curious: ["I9 II I9 iii", "I iii IV Vs", "I II vi Vs", "vi IV I Vs"], driving: ["vi IV I V", "I V vi IV", "I IV vi V", "ii IV I V"],
  wonder: ["IV7 V iii vi", "I iii IV ivm", "I V IV7 V", "IV7 I9 V vi"], triumph: ["I V vi IV", "I IV V I", "I bVII IV I", "IV V I I"], sad: ["i VI III VII", "i iv VI V", "i v VI iv", "VI VII i i"],
};
const SCALE: Record<Mood, number[]> = {
  none: [0, 2, 3, 5, 7, 8, 11], dread: [0, 1, 3, 5, 7, 8, 11], tension: [0, 2, 3, 5, 7, 8, 11], chase: [0, 2, 3, 5, 7, 8, 11], sneaky: [0, 2, 3, 5, 7, 8, 11], sad: [0, 2, 3, 5, 7, 8, 10],
  playful: [0, 2, 4, 5, 7, 9, 11], curious: [0, 2, 4, 6, 7, 9, 11], driving: [0, 2, 4, 5, 7, 9, 11], wonder: [0, 2, 4, 6, 7, 9, 11], triumph: [0, 2, 4, 5, 7, 9, 11],
};
/** Bars per chord change slowly where time should drag. */
const SLOW: Mood[] = ["dread", "none"];

/** Lays bars, chords and the big moments over the cuts of a video. `cuts` are where the script changes picture. */
export const planMusic = (o: { dur: number; seed: number; asks: Ask[]; cuts: number[]; hits: Hit[]; tempo: [number, number]; root: [number, number]; meters?: number[] }): Plan => {
  const { dur, seed } = o, r = rng("score", seed), finish = Math.max(0.2, dur - Math.min(1.3, dur * 0.2));
  const hits: Hit[] = []; for (const h of [...o.hits].filter((h) => h.at >= 0 && h.at < dur - 0.05).sort((a, b) => b.w - a.w || b.at - a.at)) if (!hits.some((q) => Math.abs(q.at - h.at) < 1.6)) hits.push(h);
  hits.sort((a, b) => a.at - b.at);
  const late = hits.filter((h) => h.at > dur * 0.6 && h.at < dur - 0.25 && h.w >= 0.6), top = Math.max(0, ...late.map((h) => h.w)), /* of moments about as big, the last */ climax = late.filter((h) => h.w >= top - 0.15).at(-1)?.at ?? [...o.cuts].reverse().find((c) => c < dur - 1.2 && c > dur * 0.5) ?? finish;
  // sections: stretches that ask for the same thing
  const sections: Section[] = [];
  for (const a of o.asks) { const last = sections[sections.length - 1]; if (last && last.mood === a.mood && Math.abs(last.energy - a.energy) < 0.12) continue; if (last) last.end = a.start; sections.push({ start: a.start, end: dur, mood: a.mood, energy: a.energy, index: sections.length }); }
  if (!sections.length) sections.push({ start: 0, end: dur, mood: "tension", energy: 0.5, index: 0 }); sections[0]!.start = 0;
  const must = new Set([...sections.map((s) => s.start), ...hits.filter((h) => h.w >= 0.7).map((h) => h.at), climax].filter((t) => t > 0.3 && t < dur - 0.2)), wish = [...new Set([...o.cuts.filter((t) => t > 0.3 && t < dur - 0.3), ...must])].sort((a, b) => a - b);
  // the tempo at which most cuts already fall on a beat; the seed chooses among the best
  const miss = (bpm: number) => { const b = 60 / bpm; let s = 0, last = 0; for (const t of wish) { const n = (t - last) / b, e = Math.abs(n - Math.round(n)) / Math.max(1, n); if (must.has(t) || e < 0.045) { s += e; last = t; } else s += 0.06; } return s; };
  const options = Array.from({ length: 41 }, (_, i) => o.tempo[0] + ((o.tempo[1] - o.tempo[0]) * i) / 40).map((bpm) => ({ bpm, m: miss(bpm) })).sort((a, b) => a.m - b.m).slice(0, 5), tempo = r.pick(options).bpm, beat = 60 / tempo;
  const anchors = [0]; for (const t of wish) { const last = anchors[anchors.length - 1]!, n = Math.max(1, Math.round((t - last) / beat)); if (t - last < beat * 0.6 && !must.has(t)) continue; if (must.has(t) || Math.abs((t - last) / n / beat - 1) < 0.05) { if (t - last < 0.16) continue; anchors.push(t); } }
  const root = r.int(...o.root), meter = r.pick(o.meters ?? [4]), lines = new Map<Mood, string[]>(), prog = (m: Mood) => { if (!lines.has(m)) lines.set(m, r.pick(PROG[m]).split(" ")); return lines.get(m)!; };
  for (const m of MOODS) prog(m); // drawn in a fixed order, so one episode is one piece
  const beats: Beat[] = [], count = new Map<Mood, number>(); let bar = 0, i = 0, sec = -1;
  anchors.forEach((a, k) => {
    const to = anchors[k + 1] ?? dur, n = anchors[k + 1] ? Math.max(1, Math.round((to - a) / beat)) : Math.max(1, Math.ceil((to - a) / beat)), d = anchors[k + 1] ? (to - a) / n : beat;
    for (let q = 0; q < n; q++) {
      const t = a + q * d; if (t >= dur - 0.02) break; const section = [...sections].reverse().find((s) => t >= s.start - 0.02)!; if (section.index !== sec) { sec = section.index; bar = 0; i = 0; } else if (q === 0 && i !== 0 && i !== 2) { i = 0; bar++; }
      const m = section.mood, line = prog(m), span = SLOW.includes(m) ? 2 : 1, fresh = i === 0 && bar % span === 0, c = count.get(m) ?? 0; if (fresh) count.set(m, c + 1);
      const at = (fresh ? c : c - 1) % line.length, e = clamp(section.energy * 0.78 + 0.26 * clamp(t / Math.max(1, climax)) ** 1.5), build = t < climax ? clamp(1 - (climax - t) / 4.5) : 0;
      beats.push({ t, d, i, bar, meter, section, mood: m, e: clamp(e + 0.2 * build), chord: chord(line[Math.max(0, at)]!), next: chord(line[(Math.max(0, at) + 1) % line.length]!), fresh, hold: 0, anchor: q === 0, build, after: t > climax + 0.05 });
      if (++i >= meter) { i = 0; bar++; }
    }
  });
  beats.forEach((b, k) => { b.fresh ||= beats[k - 1]?.chord.name !== b.chord.name || beats[k - 1]?.section !== b.section; }); beats.forEach((b, k) => { if (b.fresh) { const e = beats.findIndex((q, j) => j > k && q.fresh); b.hold = (e < 0 ? dur : beats[e]!.t) - b.t; } });
  return { seed, dur, root, tempo, meter, sections, beats, climax, hush: climax - Math.min(0.75, climax * 0.1), finish, hits, scale: (m) => SCALE[m], r };
};
