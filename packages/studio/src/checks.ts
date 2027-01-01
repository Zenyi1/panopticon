import type { ChannelConfig, Narration, QualityReport, Script, Store } from "@pan/core";
import { z } from "zod";
import type { StudioDeps } from "./deps.ts";
import type { MediaReport, Span } from "./media.ts";
import { factsPrompt, flagText, forJudge, guardrailPrompt, guardrailsOf, needsFacts, type Flag } from "./prompts.ts";
import { placesWith, toPlace } from "./places.ts";
import { hashOf, lengthRange, narrationOf, sceneOverlap, textOverlap } from "./text.ts";
import { previousScripts } from "./write.ts";

export type Check = QualityReport["checks"][number];
/** "script": new words are needed. "render": the file itself is bad, so making it again may be enough. */
export interface Verdict { checks: Check[]; reasons: string[]; fix: "script" | "render" }

export const MAX_TEXT_OVERLAP = 0.15, MAX_SCENE_OVERLAP = 0.6;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const at = (s: Span[]) => s.slice(0, 4).map((x) => `${x.start.toFixed(1)} to ${x.end.toFixed(1)} s`).join(", ");

export function similarityChecks(store: Store, c: ChannelConfig, videoId: string, s: Script): Check[] {
  let text = { v: 0, title: "" }, scenes = { v: 0, title: "" };
  const mine = narrationOf(s);
  for (const p of previousScripts(store, c.id, videoId)) {
    const t = textOverlap(mine, narrationOf(p.script)), g = sceneOverlap(s, p.script);
    if (t > text.v) text = { v: t, title: p.title };
    if (g > scenes.v) scenes = { v: g, title: p.title };
  }
  const say = (x: typeof text) => x.title ? `${pct(x.v)} shared with "${x.title}"` : "nothing similar so far";
  return [
    { name: "Different words from earlier videos", passed: text.v <= MAX_TEXT_OVERLAP, detail: `${say(text)} (limit ${pct(MAX_TEXT_OVERLAP)})` },
    { name: "Different pictures from earlier videos", passed: scenes.v <= MAX_SCENE_OVERLAP, detail: `${say(scenes)} (limit ${pct(MAX_SCENE_OVERLAP)})` },
  ];
}

/** What the judges decided depends only on what they were shown. */
export const judgedPart = (c: ChannelConfig, s: Script) => hashOf([forJudge(s), guardrailsOf(c)]);
export interface Judgement { checks: Check[]; flags: Flag[] }

const Safe = z.array(z.object({ where: z.string(), onScreen: z.string().optional(), text: z.string() })).default([]);
const Report = { quote: z.string().default(""), where: z.array(z.string()).default([]), why: z.string().default(""), safe: Safe };
const explained = (r: { quote: string; safe: unknown[] }) => r.quote.trim() !== "" && r.safe.length > 0;

/** Judged by separate calls that never see the writer's reasoning. */
export async function judge(c: ChannelConfig, s: Script, d: StudioDeps): Promise<Judgement> {
  const rules = guardrailsOf(c);
  const Rules = z.object({ rules: z.array(z.object({ rule: z.number().int(), broken: z.boolean(), ...Report }).refine((r) => !r.broken || explained(r), 'a broken rule needs "quote" and "safe"')).length(rules.length) });
  const Claims = z.object({ claims: z.array(z.object({ claim: z.string(), verdict: z.enum(["correct", "overstated", "wrong"]), ...Report }).refine((r) => r.verdict === "correct" || explained(r), 'a claim that is not correct needs "quote" and "safe"')).min(1) });
  const [g, f] = await Promise.all([
    d.ask({ ...guardrailPrompt(c, s), schema: Rules, timeoutMs: 900_000 }),
    needsFacts(c) ? d.ask({ ...factsPrompt(c, s), schema: Claims, timeoutMs: 900_000 }) : null,
  ]);
  const flag = (kind: Flag["kind"], grade: Flag["grade"], r: z.infer<typeof Rules>["rules"][number] | z.infer<typeof Claims>["claims"][number], why: string): Flag => {
    const named = [...r.where, ...r.safe.map((x) => x.where)].map((w) => toPlace(s, w)).filter((w) => w !== null);
    return { kind, grade, quote: r.quote, why, safe: r.safe, where: [...new Set([...named, ...placesWith(s, r.quote)])] };
  };
  const broken = g.rules.filter((r) => r.broken).map((r) => flag("rule", "wrong", r, `${rules[r.rule - 1] ?? "A rule"} ${r.why}`));
  const bad = (f?.claims ?? []).filter((x) => x.verdict !== "correct").map((x) => flag("fact", x.verdict as Flag["grade"], x, x.why));
  const checks: Check[] = [{ name: "Channel rules", passed: !broken.length, detail: broken.length ? broken.map(flagText).join(" | ") : `${rules.length} rules respected` }];
  if (f) checks.push({ name: "Facts", passed: !bad.length, detail: bad.length ? bad.map(flagText).join(" | ") : `${f.claims.length} claims checked` });
  return { checks, flags: [...broken, ...bad] };
}

