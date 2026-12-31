import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { getStyle } from "../styles/index.ts";
import { FPS, H, W } from "./canvas.ts";
import { buildShots, Painter, themeFor } from "./frames.ts";
import { hash } from "./math.ts";
import type { Chunk, Job, WorkerMessage } from "./render.ts";

const say = (m: WorkerMessage) => process.send!(m);
const job = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Job;
const style = getStyle(job.styleId), shots = buildShots(style, job.script, job.narration, job.seed);
const painter = new Painter(style, shots, themeFor(style, job.theme), hash(job.seed));

// Capped so 100 s stays under 60 MB; aq-mode 3 spends bits on dark gradients, where banding would show.
const encode = async (c: Chunk) => {
  const ff = spawn("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", String(FPS), "-i", "-",
    "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-maxrate", "4000k", "-bufsize", "3000k", "-aq-mode", "3", "-threads", "2", "-g", "60",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", c.file], { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  ff.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
  ff.stdin.on("error", () => {});
  const closed = once(ff, "close") as Promise<[number]>;
  let n = 0;
  for (let f = c.from; f < c.to && ff.exitCode === null; f++) {
    // copy: ffmpeg reads the buffer after we start drawing the next frame
    const px = Buffer.from(painter.frame((f + 0.5) / FPS).data());
    if (!ff.stdin.write(px)) await Promise.race([once(ff.stdin, "drain"), closed]);
    if (++n === 15) { say({ type: "frames", n }); n = 0; }
  }
  ff.stdin.end();
  const [code] = await closed;
  if (code !== 0) throw new Error(`ffmpeg failed: ${err}`);
  if (n) say({ type: "frames", n });
};
process.on("message", (c: Chunk) => { encode(c).then(() => say({ type: "done" }), (e) => { say({ type: "error", message: String(e?.stack ?? e) }); }); });
process.on("disconnect", () => process.exit(0));
say({ type: "ready" });
