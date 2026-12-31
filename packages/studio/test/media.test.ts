import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { inspectMedia } from "../src/media.ts";

const has = !spawnSync("ffmpeg", ["-version"]).error;
const dir = mkdtempSync(join(tmpdir(), "pan-media-"));
const words = (from: number) => Array.from({ length: 10 }, (_, i) => ({ text: "w", start: from + i * 0.6, end: from + i * 0.6 + 0.5 }));
const narration = { wavPath: "", durationSec: 14, beats: [{ beatId: "b1", start: 0, end: 7, words: words(0.2) }, { beatId: "b2", start: 7, end: 14, words: words(7.2) }] };
const make = (name: string, video: string) => { const f = join(dir, name); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", video, "-f", "lavfi", "-i", "sine=f=300:d=14", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", f]); return f; };

test("black, frozen and missing captions are seen; a lively video is fine", { skip: !has && "ffmpeg missing" }, async () => {
  // a moving box above, and a caption that changes halfway through every second
  const live = await inspectMedia(make("ok.mp4", "color=0x445566:s=270x480:r=15:d=14[a];color=white:s=40x40:r=15:d=14[b];color=white:s=60x20:r=15:d=14[c];[a][b]overlay=x='mod(t*40\\,200)':y=100[d];[d][c]overlay=x='60+30*mod(floor(t*1.3)\\,4)':y=335"), narration);
  assert.deepEqual([live.black, live.frozen, live.decodeErrors, live.width, live.audioCodec], [[], [], "", 270, "aac"]);
  assert.equal(live.captionsSeen, 1); assert.ok(Number.isFinite(live.lufs));
  const dead = await inspectMedia(make("dead.mp4", "color=0x445566:s=270x480:r=15:d=7[a];color=black:s=270x480:r=15:d=7[b];[a][b]concat"), narration);
  assert.equal(dead.captionsSeen, 0); assert.ok(dead.frozen.length >= 1);
  assert.ok(Math.abs(dead.black[0]!.start - 7) < 0.3);
});