export function durationCheck(c: ChannelConfig, seconds: number): Check {
  const { min, max } = lengthRange(c);
  return { name: "Length", passed: seconds > 60.5 && seconds >= min - 0.5 && seconds <= max + 0.5, detail: `${seconds.toFixed(1)} s (allowed ${min.toFixed(0)} to ${max.toFixed(0)} s)` };
}

export function mediaChecks(c: ChannelConfig, s: Script, n: Narration, m: MediaReport): Check[] {
  const spoken = n.beats.flatMap((b) => b.words), off = s.beats.filter((b) => b.scene.params?.captions === "off").length;
  const ordered = spoken.every((w, i) => w.end >= w.start && (i === 0 || w.start >= spoken[i - 1]!.start) && w.end <= n.durationSec + 0.1);
  const whole = !m.decodeErrors && m.width === 1080 && m.height === 1920 && m.videoCodec === "h264" && m.audioCodec === "aac" && Math.abs(m.fps - 30) < 0.5 && Math.abs(m.durationSec - n.durationSec) < 0.7;
  return [
    durationCheck(c, m.durationSec),
    { name: "File", passed: whole, detail: `${m.width}x${m.height}, ${m.fps.toFixed(0)} fps, ${m.videoCodec}/${m.audioCodec ?? "no sound"}, ${m.durationSec.toFixed(1)} s for ${n.durationSec.toFixed(1)} s of narration${m.decodeErrors ? `; damaged: ${m.decodeErrors.slice(0, 200)}` : ""}` },
    { name: "Loudness", passed: m.lufs >= -18 && m.lufs <= -11 && m.peakDb <= 0.5, detail: `${m.lufs.toFixed(1)} LUFS, peak ${m.peakDb.toFixed(1)} dB` },
    { name: "No black screen", passed: !m.black.length, detail: m.black.length ? `black at ${at(m.black)}` : "none" },
    { name: "No frozen picture", passed: !m.frozen.length, detail: m.frozen.length ? `nothing moves at ${at(m.frozen)}` : "none" },
    { name: "Captions", passed: spoken.length > 0 && ordered && off <= s.beats.length * 0.2 && m.captionsSeen >= 0.6, detail: `${spoken.length} timed words, visible in ${pct(m.captionsSeen)} of sampled shots${off ? `, switched off in ${off} shots` : ""}` },
  ];
}

/** Problems a rewrite can solve, as notes for the writer. */
const SCRIPT_FAULTS = new Set(["Different words from earlier videos", "Different pictures from earlier videos", "Channel rules", "Facts", "Ending", "Understood", "Pace", "Length", "No black screen", "No frozen picture"]);
export function verdict(checks: Check[], n?: Narration): Verdict {
  const bad = checks.filter((x) => !x.passed);
  const where = (d: string) => n ? d.replace(/([\d.]+) to ([\d.]+) s/g, (m, a) => { const b = n.beats.find((x) => Number(a) < x.end); return b ? `${m} (beat ${b.beatId})` : m; }) : d;
  return { checks, reasons: bad.map((x) => `${x.name}: ${where(x.detail)}`), fix: bad.some((x) => SCRIPT_FAULTS.has(x.name)) ? "script" : "render" };
}
