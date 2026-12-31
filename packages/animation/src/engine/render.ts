import type { Narration, SceneSpec, Script } from "@pan/core";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, freemem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { buildSoundtrack } from "../audio/mix.ts";
import { FPS, loadFonts, canvas, W, H } from "./canvas.ts";
import { cueResolver } from "./cues.ts";
import { buildShots, Painter, sceneOf, themeFor } from "./frames.ts";
import { hash } from "./math.ts";
import type { StyleDef, Theme } from "./style.ts";

const run = promisify(execFile);
export interface Job { styleId: string; script: Script; narration: Narration; theme: Theme; seed: string }
export interface Chunk { from: number; to: number; file: string }
export type WorkerMessage = { type: "ready" } | { type: "frames"; n: number } | { type: "done" } | { type: "error"; message: string };

/** About 650 MB each at worst, so stay well inside free memory. PAN_RENDER_WORKERS overrides. */
const workerCount = () => {
  const forced = Number(process.env.PAN_RENDER_WORKERS);
  if (forced > 0) return Math.min(16, Math.floor(forced));
  return Math.max(1, Math.min(6, availableParallelism(), Math.floor((freemem() * 0.7) / 650e6)));
};

const paint = (job: Job, frames: number, dir: string, onFrame: (done: number) => void) => new Promise<string[]>((resolve, reject) => {
  const jobFile = join(dir, "job.json");
  writeFileSync(jobFile, JSON.stringify(job));
  const n = Math.min(workerCount(), Math.ceil(frames / 30)), size = Math.max(60, Math.ceil(frames / (n * 4)));
  const queue: Chunk[] = [];
  for (let f = 0; f < frames; f += size) queue.push({ from: f, to: Math.min(frames, f + size), file: join(dir, `part-${String(queue.length).padStart(3, "0")}.mkv`) });
  const files = queue.map((q) => q.file), kids: ChildProcess[] = [];
  let left = queue.length, done = 0, over = false;
  const fail = (e: Error) => { if (over) return; over = true; kids.forEach((k) => k.kill()); reject(e); };
  for (let i = 0; i < n; i++) {
    const kid = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), fileURLToPath(new URL("./worker.ts", import.meta.url)), jobFile], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
    kids.push(kid);
    let err = "";
    kid.stderr!.on("data", (d) => { err = (err + d).slice(-3000); });
    kid.on("error", fail);
    kid.on("exit", (code) => { if (!over && left > 0 && code !== 0) fail(new Error(`render worker stopped (${code}): ${err}`)); });
    kid.on("message", (m: WorkerMessage) => {
      if (m.type === "error") return fail(new Error(m.message));
      if (m.type === "frames") { done += m.n; return onFrame(done); }
      if (m.type === "done" && --left === 0) { over = true; kids.forEach((k) => k.disconnect()); return resolve(files); }
      const next = queue.shift();
      if (next) kid.send(next);
    });
  }
});

export const renderVideo = async (style: StyleDef, o: { script: Script; narration: Narration; theme: Theme; seed: string; outDir: string; onProgress?: (fraction: number) => void }) => {
  const shots = buildShots(style, o.script, o.narration, o.seed); // throws readable errors before any work
  const frames = Math.max(1, Math.round(o.narration.durationSec * FPS));
  mkdirSync(o.outDir, { recursive: true });
  const dir = mkdtempSync(join(o.outDir, ".render-"));
  try {
    const job: Job = { styleId: style.id, script: o.script, narration: o.narration, theme: o.theme, seed: o.seed };
    const audio = buildSoundtrack(style, shots, o.narration, hash(o.seed, "audio"), dir);
    const parts = await Promise.all([audio, paint(job, frames, dir, (d) => o.onProgress?.(Math.min(0.97, (d / frames) * 0.97)))]);
    writeFileSync(join(dir, "parts.txt"), parts[1].map((f) => `file '${f.split("/").pop()}'`).join("\n"));
    const tmp = join(dir, "video.mp4"), filePath = join(o.outDir, "video.mp4"), thumbnailPath = join(o.outDir, "thumbnail.jpg");
    await run("ffmpeg", ["-v", "error", "-y", "-f", "concat", "-i", join(dir, "parts.txt"), "-i", parts[0], "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-t", String(frames / FPS), "-movflags", "+faststart", tmp]);
    const pick = style.thumbnail.flatMap(([id, f]) => { const s = shots.find((x) => x.scene.id === id); return s ? [s.start + s.dur * f] : []; })[0] ?? shots[0]!.start + shots[0]!.dur * 0.6;
    writeFileSync(join(dir, "t.jpg"), await new Painter(style, shots, themeFor(style, o.theme), hash(o.seed)).frame(pick, false).encode("jpeg", 90));
    renameSync(join(dir, "t.jpg"), thumbnailPath);
    renameSync(tmp, filePath);
    o.onProgress?.(1);
    return { filePath, thumbnailPath, durationSec: frames / FPS };
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

export const stillCanvas = (style: StyleDef, scene: SceneSpec, theme: Theme, seed: string, t: number, dur = 6) => {
  loadFonts();
  const { scene: def, params } = sceneOf(style, scene), out = canvas(W, H), th = themeFor(style, theme), memo = new Map<string, unknown>();
  out.g.save();
  def.draw({ g: out.g, t: Math.max(0, Math.min(1, t)) * dur, dur, params, seed: hash(seed), theme: th, words: [], narration: "", cue: cueResolver(dur, [], "", params), index: 2, videoSeed: hash(seed), prior: () => undefined, memo: (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k) as any; } });
  out.g.restore();
  style.overlay(out.g, t * dur, th, hash(seed));
  return out.c;
};
