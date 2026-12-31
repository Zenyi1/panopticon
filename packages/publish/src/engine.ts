/** Scheduling and posting. One rule above all: if a video may already be out, never send it again. */
import { existsSync } from "node:fs";
import { newId, isPaused, now as isoNow, type ChannelConfig, type Platform, type Post, type Store } from "@pan/core";
import type { Adapter, Outcome, PublishContext } from "./adapter.ts";
import { bufferAdapter } from "./adapters/buffer.ts";
import { instagram } from "./adapters/instagram.ts";
import { manual, tiktokApi } from "./adapters/manual.ts";
import { youtube } from "./adapters/youtube.ts";
import { ensureAccounts } from "./accounts.ts";
import { buildCopy, channelOrNull, manualSteps } from "./copy.ts";
import { Halt, PanError } from "./errors.ts";
import { env, type Deps, type Env } from "./http.ts";
import { readSecrets, say, updateSecrets, type Job } from "./secrets.ts";

export const ADAPTERS: Record<Adapter["route"], Adapter> = { youtube_api: youtube, instagram_api: instagram, buffer: bufferAdapter, tiktok_api: tiktokApi, manual };
export const NAMES: Record<Platform, string> = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };
const MIN = 60_000, HOUR = 60 * MIN;
const MAX_FAILURES = 5, MAX_CHECKS = 8, STUCK_H = 6, RATE_LIMIT_H = 48;

export function scheduleVideo(store: Store, channel: ChannelConfig, videoId: string, when: Date): Post[] {
  const at = when.toISOString();
  ensureAccounts(store, channel);
  store.sql.exec("BEGIN IMMEDIATE");
  try {
    if (store.update("videos", { id: videoId, channelId: channel.id, status: "ready" }, { status: "scheduled", scheduledFor: at, updatedAt: isoNow() }))
      for (const platform of channel.platforms)
        store.insert("posts", { id: newId("post"), videoId, channelId: channel.id, platform, status: "pending", scheduledFor: at, publishedAt: null, externalId: null, url: null, error: null, attempts: 0 });
    else if (store.get("videos", { id: videoId, channelId: channel.id })?.status !== "scheduled") throw new Error("Only a video that is ready can be scheduled");
    store.sql.exec("COMMIT");
  } catch (e) { store.sql.exec("ROLLBACK"); throw e; }
  return store.list("posts", { videoId });
}

// ---------------------------------------------------------------- journal and lease
const saveJob = (postId: string, job: Job | null) => updateSecrets((s) => { if (job) s.jobs[postId] = job; else delete s.jobs[postId]; });
const leaseKey = (postId: string) => `publish.lease.${postId}`;
const LEASE_MS = 5 * MIN;
/** A claim that runs out by itself, so a post whose runner died is picked up again, and by one runner only. */
function lease(store: Store, postId: string) {
  const key = leaseKey(postId), mine = newId("run"), value = () => `${new Date(Date.now() + LEASE_MS).toISOString()}|${mine}`;
  const got = store.sql.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE settings.value < ?").run(key, value(), isoNow());
  if (!Number(got.changes)) return null;
  const held = () => { const v = store.setting(key); return Boolean(v?.endsWith(`|${mine}`)) && v! > isoNow(); };
  const timer = setInterval(() => { try { if (held()) store.setSetting(key, value()); } catch { /* the store was closed */ } }, MIN);
  timer.unref();
  return { held, release() { clearInterval(timer); store.sql.prepare("DELETE FROM settings WHERE key = ? AND value LIKE ?").run(key, `%|${mine}`); } };
}

/** When nothing is left to do for a video and at least one post is out, the video counts as published. */
export function finishVideo(store: Store, videoId: string) {
  const posts = store.list("posts", { videoId });
  if (posts.some((p) => p.status === "published") && !posts.some((p) => p.status === "pending" || p.status === "publishing"))
    store.update("videos", { id: videoId, status: "scheduled" }, { status: "published", updatedAt: isoNow() });
}

