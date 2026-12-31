import assert from "node:assert/strict";
import { test } from "node:test";
import { exportBundle, mayBeLive, markManuallyPosted, publishDue, sendReply, syncComments, syncMetrics } from "../src/index.ts";
import { connect, due, fakeFetch, json, minutes, setup, type Req } from "./helpers.ts";

const caption = "The Door\n\nA story.\n\n#horror";
function igSetup() { const s = setup(["instagram"]); connect(s.store, "instagram", { igUserId: "17" }, { access: "EAApage-token-value" }); return s; }
function ig() {
  const st = { state: "IN_PROGRESS", reels: 0, dropPublish: false, containers: 0 };
  const f = fakeFetch((r) => {
    const p = r.url.pathname.replace("/v27.0", "");
    if (r.url.host === "rupload.facebook.com") return json({ success: true });
    if (p === "/17/media" && r.method === "POST") { st.containers++; return json({ id: "500" }); }
    if (p === "/500") return json({ status_code: st.state });
    if (p === "/17/media_publish") { st.reels++; st.state = "PUBLISHED"; return st.dropPublish ? "drop" : json({ id: "900" }); }
    if (p === "/17/media") return json({ data: st.reels ? [{ id: "900", caption, timestamp: new Date().toISOString(), permalink: "https://www.instagram.com/reel/AbC-1/" }] : [] });
    if (p === "/900") return json({ permalink: "https://www.instagram.com/reel/AbC-1/" });
    if (p === "/900/insights") return json({ data: [{ name: "views", values: [{ value: 100 }] }, { name: "likes", values: [{ value: 0 }] }, { name: "ig_reels_avg_watch_time", values: [{ value: 30500 }] }] });
    if (p === "/17") return json({ followers_count: 5 });
  });
  return { ...f, st };
}

test("instagram: labelled as AI, uploaded from this computer, waits for processing, published once", async () => {
  const s = igSetup(), p = due(s, "instagram"), g = ig();
  await publishDue(s.store, minutes(0), g);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "publishing");
  const form = new URLSearchParams(g.calls[0]!.body), up = g.calls[1]!;
  assert.deepEqual([form.get("is_ai_generated"), form.get("media_type"), form.get("upload_type"), form.get("caption")], ["true", "REELS", "resumable", caption]);
  assert.deepEqual([up.headers.get("authorization"), up.headers.get("file_size"), up.size], ["OAuth EAApage-token-value", "1000", 1000]);
  assert.ok(g.calls.every((c) => !c.url.search.includes("token")));
  g.st.state = "FINISHED";
  await publishDue(s.store, minutes(2), g);
  const post = s.store.get("posts", { id: p.id })!;
  assert.deepEqual([post.status, post.externalId, post.url], ["published", "900", "https://www.instagram.com/reel/AbC-1/"]);
  await syncMetrics(s.store, { fetch: g.fetch, now: () => minutes(5) });
  const m = s.store.latestMetrics(p.id)!;
  assert.deepEqual([m.views, m.likes, m.shares, m.avgWatchSec], [100, 0, null, 30.5]);
  assert.deepEqual([g.st.reels, g.st.containers, g.surprises], [1, 1, []]);
});

test("instagram: publish answer lost, the Reel is found instead of posted again", async () => {
  const s = igSetup(), p = due(s, "instagram"), g = ig();
  g.st.state = "FINISHED"; g.st.dropPublish = true;
  await publishDue(s.store, minutes(0), g);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "publishing");
  await publishDue(s.store, minutes(5), g);
  assert.equal(s.store.get("posts", { id: p.id })!.externalId, "900"); assert.equal(g.st.reels, 1);
});

test("instagram: a Reel posted by hand is matched to its id at the next sync", async () => {
  const s = igSetup(), p = due(s, "instagram"), g = ig(); g.st.reels = 1;
  markManuallyPosted(s.store, p.id, "https://www.instagram.com/reel/AbC-1/?igsh=x");
  await syncMetrics(s.store, { fetch: g.fetch, now: () => minutes(5) });
  assert.equal(s.store.get("posts", { id: p.id })!.externalId, "900"); assert.equal(s.store.latestMetrics(p.id)!.views, 100);
});

