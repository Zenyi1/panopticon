import { isPaused, now as isoNow, type Account, type ChannelConfig, type Idea, type Playbook, type Post, type Store, type Video } from "@pan/core";
import { upcomingSlots } from "./slots.ts";

const HOUR = 3_600_000;
export const HORIZON_DAYS = 3;      // keep this many days of ideas in the queue
export const PRODUCE_AHEAD_H = 30;  // start making a video this long before its slot
export const LATE_LIMIT_H = 3;      // later than this, move to the next free slot instead of posting in a burst
const WORKING = ["scripting", "voicing", "rendering", "checking"] as const;

export interface Parts {
  studio: {
    proposeIdeas(s: Store, c: ChannelConfig, n: number): Promise<Idea[]>;
    createVideoFromIdea(s: Store, c: ChannelConfig, ideaId: string): Video;
    /** false while a video waits to retry, or another process is working on it */
    canProduce(s: Store, videoId: string): boolean;
    produceVideo(s: Store, c: ChannelConfig, videoId: string): Promise<Video>;
  };
  publish: {
    ensureAccounts(s: Store, c: ChannelConfig): Account[];
    scheduleVideo(s: Store, c: ChannelConfig, videoId: string, when: Date): Post[];
    publishDue(s: Store, now?: Date): Promise<void>;
    syncMetrics(s: Store): Promise<void>;
    syncComments(s: Store): Promise<void>;
  };
  brain: {
    ensurePlaybook(s: Store, c: ChannelConfig): Playbook;
    learn(s: Store, c: ChannelConfig): Promise<Playbook | null>;
    triageComments(s: Store): Promise<void>;
  };
}

export class Runner {
  private running = new Map<string, Promise<void>>();
  constructor(readonly store: Store, readonly parts: Parts, readonly channels: () => ChannelConfig[], readonly clock: () => Date = () => new Date()) {}

  private active() { return this.channels().filter((c) => c.active && !isPaused(this.store, c.id)); }

  /** One failing job is logged and never stops the others. */
  private async guard(name: string, channelId: string | null, f: () => unknown) {
    try { await f(); }
    catch (e) { this.store.log("runner", `${name} failed: ${(e as Error).message}`.slice(0, 600), { channelId, level: "error" }); }
  }
  /** Runs at most every `hours`. The time is saved first, so a crash loop cannot hammer an outside service. */
  private async every(key: string, hours: number, f: () => Promise<unknown>) {
    const last = Date.parse(this.store.setting(`last:${key}`) ?? "") || 0, t = this.clock().getTime();
    if (t - last < hours * HOUR) return;
    this.store.setSetting(`last:${key}`, new Date(t).toISOString());
    await f();
  }

  /** Fast, local bookkeeping. */
  plan() {
    for (const c of this.active()) {
      this.parts.brain.ensurePlaybook(this.store, c);
      this.parts.publish.ensureAccounts(this.store, c);
      this.approveUnanswered(c);
      this.moveMissedPosts(c);
      this.scheduleReady(c);
    }
  }

  approveUnanswered(c: ChannelConfig) {
    const cutoff = this.clock().getTime() - c.autonomy.autoApproveIdeasAfterHours * HOUR;
    for (const i of this.store.list("ideas", { channelId: c.id, status: "proposed" })) {
      if (Date.parse(i.createdAt) > cutoff) continue;
      if (this.store.update("ideas", { id: i.id, status: "proposed" }, { status: "approved", decidedBy: "timeout", decidedAt: this.clock().toISOString() }))
        this.store.log("runner", `No answer, so approved "${i.title}"`, { channelId: c.id });
    }
  }

  /** Slot times already promised to a scheduled video or to an idea the owner pinned. */
  private taken(c: ChannelConfig, except?: { ideaId?: string | null; videoId?: string }) {
    const t = new Set<number>();
    for (const v of this.store.list("videos", { channelId: c.id, status: ["scheduled", "published"] })) if (v.scheduledFor && v.id !== except?.videoId) t.add(Date.parse(v.scheduledFor));
    const inWork = new Set(this.store.list("videos", { channelId: c.id, status: [...WORKING, "review", "ready"] }).map((v) => v.ideaId));
    for (const i of this.store.list("ideas", { channelId: c.id, status: ["approved", "proposed", "used"] }))
      if (i.plannedFor && i.id !== except?.ideaId && (i.status !== "used" || inWork.has(i.id))) t.add(Date.parse(i.plannedFor));
    return t;
  }
  private nextFree(c: ChannelConfig, except: { ideaId?: string | null; videoId?: string }) {
    const taken = this.taken(c, except);
    return upcomingSlots(c, this.clock(), 60).find((s) => !taken.has(s.getTime()));
  }

  scheduleReady(c: ChannelConfig) {
    for (const v of this.store.list("videos", { channelId: c.id, status: "ready" }, { orderBy: "createdAt" })) {
      const pinned = v.ideaId ? this.store.get("ideas", { id: v.ideaId })?.plannedFor : null;
      const when = pinned && Date.parse(pinned) > this.clock().getTime() ? new Date(pinned) : this.nextFree(c, { ideaId: v.ideaId, videoId: v.id });
      if (when) this.parts.publish.scheduleVideo(this.store, c, v.id, when);
    }
  }

