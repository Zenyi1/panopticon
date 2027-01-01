/** Local, free narration with Kokoro. Run `node packages/voice/setup.mjs` once per computer. */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cpus } from "node:os";
import { MODELS_DIR, ROOT, type Narration, type Script } from "@pan/core";
import { toSpeech } from "./speech.ts";

export { toSpeech, type SpokenWord } from "./speech.ts";

const VOICES = "af_alloy af_aoede af_bella af_heart af_jessica af_kore af_nicole af_nova af_river af_sarah af_sky am_adam am_echo am_eric am_fenrir am_liam am_michael am_onyx am_puck am_santa bf_alice bf_emma bf_isabella bf_lily bm_daniel bm_fable bm_george bm_lewis ef_dora em_alex em_santa ff_siwis if_sara im_nicola pf_dora pm_alex pm_santa".split(" ");
const ACCENT: Record<string, [string, string]> = { a: ["American", "en-us"], b: ["British", "en-gb"], e: ["Spanish", "es"], f: ["French", "fr-fr"], i: ["Italian", "it"], p: ["Brazilian Portuguese", "pt-br"] };

export function listVoices(): { id: string; name: string; accent: string }[] {
  return VOICES.map((id) => ({ id, name: `${id[3]!.toUpperCase()}${id.slice(4)} (${id[1] === "f" ? "female" : "male"})`, accent: ACCENT[id[0]!]![0] }));
}

const python = () => process.env.PAN_PYTHON ?? [join(ROOT, ".venv/bin/python"), join(ROOT, ".venv/Scripts/python.exe")].find(existsSync);
const model = () => process.env.PAN_VOICE_MODEL ?? join(MODELS_DIR, "kokoro-v1.0.onnx");
const voicesFile = () => join(MODELS_DIR, "voices-v1.0.bin");
/** null when narration can run, otherwise what is missing. */
export function voiceProblem(): string | null {
  const py = python();
  const missing = !py || !existsSync(py) ? "the Python environment" : !existsSync(model()) || !existsSync(voicesFile()) ? "the voice model" : null;
  return missing && `Narration is not set up on this computer: ${missing} is missing. Run: node packages/voice/setup.mjs`;
}

/** Runs a program with a hard deadline: whatever happens, this settles. */
export function run(cmd: string, args: string[], o: { input?: string; timeoutMs: number; name: string }): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" } });
    let stdout = "", stderr = "", done = false;
    const finish = (e: Error | null) => { if (done) return; done = true; clearTimeout(t); e ? reject(e) : resolve({ stdout, stderr }); };
    const t = setTimeout(() => { p.kill("SIGKILL"); p.stdout.destroy(); p.stderr.destroy(); finish(new Error(`${o.name} took longer than ${Math.round(o.timeoutMs / 1000)} s and was stopped`)); }, o.timeoutMs);
    p.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (stderr = (stderr + d).slice(-20_000)));
    p.on("error", (e) => finish(new Error(`${o.name} could not start: ${e.message}`)));
    p.on("close", (code, sig) => finish(code === 0 ? null : new Error(`${o.name} failed (${sig ?? code}): ${stderr.trim().split("\n").slice(-3).join(" ").slice(0, 600)}`)));
    p.stdin.on("error", () => {}); p.stdin.end(o.input ?? "");
  });
}

const TARGET_LUFS = -14, PEAK_DB = -1.5;
/** Integrated loudness (LUFS) and true peak (dB) of any media file's audio. */
export async function measureLoudness(file: string): Promise<{ lufs: number; peakDb: number }> {
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-vn", "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"], { timeoutMs: 120_000, name: "Loudness measurement" });
  const s = stderr.slice(stderr.lastIndexOf("Summary:"));
  const n = (re: RegExp) => { const v = re.exec(s)?.[1]; return v === undefined ? NaN : v === "-inf" ? -Infinity : Number(v); };
  return { lufs: n(/I:\s+(-?[\d.]+|-inf|nan) LUFS/), peakDb: n(/Peak:\s+(-?[\d.]+|-inf) dBFS/) };
}

async function normalise(from: string, to: string) {
  let gain = TARGET_LUFS - (await measureLoudness(from)).lufs;
  if (!Number.isFinite(gain)) throw new Error("The narration came out silent");
  // The limiter takes a little loudness away, so measure the result and correct.
  for (let i = 0; i < 3; i++) {
    const af = `volume=${gain.toFixed(2)}dB,aresample=96000,alimiter=limit=${PEAK_DB - 0.3}dB:level=disabled:attack=4:release=60:latency=1,aresample=48000`;
    await run("ffmpeg", ["-hide_banner", "-nostats", "-y", "-i", from, "-af", af, "-ac", "1", "-c:a", "pcm_s16le", to], { timeoutMs: 120_000, name: "Loudness normalisation" });
    const off = TARGET_LUFS - (await measureLoudness(to)).lufs;
    if (Math.abs(off) < 0.5) break;
    gain += off;
  }
}

/**
 * Speaks the whole script into one wav (48 kHz mono, -14 LUFS) and says when every word is heard.
 * A beat's `delivery` changes its tone; word times stay exact. Beats are back to back: each lasts until the next begins, so a beat's end already includes its pause and holdSeconds.
 */
export async function narrate(o: { beats: Script["beats"]; voice: { id: string; speed: number }; language: string; outDir: string; timeoutMs?: number }): Promise<Narration> {
  if (!VOICES.includes(o.voice.id)) throw new Error(`Unknown voice "${o.voice.id}"`);
  const problem = voiceProblem();
  if (problem) throw new Error(problem);
  const beats = o.beats.map((b) => ({ id: b.id, hold: b.holdSeconds ?? 0, delivery: b.delivery ?? "neutral", words: toSpeech(b.narration, o.language) }));
  const words = beats.reduce((n, b) => n + b.words.length, 0);
  if (!words) throw new Error("There is nothing to narrate");
  // a British voice reading "en-us" text should still sound British
  const lang = o.language.toLowerCase().startsWith("en") ? (o.voice.id[0] === "b" ? "en-gb" : "en-us") : ACCENT[o.voice.id[0]!]![1];
  await mkdir(o.outDir, { recursive: true });
  const raw = join(o.outDir, `.narration-${process.pid}.wav`), half = join(o.outDir, `.narration-${process.pid}-n.wav`), wavPath = join(o.outDir, "narration.wav");
  try {
    const { stdout } = await run(python()!, [fileURLToPath(new URL("worker.py", import.meta.url))], {
      name: "Narration", timeoutMs: o.timeoutMs ?? 120_000 + words * 1500,
      input: JSON.stringify({ beats, voice: o.voice.id, speed: o.voice.speed, lang, model: model(), voices: voicesFile(), out: raw, threads: Number(process.env.PAN_VOICE_THREADS) || Math.max(1, Math.floor(cpus().length / 2)) }),
    });
    const r = JSON.parse(stdout) as { beats: Narration["beats"]; durationSec: number };
    await normalise(raw, half);
    await rename(half, wavPath);
    return { wavPath, durationSec: r.durationSec, beats: r.beats.map((b) => ({ beatId: b.beatId, start: b.start, end: b.end, words: b.words })) };
  } finally { await Promise.all([rm(raw, { force: true }), rm(half, { force: true })]); }
}