// ---------------------------------------------------------------- posting
async function run(store: Store, e: Env, id: string) {
  const claim = lease(store, id);
  if (!claim) return;
  try {
    // Read again under the lease: another runner may have finished it a moment ago.
    let post = store.get("posts", { id })!;
    if (post.status !== "pending" && post.status !== "publishing") return;
    const saved = readSecrets().jobs[id], t = () => e.now().getTime(), later = (ms: number) => new Date(t() + ms).toISOString();
    const channelId = post.channelId, name = NAMES[post.platform], title = store.get("videos", { id: post.videoId })?.title ?? "a video";
    if (saved?.notBefore && Date.parse(saved.notBefore) > t()) return;
    // While paused we may still ask how a post that was already sent turned out, but start nothing.
    if ((isPaused(store, channelId) || channelOrNull(channelId)?.active === false) && !saved?.committedAt) return;

    const handOver = (reason: string, o: { uncertain?: boolean; externalId?: string; url?: string } = {}) => {
      const text = o.uncertain ? `It may already be on ${name}: look there before you do anything. ${reason}` : reason;
      if (o.uncertain) saveJob(id, { ...(readSecrets().jobs[id] ?? { startedAt: isoNow(), failures: 0 }), uncertain: true, notBefore: undefined });
      if (!store.update("posts", { id, status: ["pending", "publishing"] }, { status: "manual_needed", error: say(text), ...(o.externalId ? { externalId: o.externalId } : {}), ...(o.url ? { url: o.url } : {}) })) return;
      store.log("publisher", `${name} needs you for "${title}": ${say(text)}`, { channelId, level: "warn" });
      finishVideo(store, post.videoId);
    };
    // The journal is written before the claim, so a claimed post without one means the journal was lost.
    if (post.status === "publishing" && !saved) return handOver("The record of this upload is gone.", { uncertain: true });

    const job: Job = saved ?? { startedAt: e.now().toISOString(), failures: 0 };
    const account = store.get("accounts", { channelId, platform: post.platform }), video = store.get("videos", { id: post.videoId });
    if (!job.committedAt) {
      if (!account || (account.route !== "manual" && account.route !== "tiktok_api" && account.status !== "connected"))
        return handOver(`${name} is not connected${account?.error ? ` (${account.error})` : ""}. Connect it and press Retry, or post this one by hand.`);
    }
    if (!account || !video) return handOver("The account or video record is missing.", { uncertain: Boolean(job.committedAt) });

    saveJob(id, job);
    if (post.status === "pending") {
      if (!store.update("posts", { id, status: "pending" }, { status: "publishing", attempts: post.attempts + 1, error: null })) return;
      post = { ...post, status: "publishing", attempts: post.attempts + 1 };
    }
    const save = (patch: Partial<Job>) => { Object.assign(job, patch); saveJob(id, job); };
    const ctx: PublishContext = {
      env: e, account, post, video, copy: buildCopy(post.platform, video), job, save,
      checkpoint() {
        if (!claim.held() || store.get("posts", { id })?.status !== "publishing") throw new Halt("lost");
        if (isPaused(store, channelId)) throw new Halt("paused");
      },
      commit() { ctx.checkpoint(); save({ committedAt: job.committedAt ?? e.now().toISOString() }); },
    };
    /** Back to the queue when nothing was sent; otherwise stay claimed, so only checking can follow. */
    const wait = (until: string, error: string | null) => {
      save({ notBefore: until });
      store.update("posts", { id, status: "publishing" }, { status: job.committedAt ? "publishing" : "pending", error });
    };
    const fail = (error: string) => {
      if (store.update("posts", { id, status: "publishing" }, { status: "failed", error: say(error) }))
        store.log("publisher", `${name} failed for "${title}": ${say(error)}`, { channelId, level: "error" });
      finishVideo(store, post.videoId);
    };

    let out: Outcome;
    try {
      if (!job.committedAt && account.route !== "manual" && account.route !== "tiktok_api" && (!video.filePath || !existsSync(video.filePath))) throw new PanError("permanent", "The video file is missing.");
      out = await ADAPTERS[account.route].publish(ctx);
    } catch (x) {
      if (x instanceof Halt) {
        if (x.why === "lost" || job.committedAt) return;
        // Untouched posts go back exactly as they were, so the planner may still move them to a later slot.
        const untouched = !job.sessionUri && !job.containerId && !job.assetId && !job.failures;
        store.update("posts", { id, status: "publishing" }, { status: "pending", ...(untouched ? { attempts: post.attempts - 1 } : {}) });
        return;
      }
      const err = x instanceof PanError ? x : new PanError("transient", `Unexpected problem: ${(x as Error).message}`), msg = say(err);
      if (err.kind === "auth") {
        store.update("accounts", { id: account.id }, { status: "error", error: msg, updatedAt: isoNow() });
        if (!job.committedAt) return handOver(`${msg} Then press Retry, or post this one by hand.`);
        if (t() - Date.parse(job.committedAt) > 24 * HOUR) return handOver(msg, { uncertain: true });
        return wait(later(HOUR), msg);
      }
      if (err.kind === "permanent") return fail(err.message);
      if (err.kind === "rate") {
        if (t() - Date.parse(post.scheduledFor) > RATE_LIMIT_H * HOUR) return job.committedAt ? handOver(msg, { uncertain: true }) : fail(`${msg} (still refused after two days)`);
        return wait((err.retryAt ?? new Date(t() + HOUR)).toISOString(), msg);
      }
      save({ failures: job.failures + 1 });
      if (job.committedAt && job.failures >= MAX_CHECKS) return handOver(msg, { uncertain: true });
      if (!job.committedAt && job.failures >= MAX_FAILURES) return fail(`${msg} (gave up after ${job.failures} tries)`);
      return wait(later(Math.min(2 ** job.failures, 60) * MIN), msg);
    }

    if (out.kind === "manual") return handOver(out.reason, out);
    if (out.kind === "processing") {
      if (t() - Date.parse(job.committedAt ?? job.startedAt) > STUCK_H * HOUR) return job.committedAt ? handOver(`${name} has been processing it for ${STUCK_H} hours.`, { uncertain: true }) : fail(`${name} did not finish processing the video.`);
      return save({ notBefore: later(out.retryMs), failures: 0 }); // stays "publishing"; the next run asks again
    }
    // Recorded even if the owner cancelled a moment too late: the video is out.
    store.update("posts", { id, status: ["publishing", "cancelled"] }, { status: "published", publishedAt: e.now().toISOString(), externalId: out.externalId, url: out.url, error: null });
    saveJob(id, null);
    store.log("publisher", `Posted "${title}" on ${name}`, { channelId, data: { postId: id, url: out.url } });
    finishVideo(store, post.videoId);
  } finally { claim.release(); }
}

