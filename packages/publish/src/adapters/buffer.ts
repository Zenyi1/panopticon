import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { Account, Platform, Post } from "@pan/core";
import { numberOrNull, type Adapter, type CommentRow, type MetricRow, type Outcome, type PublishContext } from "../adapter.ts";
import { buffer, bufferKey, mutationResult } from "../buffer.ts";
import type { Copy } from "../copy.ts";
import { PanError } from "../errors.ts";
import { call, retryAt, type Env } from "../http.ts";

const PREFIX = "buffer:";
const MAX_SINGLE = 100 * 1024 * 1024;
const channelOf = (a: Account) => {
  if (typeof a.meta.bufferChannelId !== "string") throw new PanError("auth", "This account is not linked to a Buffer channel.");
  return a.meta.bufferChannelId;
};
const b64 = (s: string) => Buffer.from(s).toString("base64");
const httpsOrNull = (u: unknown) => (typeof u === "string" && u.startsWith("https://") ? u : null);

/** The AI label, and "not made for kids" where the platform has it, as Buffer passes them on. */
export function metadata(platform: Platform, copy: Copy, a: Account) {
  if (platform === "tiktok") return { tiktok: { isAiGenerated: true } };
  if (platform === "instagram") return { instagram: { type: "reel", shouldShareToFeed: true, isAiGenerated: true } };
  return { youtube: { title: copy.title, categoryId: String(a.meta.categoryId ?? "24"), privacy: "public", madeForKids: false, isAiGenerated: true } };
}

async function uploadFile(c: PublishContext): Promise<string> {
  const key = bufferKey(), path = c.video.filePath!, size = statSync(path).size;
  if (size > MAX_SINGLE) throw new PanError("permanent", "The video is over 100 MB, the most Buffer takes in one upload.");
  const r = await call(c.env, "https://uploads.buffer.com/uploads", {
    method: "POST", timeoutMs: 240_000, bytes: readFileSync(path),
    headers: { Authorization: `Bearer ${key.apiKey}`, "Tus-Resumable": "1.0.0", "Content-Type": "application/offset+octet-stream", "Upload-Length": String(size), "Upload-Metadata": `filename ${b64(basename(path))},organizationId ${b64(key.organizationId)}` },
  });
  if (r.status === 201 && typeof r.body?.id === "string") return r.body.id;
  const text = `Buffer upload: ${String(r.body?.message ?? r.body?.error ?? `answered ${r.status}`)}`;
  if (r.status === 429) throw new PanError("rate", text, retryAt(c.env, r, 10));
  if (r.status === 401 || r.status === 403) throw new PanError("auth", text);
  throw new PanError(r.status >= 400 && r.status < 500 ? "permanent" : "transient", text);
}

const LIST = `query($input: PostsInput!, $after: String) { posts(input: $input, first: 50, after: $after) { edges { node { id text createdAt } } pageInfo { hasNextPage endCursor } } }`;
/** Buffer has no idempotency key. After an unclear answer, look for the post instead of sending it again. */
async function findPost(c: PublishContext): Promise<string | null> {
  const since = Date.parse(c.job.committedAt!) - 2 * 60_000;
  let after: string | null = null;
  for (let page = 0; page < 5; page++) {
    const p: any = (await buffer(c.env, LIST, { input: { organizationId: bufferKey().organizationId, filter: { channelIds: [channelOf(c.account)] } }, after })).posts;
    const hit = (p?.edges ?? []).find((x: any) => String(x.node?.text).trim() === c.copy.caption.trim() && Date.parse(x.node.createdAt) >= since);
    if (hit) return String(hit.node.id);
    if (!p?.pageInfo?.hasNextPage) break;
    after = p.pageInfo.endCursor;
  }
  return null;
}

async function create(c: PublishContext): Promise<string> {
  const q = `mutation($input: CreatePostInput!) { createPost(input: $input) { __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } } }`;
  c.commit();
  try {
    const p = mutationResult(c.env, (await buffer(c.env, q, { input: {
      channelId: channelOf(c.account), text: c.copy.caption, schedulingType: "automatic", mode: "shareNow",
      assets: [{ video: { id: c.job.assetId } }], metadata: metadata(c.post.platform, c.copy, c.account),
    } })).createPost);
    if (typeof p?.post?.id !== "string") throw new PanError("transient", "Buffer did not confirm the post");
    return p.post.id;
  } catch (x) {
    if (x instanceof PanError && x.refused) {
      const gone = x.kind === "permanent" && /asset.*not found/i.test(x.message); // unused uploads are deleted after seven days
      c.save({ committedAt: undefined, ...(gone ? { assetId: undefined } : {}) });
      if (gone) throw new PanError("transient", x.message);
    }
    throw x;
  }
}

