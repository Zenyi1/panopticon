import type { Narration } from "@pan/core";
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { soundsOf, type Shot } from "../engine/frames.ts";
import { clamp, hash, lerp } from "../engine/math.ts";
import type { StyleDef } from "../engine/style.ts";
import { addPan, buf, limit, lufs, reverb, SR, type Buf } from "./dsp.ts";
import { makeSfx } from "./sfx.ts";

const decode = (path: string) => new Promise<Buf>((ok, no) => {
  const p = spawn("ffmpeg", ["-v", "error", "-i", path, "-ac", "1", "-ar", String(SR), "-f", "f32le", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  const out: Buffer[] = []; let err = "";
  p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err += d)); p.on("error", no);
  p.on("close", (c) => { if (c !== 0) return no(new Error(`could not read narration: ${err}`)); const b = Buffer.concat(out); ok(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3)))); });
});
const scale = (g: number, ...bs: Buf[]) => { for (const b of bs) for (let i = 0; i < b.length; i++) b[i]! *= g; };
export const TARGET_LUFS = -14;

export const buildSoundtrack = async (style: StyleDef, shots: Shot[], narration: Narration, seed: number, dir: string): Promise<string> => {
  const dur = narration.durationSec, voice = await decode(narration.wavPath);
  const spans = shots.map((s) => ({ start: s.start, end: s.end, mood: s.params.mood as string }));
  // moods cross-fade over about a second around each cut
  const mood = (name: string, t: number) => { let v = 0; for (const s of spans) if (s.mood === name) v += clamp((t - s.start) / 1 + 0.5) - clamp((t - s.end) / 1 + 0.5); return clamp(v); };
  const music = style.music({ dur, seed, mood, shots: spans, hits: shots.flatMap((s) => soundsOf(shots, s).filter((e) => e.id === "sting" || e.id === "success" || e.id === "cannon").map((e) => s.start + e.at)).sort((a, b) => a - b) });
  const [mL, mR] = music;
  const ml = lufs(mL, mR); if (ml > -60) scale(10 ** ((-21 - ml) / 20), mL, mR);

  const fL = buf(dur), fR = buf(dur);
  for (const s of shots) {
    const tr = style.transitions[s.transition];
    const events = [...soundsOf(shots, s), ...(tr?.sfx ? [{ at: -0.05, id: tr.sfx, gain: 0.7 }] : [])];
    events.slice(0, 220).forEach((e, i) => { if (Number.isFinite(e.at)) addPan(fL, fR, makeSfx(e.id, hash(seed, s.index, e.id, i) & 0xffffff), Math.max(0, s.start + e.at), (e.gain ?? 1) * 0.5, ((hash(e.id, i) % 100) / 100 - 0.5) * 0.5); });
  }
  reverb(fL, fR, 0.07, 0.6);

  const L = buf(dur), R = buf(dur), vl = lufs(voice, voice);
  if (vl > -60) scale(10 ** ((-16 - vl) / 20), voice);
  let env = 0;
  const up = 1 - Math.exp(-1 / (SR * 0.03)), down = 1 - Math.exp(-1 / (SR * 0.45));
  for (let i = 0; i < L.length; i++) {
    const v = voice[i] ?? 0, a = Math.min(1, Math.abs(voice[Math.min(voice.length - 1, i + 2400)] ?? 0) * 9);
    env += (a - env) * (a > env ? up : down);
    const m = lerp(1, 0.36, env), f = lerp(1, 0.62, env), t = i / SR, out = clamp((dur - t) / 0.35) * clamp(t / 0.05);
    L[i] = v + (mL[i]! * m + fL[i]! * f) * out; R[i] = v + (mR[i]! * m + fR[i]! * f) * out;
  }
  for (let k = 0; k < 2; k++) { const now = lufs(L, R); if (now > -60) scale(10 ** ((TARGET_LUFS - now) / 20), L, R); limit(L, R, 0.82); }

  const pcm = Buffer.alloc(44 + L.length * 4);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + L.length * 4, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(2, 22);
  pcm.writeUInt32LE(SR, 24); pcm.writeUInt32LE(SR * 4, 28); pcm.writeUInt16LE(4, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(L.length * 4, 40);
  for (let i = 0; i < L.length; i++) { pcm.writeInt16LE(Math.round(clamp(L[i]!, -1, 1) * 32767), 44 + i * 4); pcm.writeInt16LE(Math.round(clamp(R[i]!, -1, 1) * 32767), 46 + i * 4); }
  const path = join(dir, "mix.wav");
  writeFileSync(path, pcm);
  return path;
};
