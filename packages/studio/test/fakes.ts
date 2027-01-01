import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelConfig, Store, now, type Idea, type Narration, type Script } from "@pan/core";
import type { StudioDeps } from "../src/deps.ts";
import type { Planned } from "../src/explainer.ts";
import type { MediaReport } from "../src/media.ts";

process.env.PAN_DATA_DIR = mkdtempSync(join(tmpdir(), "pan-studio-"));

export const channel = (o: Record<string, unknown> = {}) => ChannelConfig.parse({ id: "ch", name: "Ch", niche: "horror stories", brief: "b", style: "s", voice: { id: "am_michael", speed: 1.1 }, formats: [{ id: "f1", description: "one" }, { id: "f2", description: "two" }], schedule: { slots: ["10:00"] }, guardrails: ["No gore"], ...o });
export const traits = { format: "f1", hookType: "h", topicCluster: "t", pacing: "medium" as const, endingType: "e" };
export const idea = (o: Partial<Idea> = {}): Idea => ({ id: "i1", channelId: "ch", title: "The Ferry", premise: "A porter waits.", traits, source: "system", status: "approved", decidedBy: "user", feedback: null, plannedFor: null, createdAt: now(), decidedAt: now(), ...o });

const VOCAB = "river stone lantern copper window ledger harbour winter baker thread engine garden copper mirror feather orchard signal bridge kettle marble".split(" ");
/** A script with the wanted number of words; `salt` makes the wording differ. */
export const script = (n = 270, salt = 1, beats = 10): Script => ({
  title: `Title ${salt}`, description: "d", hashtags: ["x"],
  beats: Array.from({ length: beats }, (_, b) => ({ id: `b${b + 1}`, holdSeconds: 0, delivery: (["curious", "urgent", "shocked"] as const)[b % 3], music: { mood: b < beats / 2 ? "curious" as const : "tension" as const, energy: 0.5 }, scene: { template: `t${(b * salt) % 7}`, params: { prop: `p${b * salt}` } },
    narration: Array.from({ length: Math.round(n / beats) }, (_, i) => VOCAB[(i * i * salt + b * 7 + i * (salt + 3)) % VOCAB.length] + (b === 0 && i === 6 ? "." : "")).join(" ") + "." })),
});
/** The shape an explanation must have: two beats of question, three steps, an answer. */
export const explained = (n = 185, salt = 2): Planned => {
  const s = script(n, salt), part = (...k: number[]) => k.map((i) => `b${i}`);
  return { ...s, beats: s.beats.map((b) => ({ ...b, holdSeconds: ["b4", "b6", "b8", "b10"].includes(b.id) ? 1 : 0 })),
    plan: { question: { text: "Which is bigger?", beats: part(1, 2) }, steps: [3, 5, 7].map((k) => ({ name: `move ${k}`, beats: part(k, k + 1) })), answer: { text: "the big one", because: "it covers both", beats: part(9, 10) }, objects: [{ id: "pizza", word: "pizza" }] } };
};
export const good: MediaReport = { durationSec: 0, width: 1080, height: 1920, fps: 30, videoCodec: "h264", audioCodec: "aac", decodeErrors: "", lufs: -14, peakDb: -1, black: [], frozen: [], captionsSeen: 1 };

/** Every line is how script(270, 2) already opens, so the fake writer "keeps" whichever wins. */
export const hooks = ["shocking-fact", "impossible-question", "mid-action", "wrong-belief", "stakes", "absurd-contrast"].map((type, i) => ({ type, line: script(270, 2).beats[0]!.narration.split(" ").slice(0, i + 1).join(" "), picture: `p${i}`, sound: `s${i}` }));
/** What a first-time viewer says; everything is fine unless changed. */
export const seen = (o = {}) => ({ ending: "It stood up and took him.", heard: true, sure: true, shown: true, biggest: true, complete: true, problem: "", swipe: null, explain: "Because.", answer: "The big one.", because: "It covers both.", lost: [], ...o });

export interface World { deps: StudioDeps; calls: string[]; prompts: string[]; systems: string[]; clock: { t: number }; answers: Partial<Record<Kind, (n: number, prompt: string) => unknown>>; media: Partial<MediaReport>; wps: number }
type Kind = "watch" | "write" | "critique" | "revise" | "repair" | "rules" | "facts" | "hooks" | "pick" | "explain" | "ideas" | "correct" | "shots" | "screen" | "child";
const kindOf = (system: string): Kind => /pitch episodes/.test(system) ? "ideas" : /one-minute maths video can explain/.test(system) ? "screen" : /fair maths teacher/.test(system) ? "child" : /thumb moving/.test(system) ? "pick" : /only the first line/.test(system) ? "hooks" : /explained it in one sentence/.test(system) ? "explain" : /scrolling through short videos/.test(system) ? "watch" : /You write and direct/.test(system) ? "write" : /script editor/.test(system) ? "critique" : /rewriting your own/.test(system) ? "revise" : /precise corrections/.test(system) ? "repair" : /You correct a finished/.test(system) ? "correct" : /staging of single shots/.test(system) ? "shots" : /compliance reviewer/.test(system) ? "rules" : "facts";

export function world(): World {
  const w: World = { calls: [], prompts: [], systems: [], clock: { t: Date.now() }, answers: {}, media: {}, wps: 2.75, deps: undefined as unknown as StudioDeps };
  const counts: Record<string, number> = {};
  const usual: Record<Kind, (n: number, prompt: string) => unknown> = {
    write: () => script(), critique: () => ({ notes: [{ beat: "b1", problem: "flat", fix: "sharper" }], hook: true, rises: ["b3", "b6", "b9"], flat: [] }), revise: () => script(270, 2), repair: () => ({ beats: [] }),
    rules: () => ({ rules: [1, 2, 3, 4].map((rule) => ({ rule, broken: false, why: "fine" })) }), facts: () => ({ claims: [{ claim: "c", verdict: "correct" }] }), ideas: () => ({ ideas: [] }), watch: () => seen(),
    hooks: () => ({ hooks }), pick: () => ({ best: 1, why: "short" }), explain: () => ({ correct: true, why: "yes" }), child: () => ({ answer: true, reason: true, why: "yes" }), screen: () => ({ verdicts: [] }), correct: () => ({}), shots: () => ({ shots: [] }),
  };
  w.deps = {
    ask: async ({ system, prompt, schema }) => {
      const k = kindOf(system); w.calls.push(k); w.prompts.push(prompt); w.systems.push(system); counts[k] = (counts[k] ?? 0) + 1;
      return schema.parse(await (w.answers[k] ?? usual[k])(counts[k]!, prompt)) as never;
    },
    chooseTraits: (_s, _c, n) => Array.from({ length: n }, () => traits),
    describeStyle: () => "STYLE GUIDE", validateScript: () => [],
    measureActivity: () => ({ longestStaticSec: 2.5, avgShotSec: 2.4, changesPerMinute: 40, quietestAt: 0 }),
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
/** Measures as if every beat were one unbroken picture. */
export const byBeat = (w: World) => { w.deps.measureActivity = (_s, _x, n) => {
  const len = n.beats.map((b) => b.end - b.start), longest = Math.max(...len);
  return { longestStaticSec: longest, avgShotSec: n.durationSec / len.length, changesPerMinute: 40, quietestAt: n.beats[len.indexOf(longest)]!.start };
}; };
export const store = () => new Store(":memory:");