export const bufferAdapter: Adapter = {
  route: "buffer",
  // Free plan: at most 3,000 requests in 30 days for all channels together, and results are refreshed once a day.
  minMinutes: { metrics: 8 * 60, comments: 2 * 60 },
  owns: (id) => id.startsWith(PREFIX),
  async publish(c): Promise<Outcome> {
    const { job } = c;
    if (!job.bufferPostId) {
      let id: string | null;
      if (job.committedAt) {
        id = await findPost(c);
        if (!id) {
          c.save({ misses: (job.misses ?? 0) + 1 });
          if (job.misses! < 3) return { kind: "processing", retryMs: 5 * 60_000 };
          return { kind: "manual", uncertain: true, reason: "Buffer did not answer when the post was sent, and it is not in Buffer's list." };
        }
      } else {
        channelOf(c.account);
        if (!job.assetId) { c.checkpoint(); c.save({ assetId: await uploadFile(c) }); }
        id = await create(c);
      }
      c.save({ bufferPostId: id, polls: 0 });
    }
    const p = (await buffer(c.env, `query($id: PostId!) { post(input: { id: $id }) { id status externalLink error { message } } }`, { id: job.bufferPostId })).post;
    if (p?.status === "sent") return { kind: "published", externalId: PREFIX + job.bufferPostId, url: httpsOrNull(p.externalLink) };
    if (p?.status === "error") throw new PanError("permanent", `Buffer could not publish it: ${String(p.error?.message ?? "no reason given")}`);
    if (p?.status === "draft" || p?.status === "needs_approval") return { kind: "manual", uncertain: true, reason: "The post is waiting inside Buffer. Publish it there." };
    c.save({ polls: (job.polls ?? 0) + 1 });
    return { kind: "processing", retryMs: Math.min(2 ** job.polls!, 30) * 60_000 };
  },
  async metrics(e: Env, a: Account, posts: Post[]) {
    const q = `query($input: PostsInput!, $after: String) { posts(input: $input, first: 50, after: $after) { edges { node { id metrics { type value } metricsUpdatedAt } } pageInfo { hasNextPage endCursor } } }`;
    const want = new Map(posts.map((p) => [p.externalId!.slice(PREFIX.length), p])), rows: MetricRow[] = [];
    let after: string | null = null;
    for (let page = 0; page < 3 && want.size; page++) {
      const r: any = (await buffer(e, q, { input: { organizationId: bufferKey().organizationId, filter: { status: ["sent"], channelIds: [channelOf(a)] } }, after })).posts;
      for (const { node } of r?.edges ?? []) {
        const p = want.get(node.id);
        if (!p) continue;
        want.delete(node.id);
        if (!node.metricsUpdatedAt) continue; // Buffer has not measured it yet
        const m = new Map<string, number | null>((node.metrics ?? []).map((x: any) => [x.type, numberOrNull(x.value)])), get = (k: string) => m.get(k) ?? null;
        const views = get("views");
        if (views === null) continue;
        rows.push({ postId: p.id, capturedAt: new Date(node.metricsUpdatedAt).toISOString(), views, likes: get("reactions"), comments: get("comments"), shares: get("shares"), avgWatchSec: get("averageTimeWatched"), retention: null, followersGained: get("follows") });
      }
      if (!r?.pageInfo?.hasNextPage) break;
      after = r.pageInfo.endCursor;
    }
    return { rows };
  },
  async comments(e, a, posts) {
    const q = `query($input: EngagementInboxByPostIdsInput!) { engagementInboxByPostIds(input: $input, first: 100) { edges { node { id text publishedAt isOwnEngagement author { username } ... on Comment { postId } } } } }`;
    const byId = new Map(posts.map((p) => [p.externalId!.slice(PREFIX.length), p])), out: CommentRow[] = [], ids = [...byId.keys()];
    for (let i = 0; i < ids.length; i += 40) {
      const r = await buffer(e, q, { input: { organizationId: bufferKey().organizationId, postIds: ids.slice(i, i + 40), engagementType: "comment" } });
      for (const { node } of r.engagementInboxByPostIds?.edges ?? []) {
        const p = byId.get(node.postId);
        if (!p || node.isOwnEngagement || !node.text) continue;
        out.push({ postId: p.id, externalId: PREFIX + node.id, author: String(node.author?.username ?? "unknown"), text: String(node.text), createdAt: String(node.publishedAt) });
      }
    }
    return out;
  },
  async reply(e, _a, id, text) {
    const q = `mutation($input: ReplyToEngagementInput!) { replyToEngagement(input: $input) { __typename ... on LimitReachedError { message } ... on MutationError { message } } }`;
    mutationResult(e, (await buffer(e, q, { input: { engagementId: id.slice(PREFIX.length), engagementType: "comment", text } })).replyToEngagement);
  },
};
