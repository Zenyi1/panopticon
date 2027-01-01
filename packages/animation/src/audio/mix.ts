import type { Narration, Script } from "@pan/core";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { soundsOf, type Shot } from "../engine/frames.ts";
import { clamp, hash, lerp } from "../engine/math.ts";
import type { StyleDef } from "../engine/style.ts";
import { loadBank } from "./bank.ts";
import { addPan, buf, filter, hall, limit, lufs, SR, type Buf } from "./dsp.ts";
import { planMusic, type Ask, type Hit, type Plan } from "./plan.ts";
import { METERS, perform, ROOT, TEMPO } from "./score.ts";
import { arrange, makeSfx, type Cued } from "./sfx.ts";

const decode = (path: string) => new Promise<Buf>((ok, no) => {
  const p = spawn("ffmpeg", ["-v", "error", "-i", path, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  const out: Buffer[] = []; let err = "";
  p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err += d)); p.on("error", no);
  p.on("close", (c) => { if (c !== 0) return no(new Error(`could not read narration: ${err}`)); const b = Buffer.concat(out); ok(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)))); });
});
const scale = (g: number, ...bs: Buf[]) => { for (const b of bs) for (let i = 0; i < b.length; i++) b[i]! *= g; };
export const TARGET_LUFS = -14;
/** Loudness of the music before it steps back for the voice; plucked notes need more to be noticed than held ones. */
const LEVEL = { dark: -19, comic: -16.5, bright: -18.5 };

/** How much each sound wants the music to land with it. */
const WEIGHT: Record<string, number> = { success: 0.85, sting: 0.8, gong: 0.8, cannon: 0.75, stamp: 0.65, boom: 0.6, thud: 0.5 };
/** Everything there will be to hear apart from the voice, on paper: which sounds when, and the plan of the music. */
export const planSound = (style: StyleDef, script: Pick<Script, "beats">, shots: Shot[], dur: number, seed: number): { cued: Cued[]; plan: Plan } => {
  const events = shots.flatMap((s) => { const tr = s.index ? style.transitions[s.transition] : undefined; return [...soundsOf(shots, s).slice(0, 220).map((e) => ({ ...e, at: s.start + e.at })), ...(tr?.sfx ? [{ at: s.start + tr.sec * 0.4, id: tr.sfx, gain: 0.7 }] : [])]; });
  const cued = arrange(events), starts = shots.filter((s) => s.t0 === 0), finalBeat = shots[shots.length - 1]?.beat, ending = starts.find((s) => s.beat === finalBeat)?.start ?? dur;
  const hits: Hit[] = cued.flatMap((c) => (WEIGHT[c.id] ? [{ at: c.at, w: Math.min(1, WEIGHT[c.id]! * Math.min(1, 0.45 + 0.6 * c.gain) + (c.at >= ending ? 0.2 : 0)) }] : []));
  let given: Ask | undefined; const asks = starts.map((s): Ask => { const m = script.beats[s.beat]?.music; if (m) given = { start: 0, mood: m.mood, energy: m.energy }; const [mood, energy] = style.score.moods[s.params.mood as string] ?? ["tension", 0.4]; return given && s.params.mood !== "silence" ? { ...given, start: s.start } : { start: s.start, mood, energy }; });
  const pal = style.score.palette; return { cued, plan: planMusic({ dur, seed, asks, cuts: starts.map((s) => s.start), hits, tempo: TEMPO[pal], root: ROOT[pal], meters: METERS[pal] }) };
};
/** 0..1, how much is being said at each moment, rising just before the words do. */
export const speaking = (voice: Buf, n: number): Buf => { const out = new Float32Array(n), up = 1 - Math.exp(-1 / (SR * 0.012)), down = 1 - Math.exp(-1 / (SR * 0.2)), ahead = Math.round(SR * 0.05), hold = Math.exp(-1 / (SR * 0.07)); let env = 0, top = 0; for (let i = 0; i < n; i++) { top = Math.max(Math.abs(voice[i + ahead] ?? 0), top * hold); const a = Math.min(1, top * 16); env += (a - env) * (a > env ? up : down); out[i] = env; } return out; };
/** Steps back while someone speaks: a little in the bass, a lot where words are understood (1-4 kHz), some in the air above. */
export const duck = (x: Buf, env: Buf, low: number, mid: number, high: number): Buf => { const a = filter("lp", x, 800, 0.6), c = filter("hp", x, 5000, 0.6), out = new Float32Array(x.length); for (let i = 0; i < x.length; i++) { const e = env[i]!; out[i] = a[i]! * lerp(1, low, e) + c[i]! * lerp(1, high, e) + (x[i]! - a[i]! - c[i]!) * lerp(1, mid, e); } return out; };

