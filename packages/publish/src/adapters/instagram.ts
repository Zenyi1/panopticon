import { readFileSync } from "node:fs";
import type { Account } from "@pan/core";
import { numberOrNull, type Adapter, type CommentRow, type MetricRow, type Outcome, type PublishContext } from "../adapter.ts";
import { PanError } from "../errors.ts";
import { graph, GRAPH_VERSION, pageToken } from "../meta.ts";

const ig = (a: Account) => {
  const id = String(a.meta.igUserId ?? "");
  if (!/^\d+$/.test(id)) throw new PanError("auth", "Instagram is not connected.");
  return id;
};
const httpsOrNull = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : null);

/** A container can be published once only, so asking again with the same container never makes a second Reel. */
export const instagram: Adapter = {
  route: "instagram_api",
  owns: (id) => /^\d+$/.test(id),
  async publish(c: PublishContext): Promise<Outcome> {
    const { env, account, job } = c, user = ig(account), token = pageToken(account.id);
    const done = async (id: string): Promise<Outcome> => {
      let url: string | null = null;
      try { url = httpsOrNull((await graph(env, token, `${id}?fields=permalink`))?.permalink); } catch { /* the Reel is out; the link is a nicety */ }
      return { kind: "published", externalId: id, url };
    };
    const findReel = async (): Promise<Outcome> => {
      const since = Date.parse(job.startedAt) - 5 * 60_000, flat = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
      const hit = ((await graph(env, token, `${user}/media?fields=id,caption,timestamp&limit=25`))?.data ?? []).find((m: any) => flat(m.caption) === flat(c.copy.caption) && Date.parse(m.timestamp) >= since);
      if (hit) return done(String(hit.id));
      return { kind: "manual", uncertain: true, reason: "Instagram may have published the Reel, but it is not in the account's list." };
    };
    if (job.mediaId) return done(job.mediaId);
    if (!job.containerId) {
      if (job.committedAt) return findReel();
      c.checkpoint();
      const b = await graph(env, token, `${user}/media`, { form: { media_type: "REELS", upload_type: "resumable", caption: c.copy.caption, share_to_feed: "true", is_ai_generated: "true" } });
      if (!/^\d+$/.test(String(b?.id))) throw new PanError("transient", "Instagram did not return an upload id");
      c.save({ containerId: String(b.id), uploaded: undefined });
    }
    if (!job.uploaded) {
      c.checkpoint();
      const bytes = readFileSync(c.video.filePath!);
      const b = await graph(env, token, `https://rupload.facebook.com/ig-api-upload/${GRAPH_VERSION}/${job.containerId}`, { method: "POST", headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(bytes.length) }, bytes, timeoutMs: 240_000 });
      if (b?.success === false) throw new PanError("transient", "Instagram did not accept the upload");
      c.save({ uploaded: true });
    }
    const s = await graph(env, token, `${job.containerId}?fields=status_code,status`);
    switch (s?.status_code) {
      case "PUBLISHED": return findReel();
      case "IN_PROGRESS": return { kind: "processing", retryMs: 60_000 };
      case "ERROR": case "EXPIRED":
        if (job.committedAt) return findReel();
        c.save({ containerId: undefined, uploaded: undefined });
        throw new PanError("transient", `Instagram could not process the video: ${String(s.status ?? s.status_code)}`);
      case "FINISHED": break;
      default: throw new PanError("transient", `Instagram answered with an unknown state (${String(s?.status_code)})`);
    }
    c.commit();
    const m = await graph(env, token, `${user}/media_publish`, { form: { creation_id: job.containerId! } });
    if (!/^\d+$/.test(String(m?.id))) return { kind: "processing", retryMs: 60_000 };
    c.save({ mediaId: String(m.id) });
    return done(String(m.id));
  },
  async resolve(e, a, posts) {
    const code = (u: unknown) => /instagram\.com\/(?:[\w.]+\/)?(?:reels?|p)\/([\w-]+)/.exec(String(u ?? ""))?.[1];
    const media = (await graph(e, pageToken(a.id), `${ig(a)}/media?fields=id,permalink&limit=100`))?.data ?? [];
    const byCode = new Map<string | undefined, string>(media.map((m: any) => [code(m.permalink), String(m.id)]));
    return new Map(posts.flatMap((p) => { const c = code(p.url), id = c && byCode.get(c); return id ? [[p.id, id] as const] : []; }));
  },
  async metrics(e, a, posts) {
    const token = pageToken(a.id), rows: MetricRow[] = [];
    for (const p of posts) {
      let b;
      try { b = await graph(e, token, `${p.externalId}/insights?metric=views,likes,comments,shares,ig_reels_avg_watch_time`); }
      catch (x) { if (x instanceof PanError && x.kind === "permanent") continue; throw x; } // deleted, or no insights yet
      const m = new Map<string, number | null>((b?.data ?? []).map((d: any) => [d.name, numberOrNull(d.values?.[0]?.value ?? d.total_value?.value)]));
      const views = m.get("views") ?? null, ms = m.get("ig_reels_avg_watch_time") ?? null;
      if (views === null) continue;
      rows.push({ postId: p.id, views, likes: m.get("likes") ?? null, comments: m.get("comments") ?? null, shares: m.get("shares") ?? null, avgWatchSec: ms === null ? null : ms / 1000, retention: null, followersGained: null });
    }
    return { rows, followers: numberOrNull((await graph(e, token, `${ig(a)}?fields=followers_count`))?.followers_count) };
  },
  async comments(e, a, posts) {
    const token = pageToken(a.id), out: CommentRow[] = [], own = a.handle?.replace(/^@/, "").toLowerCase();
    for (const p of posts) {
      let b;
      try { b = await graph(e, token, `${p.externalId}/comments?fields=id,text,username,timestamp&limit=50`); }
      catch (x) { if (x instanceof PanError && x.kind === "permanent") continue; throw x; }
      for (const m of b?.data ?? []) {
        if (own && String(m.username ?? "").toLowerCase() === own) continue;
        out.push({ postId: p.id, externalId: String(m.id), author: String(m.username ?? "unknown"), text: String(m.text ?? ""), createdAt: String(m.timestamp) });
      }
    }
    return out;
  },
  async reply(e, a, id, text) { await graph(e, pageToken(a.id), `${id}/replies`, { form: { message: text } }); },
};