function bufSetup() { const s = setup(["tiktok"]); connect(s.store, "tiktok", { bufferChannelId: "bc1" }); return s; }
function buf(create: (n: number) => Response | "drop") {
  const st = { creates: 0, listed: false, status: "sending" };
  const f = fakeFetch((r: Req) => {
    if (r.url.host === "uploads.buffer.com") return json({ id: "asset1", status: "ready" }, 201);
    const { query, variables } = JSON.parse(r.body);
    if (query.includes("createPost")) return create(++st.creates);
    if (query.includes("replyToEngagement")) return json({ data: { replyToEngagement: { __typename: "LimitReachedError", message: "daily cap" } } });
    if (query.includes("engagementInbox")) return json({ data: { engagementInboxByPostIds: { edges: [{ node: { id: "e1", postId: "bp1", text: "nice", publishedAt: "2026-12-31T10:00:00Z", isOwnEngagement: false, author: { username: "bo" } } }, { node: { id: "e2", postId: "bp1", text: "ty", isOwnEngagement: true } }] } } });
    if (query.includes("metrics")) return json({ data: { posts: { edges: [{ node: { id: "bp1", metricsUpdatedAt: "2026-12-31T00:00:00.000Z", metrics: [{ type: "views", value: 70 }, { type: "reactions", value: 3 }, { type: "averageTimeWatched", value: 20 }] } }] } } });
    if (query.includes("post(input")) { assert.equal(variables.id, "bp1"); return json({ data: { post: { id: "bp1", status: st.status, externalLink: "https://www.tiktok.com/@me/video/1" } } }); }
    if (query.includes("posts(input")) return json({ data: { posts: { edges: st.listed ? [{ node: { id: "bp1", text: caption, createdAt: new Date().toISOString() } }] : [], pageInfo: { hasNextPage: false } } } });
  });
  return { ...f, st };
}
const okPost = () => json({ data: { createPost: { __typename: "PostActionSuccess", post: { id: "bp1" } } } });

test("tiktok through buffer: file sent to Buffer, AI label set, not called posted until sent", async () => {
  const s = bufSetup(), p = due(s, "tiktok"), b = buf(okPost);
  await publishDue(s.store, minutes(0), b);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "publishing");
  const input = JSON.parse(b.calls[1]!.body).variables.input;
  assert.deepEqual([input.metadata, input.assets, input.channelId], [{ tiktok: { isAiGenerated: true } }, [{ video: { id: "asset1" } }], "bc1"]);
  assert.match(b.calls[0]!.headers.get("upload-metadata")!, /^filename \S+,organizationId \S+$/);
  b.st.status = "sent";
  await publishDue(s.store, minutes(5), b);
  const post = s.store.get("posts", { id: p.id })!;
  assert.deepEqual([post.status, post.externalId, b.st.creates], ["published", "buffer:bp1", 1]);

  await syncMetrics(s.store, { fetch: b.fetch, now: () => minutes(6) });
  const m = s.store.latestMetrics(p.id)!;
  assert.deepEqual([m.capturedAt, m.views, m.likes, m.shares, m.avgWatchSec], ["2026-12-31T00:00:00.000Z", 70, 3, null, 20]);
  const n = b.calls.length;
  await syncMetrics(s.store, { fetch: b.fetch, now: () => minutes(60) });
  assert.equal(b.calls.length, n); // the small free allowance is respected

  await syncComments(s.store, b);
  const [c, ...rest] = s.store.list("comments");
  assert.equal(rest.length, 0); assert.equal(c!.externalId, "buffer:e1");
  await assert.rejects(sendReply(s.store, c!.id, "hello", true, b), /not sent/);
  assert.equal(s.store.get("comments", { id: c!.id })!.status, "queued");
});

test("buffer: unclear answer is looked up, not repeated", async () => {
  for (const [listed, status] of [[true, "published"], [false, "manual_needed"]] as const) {
    const s = bufSetup(), p = due(s, "tiktok"), b = buf((n) => (n % 2 ? "drop" : json({}, 502)));
    b.st.status = "sent";
    await publishDue(s.store, minutes(0), b);
    b.st.listed = listed;
    for (const m of [5, 15, 25, 35]) await publishDue(s.store, minutes(m), b);
    assert.equal(s.store.get("posts", { id: p.id })!.status, status);
    assert.equal(b.st.creates, 1); assert.equal(mayBeLive(p.id), !listed);
  }
});

test("buffer: a clear refusal may be tried again; a rejected post fails", async () => {
  const s = bufSetup(), p = due(s, "tiktok"), b = buf((n) => (n === 1 ? json({ message: "slow down" }, 429, { "retry-after": "60" }) : okPost()));
  await publishDue(s.store, minutes(0), b);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "pending");
  b.st.status = "error";
  await publishDue(s.store, minutes(3), b);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "failed"); assert.equal(b.st.creates, 2);
  assert.equal(b.calls.filter((c) => c.url.host === "uploads.buffer.com").length, 1);
});

test("tiktok's own api never uploads, and the hand-off mentions the AI label", async () => {
  const s = setup(["tiktok"]), p = due(s, "tiktok"), f = fakeFetch(() => undefined);
  s.store.update("accounts", { platform: "tiktok" }, { route: "tiktok_api", status: "connected" });
  await publishDue(s.store, minutes(0), f);
  assert.equal(f.calls.length, 0); assert.equal(s.store.get("posts", { id: p.id })!.status, "manual_needed");
  assert.ok(exportBundle(s.store, p.id).steps.some((x) => /AI-generated/.test(x)));
});
