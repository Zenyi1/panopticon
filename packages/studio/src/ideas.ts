import { newId, type ChannelConfig, type Idea, type Store, type Video } from "@pan/core";
import { z } from "zod";
import { withDefaults, type StudioDeps } from "./deps.ts";
import { ideasPrompt } from "./prompts.ts";
import { ideaOverlap } from "./text.ts";

const TOO_CLOSE = 0.45;

/** Pitches `count` new episodes. Returns fewer rather than a repeat when two rounds do not yield enough. */
export async function proposeIdeas(store: Store, channel: ChannelConfig, count: number, deps?: Partial<StudioDeps>): Promise<Idea[]> {
  const n = Math.min(12, Math.floor(count));
  if (n < 1) return [];
  const d = withDefaults(deps);
  let traits = await d.chooseTraits(store, channel, n);
  const all = store.list("ideas", { channelId: channel.id }, { orderBy: "createdAt", desc: true, limit: 400 });
  const rejected = all.filter((i) => i.status === "rejected"), past = all.filter((i) => i.status !== "rejected");
  const rules = store.latestPlaybook(channel.id)?.rules ?? "";
  const kept: Idea[] = [];
  let clashes: string[] = [];
  for (let round = 0; round < 2 && traits.length; round++) {
    const schema = z.object({ ideas: z.array(z.object({ brief: z.number().int().min(1).max(traits.length), title: z.string().min(3).max(100), premise: z.string().min(40) })).min(1) });
    const r = await d.ask({ ...ideasPrompt(channel, { traits, rules, past: [...kept, ...past].slice(0, 200), rejected: rejected.slice(0, 60), clashes }), schema, timeoutMs: 900_000 });
    clashes = [];
    const done = new Set<number>();
    for (const i of r.ideas) {
      if (done.has(i.brief)) continue;
      const twin = [...kept, ...all].find((p) => ideaOverlap(i, p) >= TOO_CLOSE);
      if (twin) { clashes.push(`"${i.title}" is too close to "${twin.title}"`); continue; }
      done.add(i.brief);
      kept.push({ id: newId("idea"), channelId: channel.id, title: i.title.trim(), premise: i.premise.trim(), traits: traits[i.brief - 1]!, source: "system", status: "proposed", decidedBy: null, feedback: null, plannedFor: null, createdAt: d.now().toISOString(), decidedAt: null });
    }
    traits = traits.filter((_, k) => !done.has(k + 1));
  }
  for (const i of kept) store.insert("ideas", i);
  store.log("studio", kept.length ? `Pitched ${kept.length} new idea${kept.length > 1 ? "s" : ""}: ${kept.map((i) => `"${i.title}"`).join(", ")}` : "Found no idea that was different enough from earlier ones", { channelId: channel.id, level: kept.length ? "info" : "warn" });
  return kept;
}

/** Claims an approved idea and opens a video for it. Throws if someone else already did. */
export function createVideoFromIdea(store: Store, channel: ChannelConfig, ideaId: string): Video {
  store.sql.exec("BEGIN IMMEDIATE");
  try {
    if (!store.update("ideas", { id: ideaId, channelId: channel.id, status: "approved" }, { status: "used" })) throw new Error(`Idea ${ideaId} is not approved, or is already being made`);
    const idea = store.get("ideas", { id: ideaId })!, at = new Date().toISOString();
    // Ideas typed in by the owner may name no format, or one that has since been removed.
    const format = channel.formats.some((f) => f.id === idea.traits?.format) ? idea.traits.format : channel.formats[0]!.id;
    const v: Video = {
      id: newId("vid"), channelId: channel.id, ideaId, status: "scripting", title: idea.title, script: null,
      traits: { ...idea.traits, format, hookType: idea.traits?.hookType || "open", topicCluster: idea.traits?.topicCluster || "open", pacing: idea.traits?.pacing || "medium", endingType: idea.traits?.endingType || "open" },
      playbookVersion: store.latestPlaybook(channel.id)?.version ?? 0, filePath: null, thumbnailPath: null, durationSec: null, quality: null, error: null, attempts: 0, scheduledFor: null, createdAt: at, updatedAt: at,
    };
    store.insert("videos", v);
    store.sql.exec("COMMIT");
    store.log("studio", `Started making "${v.title}"`, { channelId: channel.id, data: { videoId: v.id } });
    return v;
  } catch (e) { store.sql.exec("ROLLBACK"); throw e; }
}
