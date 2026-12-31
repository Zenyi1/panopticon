/** Titles and captions per platform, and the steps for posting by hand. */
import { getChannel, type ChannelConfig, type Platform, type Video } from "@pan/core";

export interface Copy { title: string; caption: string; tags: string[] }

/** The channel file may have been removed since the video was made; posting still works without it. */
export function channelOrNull(id: string): ChannelConfig | null { try { return getChannel(id); } catch { return null; } }

const cut = (s: string, max: number) => {
  if (s.length <= max) return s;
  const part = s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, ""), sp = part.lastIndexOf(" ");
  return `${(sp > max * 0.6 ? part.slice(0, sp) : part).trimEnd()}…`;
};
export function buildCopy(platform: Platform, video: Video, channel: ChannelConfig | null = channelOrNull(video.channelId)): Copy {
  const seen = new Set<string>();
  // Five tags: enough to classify the video, and within every platform's limit.
  const tags = [...(video.script?.hashtags ?? []), ...(channel?.hashtags ?? [])].map((t) => t.replace(/[^\p{L}\p{N}_]/gu, ""))
    .filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 5);
  const hash = tags.map((t) => `#${t}`).join(" ");
  // YouTube refuses angle brackets in titles and descriptions.
  const clean = (s: string) => (platform === "youtube" ? s.replace(/[<>]/g, "") : s).trim();
  const title = cut(clean(video.script?.title ?? video.title), platform === "tiktok" ? 150 : 100);
  const about = clean(video.script?.description ?? "");
  const text = platform === "youtube" ? about : [title, about].filter(Boolean).join("\n\n");
  const max = platform === "youtube" ? 1500 : 2200;
  return { title, caption: [cut(text, max - hash.length - 2), hash].filter(Boolean).join("\n\n"), tags };
}

/** What the owner must set by hand, because no API sets it for them. */
export function manualSteps(platform: Platform): string[] {
  const last = "Copy the link of the published video and save it here, so its results are counted.";
  if (platform === "youtube") return ["In YouTube Studio choose Create, then Upload videos, and pick the file.", "Audience: No, it's not made for kids.", "Show more, Altered content: Yes (the voice and pictures are made with AI).", "Visibility: Public.", last];
  if (platform === "tiktok") return ["Upload the file at tiktok.com/upload or in the app.", "More options: turn on AI-generated content.", "Who can watch: Everyone.", last];
  return ["In the Instagram app create a new Reel with the file.", "More options: turn on Add AI label.", "Share.", last];
}