  /** After the laptop slept through a slot: slightly late posts still go out, very late ones move, so nothing arrives in a burst. */
  moveMissedPosts(c: ChannelConfig) {
    const limit = this.clock().getTime() - LATE_LIMIT_H * HOUR;
    for (const v of this.store.list("videos", { channelId: c.id, status: "scheduled" }, { orderBy: "scheduledFor" })) {
      if (!v.scheduledFor || Date.parse(v.scheduledFor) > limit) continue;
      const posts = this.store.list("posts", { videoId: v.id });
      if (!posts.length || posts.some((p) => p.status !== "pending" || p.attempts > 0)) continue;
      const when = this.nextFree(c, { ideaId: v.ideaId, videoId: v.id })?.toISOString();
      if (!when) continue;
      this.store.update("posts", { videoId: v.id, status: "pending" }, { scheduledFor: when });
      this.store.update("videos", { id: v.id }, { scheduledFor: when, updatedAt: isoNow() });
      this.store.log("runner", `Missed the slot for "${v.title}"; moved to ${when}`, { channelId: c.id, level: "warn" });
    }
  }

  /** Ideas for the next few days, so the owner has something to look at each morning. */
  async refillIdeas() {
    for (const c of this.active()) await this.guard("Idea generation", c.id, async () => {
      const from = this.clock(), taken = this.taken(c);
      const open = upcomingSlots(c, from, HORIZON_DAYS + c.autonomy.autoApproveIdeasAfterHours / 24).filter((s) => !taken.has(s.getTime())).length;
      const supply = this.store.list("ideas", { channelId: c.id, status: ["proposed", "approved"] }).filter((i) => !i.plannedFor).length
        + this.store.list("videos", { channelId: c.id, status: [...WORKING, "review", "ready"] }).filter((v) => !(v.ideaId && this.store.get("ideas", { id: v.ideaId })?.plannedFor)).length;
      if (open > supply) await this.every(`ideas:${c.id}`, 0.5, () => this.parts.studio.proposeIdeas(this.store, c, open - supply));
    });
  }

  /** Makes at most one video at a time: rendering already uses the whole laptop. Most urgent slot first. */
  async produceNext() {
    const jobs: { c: ChannelConfig; due: number; run: () => Promise<unknown> }[] = [];
    const t = this.clock().getTime(), soon = t + PRODUCE_AHEAD_H * HOUR;
    for (const c of this.active()) {
      const unfinished = this.store.list("videos", { channelId: c.id, status: [...WORKING] }, { orderBy: "createdAt" })[0];
      // Waiting to retry: this channel waits too (starting more would hit the same outage), but others carry on.
      if (unfinished && !this.parts.studio.canProduce(this.store, unfinished.id)) continue;
      if (unfinished) { jobs.push({ c, due: 0, run: () => this.parts.studio.produceVideo(this.store, c, unfinished.id) }); continue; }
      const start = (idea: Idea, due: number) => jobs.push({ c, due, run: async () => {
        const v = this.parts.studio.createVideoFromIdea(this.store, c, idea.id);
        await this.parts.studio.produceVideo(this.store, c, v.id);
      } });
      const ideas = this.store.list("ideas", { channelId: c.id, status: "approved" }, { orderBy: "decidedAt" });
      const pinned = ideas.filter((i) => i.plannedFor && Date.parse(i.plannedFor) <= soon).sort((a, b) => a.plannedFor!.localeCompare(b.plannedFor!))[0];
      if (pinned) start(pinned, Date.parse(pinned.plannedFor!));
      const taken = this.taken(c), waiting = this.store.list("videos", { channelId: c.id, status: ["review", "ready"] }).length;
      const slot = upcomingSlots(c, this.clock(), PRODUCE_AHEAD_H / 24).filter((s) => !taken.has(s.getTime()))[waiting];
      // The owner's own ideas go before the system's.
      const free = ideas.filter((i) => !i.plannedFor).sort((a, b) => Number(b.source === "user") - Number(a.source === "user"))[0];
      if (slot && free) start(free, slot.getTime());
    }
    const job = jobs.sort((a, b) => a.due - b.due)[0];
    if (job) await this.guard("Production", job.c.id, job.run);
  }

  async publish() {
    if (isPaused(this.store)) return;
    await this.guard("Posting", null, () => this.parts.publish.publishDue(this.store, this.clock()));
  }
  async listen() {
    if (isPaused(this.store)) return;
    await this.guard("Metrics", null, () => this.every("metrics", 3, () => this.parts.publish.syncMetrics(this.store)));
    await this.guard("Comments", null, () => this.every("comments", 0.5, async () => {
      await this.parts.publish.syncComments(this.store); await this.parts.brain.triageComments(this.store);
    }));
    for (const c of this.active()) await this.guard("Learning", c.id, () => this.every(`learn:${c.id}`, 24, () => this.parts.brain.learn(this.store, c)));
  }

  /** Lanes run side by side so a long render never delays a post; a lane never overlaps itself. */
  private lane(name: string, f: () => Promise<void>) {
    if (this.running.has(name)) return;
    this.running.set(name, this.guard(name, null, f).finally(() => this.running.delete(name)));
  }
  async tick() {
    await this.guard("Planning", null, () => this.plan());
    this.lane("publish", () => this.publish());
    this.lane("ideas", () => this.refillIdeas());
    this.lane("produce", () => this.produceNext());
    this.lane("listen", () => this.listen());
  }
  async idle() { while (this.running.size) await Promise.all(this.running.values()); }
}
