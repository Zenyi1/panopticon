import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Narration, Script } from "@pan/core";

/** Made-up narration: a buzzy voice-like tone per word, with the pauses speech has. */
export const fakeNarration = (script: Script, dir: string, wordsPerSec = 2.6): Narration => {
  mkdirSync(dir, { recursive: true });
  const sr = 24000, beats: Narration["beats"] = [], events: { s: number; e: number; f: number }[] = [];
  let t = 0.15, k = 0;
  for (const b of script.beats) {
    const start = t, words = b.narration.split(/\s+/).map((text) => { const d = Math.min(0.75, (0.12 + text.length * 0.045) * (2.6 / wordsPerSec)), w = { text, start: t, end: t + d }; events.push({ s: t, e: t + d, f: 112 + (k++ % 5) * 9 }); t += d + (/[.!?]$/.test(text) ? 0.42 : /[,:;]$/.test(text) ? 0.22 : 0.05); return w; });
    beats.push({ beatId: b.id, start, end: words[words.length - 1]!.end, words }); t += b.holdSeconds + 0.12;
  }
  const n = Math.ceil((t + 0.3) * sr), pcm = Buffer.alloc(44 + n * 2);
  pcm.write("RIFF", 0); pcm.writeUInt32LE(36 + n * 2, 4); pcm.write("WAVEfmt ", 8); pcm.writeUInt32LE(16, 16); pcm.writeUInt16LE(1, 20); pcm.writeUInt16LE(1, 22); pcm.writeUInt32LE(sr, 24); pcm.writeUInt32LE(sr * 2, 28); pcm.writeUInt16LE(2, 32); pcm.writeUInt16LE(16, 34); pcm.write("data", 36); pcm.writeUInt32LE(n * 2, 40);
  for (const { s, e, f } of events) for (let i = Math.floor(s * sr); i < e * sr; i++) { const u = i / sr, a = Math.min(1, (u - s) / 0.02, (e - u) / 0.03); let v = 0; for (const [h, g] of [[1, 0.5], [2, 0.4], [3, 0.3], [5, 0.22], [9, 0.12], [16, 0.06]] as const) v += Math.sin(6.2832 * f * h * u) * g; pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * 0.28 * Math.max(0, a))) * 32767), 44 + i * 2); }
  const wavPath = join(dir, "narration.wav"); writeFileSync(wavPath, pcm);
  return { wavPath, durationSec: n / sr, beats };
};
export const script = (beats: [string, string, Record<string, unknown>, number?][]): Script => ({ title: "Test", description: "", hashtags: [], beats: beats.map(([narration, template, params, hold], i)=> ({ id: `b${i}`, narration, scene: { template, params }, holdSeconds: hold ?? 0 })) } as unknown as Script);
