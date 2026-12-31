/** Looks at the finished file the way a viewer's phone would. */
import { spawn } from "node:child_process";
import type { Narration } from "@pan/core";
import { measureLoudness, run } from "@pan/voice";

export interface MediaReport {
  durationSec: number; width: number; height: number; fps: number; videoCodec: string; audioCodec: string | null; decodeErrors: string;
  lufs: number; peakDb: number;
  /** stretches with nothing visible / nothing moving, captions not counted */
  black: Span[]; frozen: Span[];
  /** share of sampled shots in which the caption area visibly changes with the words */
  captionsSeen: number;
}
export interface Span { start: number; end: number }

const FPS = 8, W = 90, H = 160;
/** Captions live here (percent of height, from the animation style guide). */
const BAND = [Math.floor(H * 0.64), Math.ceil(H * 0.79)] as const;

/** Tiny grey frames of the whole video, handed over one at a time. */
function frames(file: string, onFrame: (f: Uint8Array, i: number) => void, timeoutMs = 300_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn("ffmpeg", ["-v", "error", "-i", file, "-an", "-vf", `fps=${FPS},scale=${W}:${H}:flags=area,format=gray`, "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] });
    let rest: Buffer = Buffer.alloc(0), n = 0, err = "";
    const t = setTimeout(() => { p.kill("SIGKILL"); reject(new Error("Checking the video took too long")); }, timeoutMs);
    p.stdout.on("data", (d: Buffer) => { rest = rest.length ? Buffer.concat([rest, d]) : d; while (rest.length >= W * H) { onFrame(Uint8Array.from(rest.subarray(0, W * H)), n++); rest = rest.subarray(W * H); } });
    p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    p.on("error", (e) => { clearTimeout(t); reject(e); });
    p.on("close", (code) => { clearTimeout(t); resolve(code ? err || `ffmpeg exited ${code}` : err.trim()); });
  });
}
const changed = (a: Uint8Array, b: Uint8Array, from: number, to: number, by: number) => { let n = 0; for (let i = from * W; i < to * W; i++) if (Math.abs(a[i]! - b[i]!) > by) n++; return n / ((to - from) * W); };

const spans = (flags: boolean[], minSec: number): Span[] => {
  const out: Span[] = [];
  for (let i = 0; i < flags.length; i++) if (flags[i]) { let j = i; while (j < flags.length && flags[j]) j++; if ((j - i) / FPS >= minSec) out.push({ start: i / FPS, end: j / FPS }); i = j; }
  return out;
};

export async function inspectMedia(file: string, narration: Narration): Promise<MediaReport> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], { timeoutMs: 60_000, name: "ffprobe" });
  const p = JSON.parse(stdout) as { streams: Record<string, string>[]; format: { duration?: string } };
  const v = p.streams.find((s) => s.codec_type === "video"), a = p.streams.find((s) => s.codec_type === "audio");
  const [num, den] = (v?.avg_frame_rate ?? "0/1").split("/").map(Number);
  // Two moments per shot with different captions on screen: soon after the first word, and at the last word.
  const samples = narration.beats.filter((b) => b.words.length >= 8).map((b) => [Math.ceil((b.words[0]!.start + 0.3) * FPS), Math.floor(b.words.at(-1)!.start * FPS)] as const).filter(([x, y]) => y > x + FPS / 2);
  const wanted = new Set(samples.flat()), keep = new Map<number, Uint8Array>();
  const dark: boolean[] = [], still: boolean[] = [];
  let last: Uint8Array | null = null, anchor: Uint8Array | null = null;
  const decodeErrors = v ? await frames(file, (f, i) => {
    let sum = 0, max = 0; for (const x of f) { sum += x; if (x > max) max = x; }
    dark.push(sum / f.length < 20 && max < 40); // 16 is black in video levels
    // compare with where the stillness began, so slow drifts still count as movement
    const moved = !last || !anchor || Math.max(changed(anchor, f, 0, BAND[0], 5), changed(anchor, f, BAND[1], H, 5)) > 0.002;
    if (moved) anchor = f;
    still.push(!moved); last = f;
    if (wanted.has(i)) keep.set(i, f);
  }) : "no picture";
  const seen = samples.filter(([x, y]) => { const f = keep.get(x), g = keep.get(y); return f && g && changed(f, g, BAND[0], BAND[1], 25) > 0.02; }).length;
  const loud = a ? await measureLoudness(file) : { lufs: -Infinity, peakDb: -Infinity };
  return {
    durationSec: Number(p.format.duration ?? 0), width: Number(v?.width ?? 0), height: Number(v?.height ?? 0), fps: den ? num! / den : 0,
    videoCodec: v?.codec_name ?? "none", audioCodec: a?.codec_name ?? null, decodeErrors, ...loud,
    black: spans(dark, 1.5), frozen: spans(still, 5), captionsSeen: samples.length ? seen / samples.length : 1,
  };
}
