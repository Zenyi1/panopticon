/** A stranger who meets the finished story once, with no idea what it was meant to say. */
import type { ChannelConfig, Script, Traits } from "@pan/core";
import { z } from "zod";
import type { Check } from "./checks.ts";
import type { StudioDeps } from "./deps.ts";
import { viewerPrompt } from "./prompts.ts";
import { hashOf } from "./text.ts";

const View = z.object({
  ending: z.string().min(1), heard: z.boolean(), sure: z.boolean(), shown: z.boolean(), biggest: z.boolean(), complete: z.boolean(),
  problem: z.string().default(""), swipe: z.object({ beat: z.string(), why: z.string() }).nullable().default(null),
});
export interface Viewing { key: string; check: Check; /** for the writer, when the ending fails */ notes: string[] }

/** Only a format that says so may leave its story open. */
export const isSeries = (c: ChannelConfig, t: Traits) => {
  const f = c.formats.find((x) => x.id === t.format)?.description ?? "";
  return /\b(series|serial|multi-?part|to be continued|cliffhanger)\b/i.test(f) && !/\b(not|never|no)\b[^.]{0,20}\b(series|serial|multi-?part|cliffhanger)/i.test(f);
};

/** Small corrections early in the script cannot break its ending, so only the last part decides whether to ask again. */
export const viewingKey = (c: ChannelConfig, t: Traits, s: Script) => hashOf([isSeries(c, t), s.beats.slice(Math.floor(s.beats.length * 0.6)).map((b) => [b.narration, b.scene])]);

export async function watch(c: ChannelConfig, t: Traits, s: Script, d: StudioDeps): Promise<Viewing> {
  const v = await d.ask({ ...viewerPrompt(s), schema: View, timeoutMs: 900_000 }), series = isSeries(c, t);
  const faults = [
    ...(v.heard ? [] : ["the narration alone does not tell a listener what happened"]),
    ...(v.sure ? [] : ["it leaves open what became of the person or thing the story is about"]),
    ...(v.shown ? [] : ["the climax is not shown as something happening in the picture"]),
    ...(v.biggest ? [] : ["the end is not the biggest moment"]),
    ...(v.complete || series ? [] : ["it feels unfinished, like part one of something"]),
  ];
  const swipe = v.swipe ? `Would swipe away at ${v.swipe.beat}: ${v.swipe.why}` : "Would watch to the end.";
  return {
    key: viewingKey(c, t, s), check: { name: "Ending", passed: !faults.length, detail: `A first-time viewer says: "${v.ending}" ${faults.length ? `Problem: ${faults.join("; ")}. ${v.problem} ` : ""}${swipe}`.replace(/\s+/g, " ") },
    notes: faults.length ? [`The ending fails. Someone who saw it once, asked what happened at the end, said: "${v.ending}" Faults: ${faults.join("; ")}. ${v.problem} Rebuild the climax and whatever has to lead up to it: one big visible action, said plainly in the narration as it happens, then a last line that closes the story.`, ...(v.swipe ? [`${v.swipe.beat}: that viewer would have swiped away here: ${v.swipe.why}`] : [])] : [],
  };
}