/** A second look, word by word: where something still sits on the consonants of a quiet word, it is turned down there by what is missing. */
export const clearWords = (voice: Buf, x: [Buf, Buf], words: { start: number; end: number }[], margin: number) => {
  const pass = (b: Buf) => filter("lp", filter("hp", b, 900, 0.6), 4400, 0.6), /* there and back, so that it lines up with what it is taken from */ band = (b: Buf) => pass(pass(b).reverse()).reverse(), v = band(voice), bands = x.map(band) as [Buf, Buf], g = new Float32Array(voice.length).fill(1), power = (b: Buf, a: number, z: number) => { let s = 0; for (let i = a; i < z; i++) s += b[i]! ** 2; return s / Math.max(1, z - a); };
  for (const w of words) { const a = Math.max(0, Math.round((w.start - 0.02) * SR)), z = Math.min(v.length, Math.round((w.end + 0.02) * SR)); if (z - a < 1000) continue; const over = 10 * Math.log10((power(v, a, z) + 1e-9) / (Math.max(power(bands[0], a, z), power(bands[1], a, z)) + 1e-9)); if (over < margin) { const k = Math.max(0.12, 10 ** ((over - margin) / 20)); for (let i = a; i < z; i++) g[i] = Math.min(g[i]!, k); } }
  const c = 1 - Math.exp(-1 / (SR * 0.015)); for (let i = 1, q = g[0]!; i < g.length; i++) g[i] = q += (g[i]! - q) * c; for (let i = g.length - 2, q = g[g.length - 1]!; i >= 0; i--) g[i] = q += (Math.min(g[i]!, q + 1) - q) * c;
  x.forEach((b, j) => { for (let i = 0; i < b.length; i++) b[i]! -= bands[j]![i]! * (1 - g[i]!); });
};

export interface Stems { voice: Buf; music: [Buf, Buf]; fx: [Buf, Buf]; mix: [Buf, Buf]; cued: Cued[]; plan: Plan }
export const mixSound = async (style: StyleDef, script: Pick<Script, "beats">, shots: Shot[], narration: Narration, seed: number): Promise<Stems> => {
  const dur = narration.durationSec, [raw] = await Promise.all([decode(narration.wavPath), loadBank()]), { cued, plan } = planSound(style, script, shots, dur, seed), n = buf(dur).length, voice = new Float32Array(n); voice.set(raw.subarray(0, n));
  const [mL, mR] = perform(plan, style.score.palette), ml = lufs(mL, mR); if (ml > -60) scale(10 ** ((LEVEL[style.score.palette] - ml) / 20), mL, mR);
  const fL = buf(dur), fR = buf(dur), wL = buf(dur), wR = buf(dur);
  for (const c of cued) { const s = hash(seed, c.id, c.n) & 0xffffff, x = makeSfx(c.id, s, { n: c.n, root: plan.root, len: c.len }), pan = c.id === "step" ? 0.1 * (c.n % 2 ? 1 : -1) : ((s % 100) / 100 - 0.5) * 0.5; addPan(fL, fR, x, c.start, c.gain * 0.72, pan); addPan(wL, wR, x, c.start, c.gain * 0.72 * style.score.room, pan); }
  const [hL, hR] = hall(wL, wR, 1.1); for (let i = 0; i < n; i++) { fL[i]! += hL[i]!; fR[i]! += hR[i]!; }

  const L = buf(dur), R = buf(dur), vl = lufs(voice, voice); if (vl > -60) scale(10 ** ((-16 - vl) / 20), voice);
  const env = speaking(voice, n), music: [Buf, Buf] = [duck(mL, env, 0.48, 0.2, 0.42), duck(mR, env, 0.48, 0.2, 0.42)], fx: [Buf, Buf] = [duck(fL, env, 0.9, 0.55, 0.75), duck(fR, env, 0.9, 0.55, 0.75)];
  const words = narration.beats.flatMap((b) => b.words); clearWords(voice, music, words, 13); clearWords(voice, fx, words, 5);
  for (let i = 0; i < n; i++) { const t = i / SR, out = clamp((dur - t) / 0.35) * clamp(t / 0.004); for (const b of [music[0], music[1], fx[0], fx[1]]) b[i]! *= out; L[i] = voice[i]! + music[0][i]! + fx[0][i]!; R[i] = voice[i]! + music[1][i]! + fx[1][i]!; }
  for (let k = 0; k < 2; k++) { const now = lufs(L, R); if (now > -60) scale(10 ** ((TARGET_LUFS - now) / 20), L, R); limit(L, R, 0.82); }

  return { voice, music, fx, mix: [L, R], cued, plan };
};

export const buildSoundtrack = async (style: StyleDef, script: Pick<Script, "beats">, shots: Shot[], narration: Narration, seed: number, dir: string): Promise<string> => {
  const path = join(dir, "mix.wav"), { mix } = await mixSound(style, script, shots, narration, seed);
  writeWav(path, ...mix); return path;
};
export const writeWav = (path: string, L: Buf, R: Buf) => {
  const pcm = Buffer.alloc(44 + L.length * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + L.length * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(L.length * 4, 40);
  for (let i = 0; i < L.length; i++) { pcm.writeInt16LE(Math.round(clamp(L[i]!, -1, 1) * 32767), 44 + i * 4); pcm.writeInt16LE(Math.round(clamp(R[i]!, -1, 1) * 32767), 46 + i * 4); }
  writeFileSync(path, pcm);
};
