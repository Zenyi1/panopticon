import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { clamp } from "../engine/math.ts";
import { edge, gen, SR, type Buf } from "./dsp.ts";

/** Recorded instruments: VSCO 2 Community Edition, CC0 (see assets/sounds/LICENSE). Each file holds its recordings end to end. */
const DIR = new URL("../../assets/sounds/", import.meta.url);
/** [start, seconds, pitch as a midi number or 0] */
type Take = [number, number, number];
const index = JSON.parse(readFileSync(new URL("index.json", DIR), "utf8")) as Record<string, Take[]>;
export const INSTRUMENTS = Object.keys(index);
const pcm = new Map<string, Int16Array>();
let loading: Promise<void> | undefined;

const decode = (name: string) => new Promise<void>((ok, no) => {
  const p = spawn("ffmpeg", ["-v", "error", "-i", fileURLToPath(new URL(`${name}.opus`, DIR)), "-ac", "1", "-ar", String(SR), "-f", "s16le", "-"], { stdio: ["ignore", "pipe", "pipe"] }), out: Buffer[] = []; let err = "";
  p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err += d)); p.on("error", no);
  p.on("close", (c) => { if (c !== 0) return no(new Error(`could not read the ${name} recordings: ${err}`)); const b = Buffer.concat(out), a = new Int16Array(b.length >> 1); Buffer.from(a.buffer).set(b.subarray(0, a.length * 2)); pcm.set(name, a); ok(); });
});
/** Reads every instrument once (about 60 MB in memory). Call before anything below. */
export const loadBank = () => (loading ??= (async () => { const todo = [...INSTRUMENTS]; await Promise.all(Array.from({ length: Math.min(8, availableParallelism() * 2) }, async () => { for (let n = todo.pop(); n; n = todo.pop()) await decode(n); })); })().catch((e) => { loading = undefined; throw e; }));
export const freeBank = () => { pcm.clear(); loading = undefined; };

export interface Play { /** 0..1 how hard */ v?: number; /** seconds held; the recording's own length unless given */ len?: number; /** seconds to fade out once let go */ release?: number; attack?: number; /** which take */ n?: number; rate?: number; /** start this far into the recording */ skip?: number; /** 0..1, duller to brighter */ bright?: number; reverse?: boolean }
/** One note or strike as its own buffer. */
export const play = (name: string, note: number, o: Play = {}): Buf => {
  const takes = index[name], data = pcm.get(name); if (!takes || !data) throw new Error(`no recording of "${name}"`);
  const pitched = note > 0 && takes[0]![2] > 0;
  let pool = takes; if (pitched) { const near = Math.min(...takes.map((t) => Math.abs(t[2] - note))); pool = takes.filter((t) => Math.abs(t[2] - note) < near + 0.6); }
  const t = pool[(((o.n ?? 0) % pool.length) + pool.length) % pool.length]!, rate = (pitched ? 2 ** ((note - t[2]) / 12) : 1) * (o.rate ?? 1);
  const from = Math.round(t[0] * SR) + Math.round((o.skip ?? 0) * SR), count = Math.round(t[1] * SR) - Math.round((o.skip ?? 0) * SR), natural = count / SR / rate, release = o.release ?? 0.09, len = Math.min(natural, (o.len ?? natural) + release), out = new Float32Array(Math.max(1, Math.floor(len * SR))), v = clamp(o.v ?? 0.7), fade = Math.min(out.length, Math.round(release * SR)), rise = Math.round((o.attack ?? 0) * SR);
  const at = (i: number) => (i < 0 || i >= count ? 0 : data[from + i]! / 32768), cut = o.bright ?? 0.35 + 0.65 * v, a = cut >= 0.99 ? 1 : 1 - Math.exp((-2 * Math.PI * (700 + 15000 * cut * cut)) / SR), g = v ** 1.5; let lp = 0;
  for (let i = 0; i < out.length; i++) {
    const p = o.reverse ? count - 1 - i * rate : i * rate, k = Math.floor(p), f = p - k, y0 = at(k - 1), y1 = at(k), y2 = at(k + 1), y3 = at(k + 2);
    const s = y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0))); lp += (s - lp) * a;
    const left = out.length - i; out[i] = lp * g * (left < fade ? left / fade : 1) * (i < rise ? i / rise : 1);
  }
  return out;
};
export const takesOf = (name: string) => index[name]!.length;
/** Someone humming through a comb: a buzzing voice that slides into its notes. */
export const kazoo = (note: number, len: number, seed = 1): Buf => {
  const f = 440 * 2 ** ((note - 69) / 12); let p = 0, a = 0, b = 0, c = 0, d = 0; const scoop = 0.9 + (seed % 3) * 0.35;
  return gen(len, (t) => {
    const hz = f * 2 ** ((-scoop * Math.exp(-t * 26) + 0.22 * clamp((t - 0.16) * 5) * Math.sin(t * 36 + seed)) / 12); p = (p + hz / SR) % 1;
    const x = Math.tanh(3.2 * ((2 * p - 1) * 0.6 + Math.sin(p * 6.283) * 0.5)), buzz = x + 0.35 * Math.sign(x) * Math.max(0, Math.sin(p * 6.283 * 7));
    // two resonances of a small mouth
    const r = (y1: number, y2: number, fr: number, q: number): number => 2 * q * Math.cos((6.283 * fr) / SR) * y1 - q * q * y2 + buzz * 0.03; const m = r(a, b, 760, 0.985); b = a; a = m; const n = r(c, d, 1750, 0.98); d = c; c = n;
    return (m * 0.75 + n * 0.5 + buzz * 0.1) * 0.5 * edge(t, len, 0.018, 0.05);
  });
};
