/** Decisions that belong to the owner. This file only ever files a proposal; nothing here acts. */
import { newId, type ChannelConfig, type Proposal, type Store } from "@pan/core";
import type { PostRecord } from "./scoring.ts";
import { groupBy, mean, median } from "./stats.ts";

const DAY = 86_400_000;
/** A fair trial, and what counts as no traction at the end of it. */
export const TRIAL = { videos: 40, days: 60, recent: 15, medianViews: 500, followers: 100 };
const COOLDOWN_DAYS = 45;

/** One open proposal per kind and channel; after a decision the subject rests for a while. */
export function fileProposal(store: Store, p: Pick<Proposal, "channelId" | "kind" | "title" | "rationale">, at: Date): Proposal | null {
  const again = store.list("proposals", { channelId: p.channelId, kind: p.kind })
    .some((o) => o.status === "open" || at.getTime() - Date.parse(o.decidedAt ?? o.createdAt) < COOLDOWN_DAYS * DAY);
  if (again) return null;
  const row = store.insert("proposals", { id: newId("prop"), ...p, status: "open", createdAt: at.toISOString(), decidedAt: null });
  store.log("brain", `Needs your decision: ${p.title}`, { channelId: p.channelId, data: { proposalId: row.id } });
  return row;
}

export function considerClosing(store: Store, channel: ChannelConfig, records: PostRecord[], at: Date): Proposal | null {
  const accounts = store.list("accounts", { channelId: channel.id });
  const followers = accounts.flatMap((a) => a.followers ?? []);
  if (accounts.some((a) => a.monetized) || followers.reduce((a, b) => a + b, 0) >= TRIAL.followers) return null;
  // Total views at 7 days per video, over the platforms that were measured. Unmeasured videos do not count as failures.
  const videos = [...groupBy(records, (r) => r.video.id).values()].flatMap((rs) => {
    const seen = rs.flatMap((r) => r.at["7d"]?.views ?? []);
    return seen.length ? [{ at: rs[0]!.publishedMs, views: seen.reduce((a, b) => a + b, 0) }] : [];
  });
  const days = videos.length ? Math.floor((at.getTime() - videos[0]!.at) / DAY) : 0;
  if (videos.length < TRIAL.videos || days < TRIAL.days) return null;
  const recent = median(videos.slice(-TRIAL.recent).map((v) => v.views)), first = median(videos.slice(0, TRIAL.recent).map((v) => v.views));
  if (recent >= TRIAL.medianViews || recent > first * 1.5) return null;
  const best = Math.max(...videos.map((v) => v.views));
  return fileProposal(store, {
    channelId: channel.id, kind: "close_channel", title: `Close ${channel.name}?`,
    rationale: [
      `${videos.length} measured videos over ${days} days have not found an audience.`,
      `The last ${TRIAL.recent} videos had a median of ${Math.round(recent)} views after 7 days (all measured platforms together); the first ${TRIAL.recent} had ${Math.round(first)}.`,
      `Average ${Math.round(mean(videos.map((v) => v.views)))}, best ${Math.round(best)}. Followers: ${followers.length ? followers.reduce((a, b) => a + b, 0) : "unknown"}.`,
      `The bar was a median of ${TRIAL.medianViews} views, or clear growth. The channel keeps running unless you approve.`,
    ].join(" "),
  }, at);
}
