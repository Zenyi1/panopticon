/** What the runner will do next if nobody touches anything. Follows the rules in apps/daemon/src/runner.ts. */
import type { Account, ChannelConfig, Idea, Platform, PostStatus, Store, Video } from "@pan/core";
import { upcomingSlots } from "../../../daemon/src/slots.ts";

const HOUR = 3_600_000;
export const WORKING = ["scripting", "voicing", "rendering", "checking"] as const;

export type EntryKind = "posted" | "scheduled" | "making" | "ready" | "review" | "approved" | "proposed" | "open";
export interface Entry {
  channelId: string; at: string; kind: EntryKind; title: string | null; ideaId: string | null; videoId: string | null;
  /** The slot is promised: a scheduled video or a pinned idea. Otherwise it is where the queue lands today. */
  fixed: boolean;
  platforms: { platform: Platform; status: PostStatus | "auto" | "by_hand"; url: string | null }[];
}

export const deadline = (c: ChannelConfig, i: Idea) => new Date(Date.parse(i.createdAt) + c.autonomy.autoApproveIdeasAfterHours * HOUR).toISOString();

/** Without a working connection the post is handed to the owner when its time comes. */
export const automatic = (a: Account | undefined) => a?.status === "connected" && a.route !== "manual" && a.route !== "tiktok_api";

const slotCache = new Map<string, Date[]>();
/** Slots after `from`. Working out time zones is slow, so a channel's list is kept for the hour. */
export function slots(c: ChannelConfig, from: Date, days: number): Date[] {
  const hour = Math.floor(from.getTime() / HOUR) * HOUR, span = Math.ceil(days) + 1;
  const key = `${c.id}|${JSON.stringify(c.schedule)}|${hour}|${span}`;
  let all = slotCache.get(key);
  if (!all) {
    if (slotCache.size > 1500) slotCache.clear();
    slotCache.set(key, all = upcomingSlots(c, new Date(hour), span));
  }
  const end = from.getTime() + days * 24 * HOUR;
  return all.filter((s) => s.getTime() > from.getTime() && s.getTime() <= end);
}

export function forecast(store: Store, c: ChannelConfig, now: Date, from: Date, to: Date): Entry[] {
  const t = now.getTime(), out: Entry[] = [];
  const accounts = new Map(store.list("accounts", { channelId: c.id }).map((a) => [a.platform, a]));
  const plannedPlatforms = c.platforms.map((platform) => {
    const a = accounts.get(platform);
    return { platform, status: automatic(a) ? "auto" as const : "by_hand" as const, url: null };
  });
  const videos = store.list("videos", { channelId: c.id, status: [...WORKING, "review", "ready", "scheduled"] }, { orderBy: "createdAt" });
  const done = store.sql.prepare("SELECT id FROM videos WHERE channelId = ? AND status = 'published' AND scheduledFor >= ? AND scheduledFor < ?")
    .all(c.id, from.toISOString(), to.toISOString()).map((r) => r.id as string);
  if (done.length) videos.push(...store.list("videos", { id: done }));
  const ideas = store.list("ideas", { channelId: c.id, status: ["proposed", "approved"] });
  const planned = new Map(videos.filter((v) => v.ideaId).map((v) => [v.id, store.get("ideas", { id: v.ideaId! })?.plannedFor ?? null]));

  const videoEntry = (v: Video, at: number, fixed: boolean): Entry => ({
    channelId: c.id, at: new Date(at).toISOString(), title: v.title, ideaId: v.ideaId, videoId: v.id, fixed,
    kind: v.status === "published" ? "posted" : v.status === "scheduled" ? "scheduled" : v.status === "review" ? "review" : v.status === "ready" ? "ready" : "making",
    platforms: v.status === "scheduled" || v.status === "published"
      ? store.list("posts", { videoId: v.id }).map((p) => ({ platform: p.platform, status: p.status === "pending" ? (automatic(accounts.get(p.platform)) ? "auto" as const : "by_hand" as const) : p.status, url: safeUrl(p.url) })) : plannedPlatforms,
  });
  const ideaEntry = (i: Idea, at: number, fixed: boolean): Entry => ({
    channelId: c.id, at: new Date(at).toISOString(), title: i.title, ideaId: i.id, videoId: null, fixed,
    kind: i.status === "approved" ? "approved" : "proposed", platforms: plannedPlatforms,
  });

  const taken = new Set<number>();
  const queue: { after: number; make: (at: number) => Entry }[] = [];
  for (const v of videos) {
    if ((v.status === "scheduled" || v.status === "published") && v.scheduledFor) {
      const at = Date.parse(v.scheduledFor); taken.add(at); out.push(videoEntry(v, at, true)); continue;
    }
    const pin = Date.parse(planned.get(v.id) ?? "");
    if (pin > t) { taken.add(pin); out.push(videoEntry(v, pin, true)); }
  }
  const pinned = (i: Idea) => i.plannedFor !== null && Date.parse(i.plannedFor) > t;
  for (const i of ideas.filter(pinned)) { const at = Date.parse(i.plannedFor!); taken.add(at); out.push(ideaEntry(i, at, true)); }

  const rank = (v: Video) => (v.status === "ready" ? 0 : v.status === "review" ? 1 : 2);
  for (const v of videos.filter((v) => v.status !== "scheduled" && v.status !== "published" && !(Date.parse(planned.get(v.id) ?? "") > t)).sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt)))
    queue.push({ after: t, make: (at) => videoEntry(v, at, false) });
  for (const i of ideas.filter((i) => i.status === "approved" && !pinned(i)).sort((a, b) => Number(b.source === "user") - Number(a.source === "user") || (a.decidedAt ?? "").localeCompare(b.decidedAt ?? "")))
    queue.push({ after: t, make: (at) => ideaEntry(i, at, false) });
  for (const i of ideas.filter((i) => i.status === "proposed" && !pinned(i)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
    queue.push({ after: Date.parse(deadline(c, i)), make: (at) => ideaEntry(i, at, false) });

  if (c.active) {
    for (const s of slots(c, now, Math.max(0, (to.getTime() - t) / (24 * HOUR)))) {
      const at = s.getTime();
      if (taken.has(at)) continue;
      const k = queue.findIndex((q) => q.after < at);
      out.push(k >= 0 ? queue.splice(k, 1)[0]!.make(at)
        : { channelId: c.id, at: s.toISOString(), kind: "open", title: null, ideaId: null, videoId: null, fixed: false, platforms: plannedPlatforms });
    }
  }
  return out.filter((e) => e.at >= from.toISOString() && e.at < to.toISOString()).sort((a, b) => a.at.localeCompare(b.at));
}

/** Links that came from a platform or a person: only plain web links are passed on. */
export function safeUrl(url: string | null | undefined): string | null {
  try { const u = new URL(url ?? ""); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
}