export async function publishDue(store: Store, now: Date = new Date(), deps: Deps = {}): Promise<void> {
  const began = Date.now(), e = env({ now: () => new Date(now.getTime() + Date.now() - began), ...deps });
  const due = store.list("posts", { status: ["publishing", "pending"] }, { orderBy: "scheduledFor" }).filter((p) => p.status === "publishing" || Date.parse(p.scheduledFor) <= now.getTime());
  for (const p of due) {
    try { await run(store, e, p.id); }
    catch (x) { store.log("publisher", `Posting to ${NAMES[p.platform]} stopped unexpectedly: ${say(x)}`, { channelId: p.channelId, level: "error" }); }
  }
}

// ---------------------------------------------------------------- the owner's side
/** True when Retry must first ask the owner to confirm that the video is not on the platform. */
export const mayBeLive = (postId: string) => Boolean(readSecrets().jobs[postId]?.uncertain);

/** Puts a failed or handed-over post back in the queue. */
export function retryPost(store: Store, postId: string, o: { confirmedNotLive?: boolean } = {}): void {
  const claim = lease(store, postId);
  if (!claim) throw new Error("This post is being worked on right now");
  try {
    const p = store.get("posts", { id: postId }), job = readSecrets().jobs[postId];
    if (!p || (p.status !== "failed" && p.status !== "manual_needed")) throw new Error("Only a failed or handed-over post can be tried again");
    if (job?.uncertain && !o.confirmedNotLive) throw new Error("This video may already be live. Look on the platform first, then confirm that it is not there.");
    // The platform already has this upload (for example locked as private): check it again instead of uploading a copy.
    const keep = p.status === "manual_needed" && job?.videoId && !o.confirmedNotLive;
    saveJob(postId, keep ? { ...job, failures: 0, notBefore: undefined } : null);
    store.update("posts", { id: postId, status: p.status }, { status: "pending", error: null, ...(keep ? {} : { externalId: null, url: null }) });
    store.update("videos", { id: p.videoId, status: "published" }, { status: "scheduled", updatedAt: isoNow() });
  } finally { claim.release(); }
}

const HOSTS: Record<Platform, RegExp> = { youtube: /(^|\.)(youtube\.com|youtu\.be)$/, tiktok: /(^|\.)tiktok\.com$/, instagram: /(^|\.)instagram\.com$/ };
export function markManuallyPosted(store: Store, postId: string, url: string): void {
  const p = store.get("posts", { id: postId });
  if (!p) throw new Error("Unknown post");
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new Error("That is not a link"); }
  if (u.protocol !== "https:" || !HOSTS[p.platform].test(u.hostname)) throw new Error(`That is not a ${NAMES[p.platform]} link`);
  u.username = u.password = "";
  const yt = p.platform === "youtube" ? (/\/(?:shorts|video|live)\/([\w-]{11})(?:\/|$)/.exec(u.pathname)?.[1] ?? /^[\w-]{11}$/.exec(u.searchParams.get("v") ?? "")?.[0] ?? (u.hostname.endsWith("youtu.be") ? /^\/([\w-]{11})$/.exec(u.pathname)?.[1] : undefined)) : undefined;
  if (p.platform === "youtube" && !yt) throw new Error("That link does not point to a YouTube video");
  const claim = lease(store, postId);
  if (!claim) throw new Error("This post is being uploaded right now. Wait for it to finish.");
  try {
    // Instagram ids are looked up at the next sync; TikTok offers no way to read results of posts made by hand.
    if (!store.update("posts", { id: postId, status: ["pending", "manual_needed", "failed"] }, { status: "published", publishedAt: isoNow(), url: u.href, externalId: yt ?? null, error: null })) throw new Error("This post is already published, cancelled or being uploaded");
    saveJob(postId, null);
  } finally { claim.release(); }
  store.log("owner", `Marked as posted on ${NAMES[p.platform]}`, { channelId: p.channelId, data: { postId, url: u.href } });
  finishVideo(store, p.videoId);
}

export function exportBundle(store: Store, postId: string): { filePath: string; caption: string; title: string; steps: string[]; warning: string | null } {
  const p = store.get("posts", { id: postId }), v = p && store.get("videos", { id: p.videoId });
  if (!p || !v) throw new Error("Unknown post");
  if (!v.filePath || !existsSync(v.filePath)) throw new Error("The video file is missing");
  const { title, caption } = buildCopy(p.platform, v);
  return { filePath: v.filePath, caption, title, steps: manualSteps(p.platform), warning: p.status !== "published" && mayBeLive(postId) ? `Check ${NAMES[p.platform]} first: this video may already be there.` : null };
}
