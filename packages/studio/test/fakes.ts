import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelConfig, Store, now, type Idea, type Narration, type Script } from "@pan/core";
import type { StudioDeps } from "../src/deps.ts";
import type { MediaReport } from "../src/media.ts";

process.env.PAN_DATA_DIR = mkdtempSync(join(tmpdir(), "pan-studio-"));

export const channel = (o: Record<string, unknown> = {}) => ChannelConfig.parse({ id: "ch", name: "Ch", niche: "horror stories", brief: "b", style: "s", voice: { id: "am_michael", speed: 1 }, formats: [{ id: "f1", description: "one" }, { id: "f2", description: "two" }], schedule: { slots: ["10:00"] }, guardrails: ["No gore"], ...o });
export const traits = { format: "f1", hookType: "h", topicCluster: "t", pacing: "medium" as const, endingType: "e" };
export const idea = (o: Partial<Idea> = {}): Idea => ({ id: "i1", channelId: "ch", title: "The Ferry", premise: "A porter waits.", traits, source: "system", status: "approved", decidedBy: "user", feedback: null, plannedFor: null, createdAt: now(), decidedAt: now(), ...o });

const VOCAB = "river stone lantern copper window ledger harbour winter baker thread engine garden copper mirror feather orchard signal bridge kettle marble".split(" ");
/** A script with the wanted number of words; `salt` makes the wording differ. */
export const script = (n = 230, salt = 1, beats = 10): Script => ({
  title: `Title ${salt}`, description: "d", hashtags: ["x"],
  beats: Array.from({ length: beats }, (_, b) => ({ id: `b${b + 1}`, holdSeconds: 0, scene: { template: `t${(b * salt) % 7}`, params: { prop: `p${b * salt}` } },
    narration: Array.from({ length: Math.round(n / beats) }, (_, i) => VOCAB[(i * i * salt + b * 7 + i * (salt + 3)) % VOCAB.length]).join(" ") + "." })),
});
export const good: MediaReport = { durationSec: 0, width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", decodeErrors: "", lufs: -14, peakDb: -1, black: [], frozen: [], captionsSeen: 1 };

export interface World { deps: StudioDeps; calls: string[]; prompts: string[]; clock: { t: number }; answers: Partial<Record<Kind, (n: number, prompt: string) => unknown>>; media: Partial<MediaReport>; wps: number }
type Kind = "write" | "critique" | "revise" | "repair" | "rules" | "facts" | "ideas" | "correct" | "shots";
const kindOf = (system: string): Kind => /pitch episodes/.test(system) ? "ideas" : /You write and direct/.test(system) ? "write" : /script editor/.test(system) ? "critique" : /rewriting your own/.test(system) ? "revise" : /precise corrections/.test(system) ? "repair" : /You correct a finished/.test(system) ? "correct" : /staging of single shots/.test(system) ? "shots" : /compliance reviewer/.test(system) ? "rules" : "facts";

export function world(): World {
  const w: World = { calls: [], prompts: [], clock: { t: Date.now() }, answers: {}, media: {}, wps: 2.75, deps: undefined as unknown as StudioDeps };
  const counts: Record<string, number> = {};
  const usual: Record<Kind, (n: number, prompt: string) => unknown> = {
    write: () => script(), critique: () => ({ notes: [{ beat: "b1", problem: "flat", fix: "sharper" }] }), revise: () => script(230, 2), repair: () => ({ beats: [] }),
    rules: () => ({ rules: [1, 2, 3, 4].map((rule) => ({ rule, broken: false, why: "fine" })) }), facts: () => ({ claims: [{ claim: "c", verdict: "correct" }] }), ideas: () => ({ ideas: [] }), correct: () => ({}), shots: () => ({ shots: [] }),
  };
  w.deps = {
    ask: async ({ system, prompt, schema }) => {
      const k = kindOf(system); w.calls.push(k); w.prompts.push(prompt); counts[k] = (counts[k] ?? 0) + 1;
      return schema.parse(await (w.answers[k] ?? usual[k])(counts[k]!, prompt)) as never;
    },
    chooseTraits: (_s, _c, n) => Array.from({ length: n }, () => traits),
    describeStyle: () => "STYLE GUIDE", validateScript: () => [],
    narrate: async ({ beats, voice, outDir }): Promise<Narration> => {
      w.calls.push("narrate"); mkdirSync(outDir, { recursive: true });
      const wavPath = join(outDir, "narration.wav"); writeFileSync(wavPath, "wav");
      let t = 0;
      const timed = beats.map((b) => { const start = t, step = 1 / (w.wps * voice.speed); const ws = b.narration.split(" ").map((text) => ({ text, start: t, end: (t += step) })); t += b.holdSeconds; return { beatId: b.id, start, end: t, words: ws }; });
      return { wavPath, durationSec: t, beats: timed };
    },
    renderVideo: async ({ outDir, narration }) => {
      w.calls.push("render"); const filePath = join(outDir, "video.mp4"), thumbnailPath = join(outDir, "thumbnail.jpg");
      writeFileSync(filePath, "mp4"); writeFileSync(thumbnailPath, "jpg"); return { filePath, thumbnailPath, durationSec: narration.durationSec };
    },
    inspectMedia: async (_f, n) => ({ ...good, durationSec: n.durationSec, ...w.media }),
    now: () => new Date(w.clock.t),
  };
  return w;
}
export const store = () => new Store(":memory:");
