import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import type { Account, Post } from "@pan/core";
import { numberOrNull, type Adapter, type CommentRow, type MetricRow, type Outcome, type PublishContext } from "../adapter.ts";
import { PanError } from "../errors.ts";
import { google, googleError, googleJson, YT } from "../google.ts";
import type { Env } from "../http.ts";

const CHUNK = 8 * 1024 * 1024; // must be a multiple of 256 KiB
export const shortUrl = (id: string) => `https://www.youtube.com/shorts/${id}`;

/** A resumable session yields at most one video, and can be asked what it has received. That is what makes retries safe. */
async function upload(c: PublishContext): Promise<string | Outcome> {
  const { env, account, job } = c;
  const fd = openSync(c.video.filePath!, "r");
  try {
    const size = fstatSync(fd).size;
    if (job.sessionUri && job.size !== size && !job.committedAt) c.save({ sessionUri: undefined, sent: undefined }); // the video was rendered again
    if (!job.sessionUri) {
      if (job.committedAt) return findUpload(c);
      c.checkpoint();
      const r = await google(env, account.id, "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
        headers: { "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(size) },
        json: {
          snippet: { title: c.copy.title, description: c.copy.caption, tags: c.copy.tags, categoryId: String(account.meta.categoryId ?? "24") },
          status: { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: true },
        },
      });
      const uri = r.headers.get("location");
      if (r.status !== 200) throw googleError(env, r);
      if (!uri || !/^https:\/\/([\w-]+\.)*googleapis\.com\//.test(uri)) throw new PanError("transient", "YouTube did not return an upload address");
      c.save({ sessionUri: uri, size });
    }
    const uri = job.sessionUri!;
    let offset = 0, probe = Boolean(job.sent);
    for (;;) {
      let r;
      if (probe) r = await google(env, account.id, uri, { method: "PUT", headers: { "Content-Range": `bytes */${size}` }, bytes: new Uint8Array(0) });
      else {
        const buf = new Uint8Array(Math.min(CHUNK, size - offset));
        if (readSync(fd, buf, 0, buf.length, offset) !== buf.length) throw new PanError("transient", "The video file changed while it was being uploaded");
        if (offset + buf.length === size) c.commit(); else c.checkpoint();
        if (!job.sent) c.save({ sent: true });
        r = await google(env, account.id, uri, { method: "PUT", headers: { "Content-Type": "video/mp4", "Content-Range": `bytes ${offset}-${offset + buf.length - 1}/${size}` }, bytes: buf, timeoutMs: 240_000 });
      }
      if (r.status === 200 || r.status === 201) {
        if (typeof r.body?.id === "string") return r.body.id;
        return findUpload(c);
      }
      if (r.status === 308) {
        const next = Number(/-(\d+)$/.exec(r.headers.get("range") ?? "")?.[1] ?? -1) + 1;
        if (!probe && next <= offset) throw new PanError("transient", "YouTube did not accept the last part of the upload");
        offset = next; probe = false; continue;
      }
      if (r.status === 404 || r.status === 410) { // the session ran out, or finished long ago
        if (job.committedAt) return findUpload(c);
        c.save({ sessionUri: undefined, sent: undefined });
        throw new PanError("transient", "The upload took too long and has to start again");
      }
      throw googleError(env, r);
    }
  } finally { closeSync(fd); }
}

/** The session is gone and the last part may have arrived: look for the video on the channel itself. */
async function findUpload(c: PublishContext): Promise<string | Outcome> {
  const channelId = String(c.account.meta.youtubeChannelId ?? "");
  const b = await googleJson(c.env, c.account.id, `${YT}/playlistItems?part=snippet&maxResults=50&playlistId=UU${encodeURIComponent(channelId.slice(2))}`);
  const since = Date.parse(c.job.startedAt) - 5 * 60_000;
  const hit = (b?.items ?? []).find((i: any) => i.snippet?.title === c.copy.title && Date.parse(i.snippet?.publishedAt) >= since)?.snippet?.resourceId?.videoId;
  if (typeof hit === "string") return hit;
  return { kind: "manual", uncertain: true, reason: "The upload was cut off at the very end, and the video is not in the channel's list." };
}

async function checkPublic(c: PublishContext, id: string): Promise<Outcome> {
  const v = (await googleJson(c.env, c.account.id, `${YT}/videos?part=status&id=${encodeURIComponent(id)}`))?.items?.[0]?.status;
  if (!v) throw new PanError("transient", "YouTube does not list the uploaded video yet");
  if (["failed", "rejected", "deleted"].includes(v.uploadStatus)) throw new PanError("permanent", `YouTube did not accept the video (${v.rejectionReason ?? v.failureReason ?? v.uploadStatus})`);
  if (v.privacyStatus !== "public") return {
    kind: "manual", externalId: id, url: `https://studio.youtube.com/video/${id}/edit`,
    reason: `YouTube has the video but set it to ${v.privacyStatus}, so nobody can see it. Open it in YouTube Studio and make it public, then press Retry. If Studio does not allow that, YouTube has locked uploads from this Google project: upload the file by hand.`,
  };
  if (v.uploadStatus !== "processed") return { kind: "processing", retryMs: 60_000 };
  return { kind: "published", externalId: id, url: shortUrl(id) };
}

export const youtube: Adapter = {
  route: "youtube_api",
  owns: (id) => /^[\w-]{11}$/.test(id),
  async publish(c) {
    if (!c.job.videoId) {
      const r = await upload(c);
      if (typeof r !== "string") return r;
      c.save({ videoId: r, sessionUri: undefined });
    }
    return checkPublic(c, c.job.videoId!);
  },
  async metrics(e: Env, a: Account, posts: Post[]) {
    const ids = posts.map((p) => p.externalId!), stats = new Map<string, any>(), deep = new Map<string, Record<string, unknown>>();
    for (let i = 0; i < ids.length; i += 50)
      for (const v of (await googleJson(e, a.id, `${YT}/videos?part=statistics,status&maxResults=50&id=${ids.slice(i, i + 50).join(",")}`))?.items ?? []) stats.set(v.id, v);
    // Watch time and shares come from Analytics, two to three days late. Until then they stay unknown.
    if (ids.length) try {
      const start = posts.map((p) => p.publishedAt ?? p.scheduledFor).sort()[0]!.slice(0, 10);
      const q = new URLSearchParams({ ids: "channel==MINE", startDate: start, endDate: e.now().toISOString().slice(0, 10), dimensions: "video", metrics: "views,shares,averageViewDuration,averageViewPercentage,subscribersGained", filters: `video==${ids.slice(0, 200).join(",")}` });
      const r = await googleJson(e, a.id, `https://youtubeanalytics.googleapis.com/v2/reports?${q}`);
      const names: string[] = (r?.columnHeaders ?? []).map((h: any) => h.name);
      for (const row of r?.rows ?? []) { const o = Object.fromEntries(names.map((n, i) => [n, row[i]])); deep.set(String(o.video), o); }
    } catch (x) { if (!(x instanceof PanError) || x.kind === "auth") throw x; }
    const rows = posts.flatMap((p): MetricRow[] => {
      const v = stats.get(p.externalId!), d = deep.get(p.externalId!), views = numberOrNull(v?.statistics?.viewCount), pct = numberOrNull(d?.averageViewPercentage);
      if (views === null) return [];
      return [{ postId: p.id, views, likes: numberOrNull(v.statistics.likeCount), comments: numberOrNull(v.statistics.commentCount), shares: numberOrNull(d?.shares),
        avgWatchSec: numberOrNull(d?.averageViewDuration), retention: pct === null ? null : pct / 100, followersGained: numberOrNull(d?.subscribersGained), hidden: v.status?.privacyStatus === "private" }];
    });
    const s = (await googleJson(e, a.id, `${YT}/channels?part=statistics&mine=true`))?.items?.[0]?.statistics;
    return { rows, followers: s?.hiddenSubscriberCount ? null : numberOrNull(s?.subscriberCount) };
  },
  async comments(e, a, posts) {
    const out: CommentRow[] = [];
    for (const p of posts) {
      let b;
      try { b = await googleJson(e, a.id, `${YT}/commentThreads?part=snippet&order=time&maxResults=100&textFormat=plainText&videoId=${p.externalId}`); }
      catch (x) { if (x instanceof PanError && (x.code === "commentsDisabled" || x.code === "videoNotFound")) continue; throw x; }
      for (const t of b?.items ?? []) {
        const s = t.snippet?.topLevelComment?.snippet;
        if (!s || s.authorChannelId?.value === a.meta.youtubeChannelId) continue;
        out.push({ postId: p.id, externalId: t.snippet.topLevelComment.id, author: String(s.authorDisplayName ?? "unknown"), text: String(s.textDisplay ?? ""), createdAt: String(s.publishedAt) });
      }
    }
    return out;
  },
  async reply(e, a, id, text) { await googleJson(e, a.id, `${YT}/comments?part=snippet`, { json: { snippet: { parentId: id, textOriginal: text } } }); },
};
