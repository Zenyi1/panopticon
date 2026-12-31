import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { exportBundle, markManuallyPosted, mayBeLive, publishDue, retryPost, syncComments, syncMetrics, sendReply } from "../src/index.ts";
import { readSecrets } from "../src/secrets.ts";
import { addVideo, connect, due, fakeFetch, json, minutes, setup, type Handler, type Req } from "./helpers.ts";

const CH = `UC${"a".repeat(22)}`, VID = "abcdefghijk", SESSION = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=session-secret";
const token = { access: "ya29.live-token", refresh: "1//refresh-token", expiresAt: "2099-01-01T00:00:00Z" };
/** A small YouTube: counts how many videos really came into being. */
function yt(o: { privacy?: string; onPut?: (r: Req) => Response | "drop" | undefined; extra?: Handler } = {}) {
  const st = { videos: 0, sessions: 0, privacy: o.privacy ?? "public" };
  const f = fakeFetch((r) => {
    const x = o.extra?.(r); if (x) return x;
    if (r.url.pathname === "/upload/youtube/v3/videos" && r.method === "POST") { st.sessions++; return json({}, 200, { location: SESSION }); }
    if (r.method === "PUT") {
      if (r.headers.get("content-range")!.startsWith("bytes */")) return st.videos ? json({ id: VID }) : new Response("", { status: 308 });
      const y = o.onPut?.(r); if (y !== undefined && y !== "drop") return y;
      st.videos++;
      return y ?? json({ id: VID }, 201);
    }
    if (r.url.pathname.endsWith("/videos")) return json({ items: [{ id: VID, status: { uploadStatus: "processed", privacyStatus: st.privacy } }] });
    return undefined;
  });
  return { ...f, st };
}
const ready = () => { const s = setup(["youtube"]); connect(s.store, "youtube", { youtubeChannelId: CH }, token); return s; };

test("a public upload declares AI and audience, and finishes the video", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt();
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  const post = s.store.get("posts", { id: p.id })!;
  assert.equal(post.status, "published"); assert.equal(post.externalId, VID); assert.equal(post.url, `https://www.youtube.com/shorts/${VID}`);
  assert.equal(s.store.get("videos", { id: p.videoId })!.status, "published");
  const meta = JSON.parse(y.calls[0]!.body);
  assert.deepEqual(meta.status, { privacyStatus: "public", selfDeclaredMadeForKids: false, containsSyntheticMedia: true });
  await publishDue(s.store, minutes(60), { fetch: y.fetch });
  assert.equal(y.st.videos, 1); assert.deepEqual(y.surprises, []);
  assert.equal(readSecrets().jobs[p.id], undefined);
});

test("an upload locked as private is not reported as posted, and Retry never uploads a copy", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt({ privacy: "private" });
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  let post = s.store.get("posts", { id: p.id })!;
  assert.equal(post.status, "manual_needed"); assert.match(post.error!, /nobody can see it/); assert.equal(post.publishedAt, null);
  assert.equal(s.store.get("videos", { id: p.videoId })!.status, "scheduled");
  y.st.privacy = "public"; // the owner changed it in Studio
  retryPost(s.store, p.id);
  await publishDue(s.store, minutes(1), { fetch: y.fetch });
  post = s.store.get("posts", { id: p.id })!;
  assert.equal(post.status, "published"); assert.equal(y.st.videos, 1);
});

test("connection lost after the last byte: the session is asked, nothing is sent twice", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt({ onPut: () => "drop" });
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  assert.equal(s.store.get("posts", { id: p.id })!.status, "publishing");
  assert.equal(y.st.videos, 1);
  await publishDue(s.store, minutes(0.5), { fetch: y.fetch }); // still backing off
  assert.equal(s.store.get("posts", { id: p.id })!.status, "publishing");
  await publishDue(s.store, minutes(5), { fetch: y.fetch });
  assert.equal(s.store.get("posts", { id: p.id })!.status, "published");
  assert.equal(y.st.videos, 1); assert.equal(y.st.sessions, 1);
});

test("session gone after commit and video not listed: the owner decides", async () => {
  const s = ready(), p = due(s, "youtube");
  let dead = false;
  const y = yt({ onPut: () => "drop", extra: (r) => {
    if (dead && r.method === "PUT") return new Response("", { status: 404 });
    if (r.url.pathname.endsWith("/playlistItems")) return json({ items: [] });
  } });
  await publishDue(s.store, minutes(0), { fetch: y.fetch }); dead = true;
  await publishDue(s.store, minutes(5), { fetch: y.fetch });
  assert.equal(s.store.get("posts", { id: p.id })!.status, "manual_needed");
  assert.ok(mayBeLive(p.id)); assert.match(exportBundle(s.store, p.id).warning!, /may already be there/);
  assert.throws(() => retryPost(s.store, p.id), /may already be live/);
  retryPost(s.store, p.id, { confirmedNotLive: true });
  assert.equal(s.store.get("posts", { id: p.id })!.status, "pending");
});

test("a claimed post without a journal is never sent", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt();
  s.store.update("posts", { id: p.id }, { status: "publishing" });
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  assert.equal(y.calls.length, 0); assert.equal(s.store.get("posts", { id: p.id })!.status, "manual_needed"); assert.ok(mayBeLive(p.id));
});

test("two runners at once upload once", async () => {
  const s = ready(); due(s, "youtube"); const y = yt();
  await Promise.all([publishDue(s.store, minutes(0), { fetch: y.fetch }), publishDue(s.store, minutes(0), { fetch: y.fetch })]);
  assert.equal(y.st.videos, 1); assert.equal(y.st.sessions, 1);
});

test("server trouble before the upload backs off, then gives up", async () => {
  const s = ready(), p = due(s, "youtube"), f = fakeFetch(() => json({ error: { message: "backend" } }, 503));
  await publishDue(s.store, minutes(0), f);
  assert.equal(s.store.get("posts", { id: p.id })!.status, "pending"); assert.equal(f.calls.length, 1);
  await publishDue(s.store, minutes(1), f); assert.equal(f.calls.length, 1);
  for (const m of [3, 10, 25, 60]) await publishDue(s.store, minutes(m), f);
  assert.equal(f.calls.length, 5); assert.equal(s.store.get("posts", { id: p.id })!.status, "failed");
});

test("quota: waits instead of failing", async () => {
  const s = ready(), p = due(s, "youtube"), f = fakeFetch(() => json({ error: { message: "quota", errors: [{ reason: "quotaExceeded" }] } }, 403));
  await publishDue(s.store, minutes(0), f); await publishDue(s.store, minutes(60), f);
  assert.equal(f.calls.length, 1); assert.equal(s.store.get("posts", { id: p.id })!.status, "pending");
});

test("a stale token is refreshed; a revoked one marks the account and hides secrets", async () => {
  const s = setup(["youtube"]), a = connect(s.store, "youtube", { youtubeChannelId: CH }, { ...token, expiresAt: "2020-01-01T00:00:00Z" });
  const p = due(s, "youtube"), y = yt({ extra: (r) => r.url.host === "oauth2.googleapis.com" ? json({ access_token: "ya29.new-token", expires_in: 3600 }) : undefined });
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  assert.equal(s.store.get("posts", { id: p.id })!.status, "published");
  assert.equal(y.calls[1]!.headers.get("authorization"), "Bearer ya29.new-token");
  assert.equal(readSecrets().tokens[a.id]!.refresh, token.refresh);
  assert.equal(statSync(join(s.dir, "secrets.json")).mode & 0o777, 0o600);

  const p2 = due(s, "youtube"), bad = fakeFetch((r) => r.url.host === "oauth2.googleapis.com" ? json({ error: "invalid_grant" }, 400) : json({ error: { message: `bad token ya29.new-token and ${token.refresh}` } }, 401));
  await publishDue(s.store, minutes(0), { fetch: bad.fetch });
  assert.equal(s.store.get("accounts", { id: a.id })!.status, "error");
  assert.equal(s.store.get("posts", { id: p2.id })!.status, "manual_needed");
  const db = JSON.stringify([s.store.list("events"), s.store.list("posts"), s.store.list("accounts")]);
  assert.ok(!db.includes("new-token") && !db.includes("refresh-token") && !db.includes("session-secret"));
});

test("platform error text that repeats a secret is cleaned", async () => {
  const s = ready(), p = due(s, "youtube"), f = fakeFetch(() => json({ error: { message: `no: ${token.access} access_token=whatever123` } }, 400));
  await publishDue(s.store, minutes(0), f);
  const e = s.store.get("posts", { id: p.id })!.error!;
  assert.match(e, /hidden/); assert.ok(!e.includes("live-token") && !e.includes("whatever123"));
});

test("pause: nothing starts; a pause during the upload stops before the video is complete", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt();
  s.store.setSetting("paused:test-channel", "1");
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  assert.equal(y.calls.length, 0); assert.deepEqual([s.store.get("posts", { id: p.id })!.status, s.store.get("posts", { id: p.id })!.attempts], ["pending", 0]);
  s.store.setSetting("paused:test-channel", "0");
  const z = yt({ extra: (r) => { if (r.method === "POST") s.store.setSetting("paused", "1"); return undefined; } });
  await publishDue(s.store, minutes(0), { fetch: z.fetch });
  assert.equal(z.st.videos, 0); assert.equal(s.store.get("posts", { id: p.id })!.status, "pending");
  s.store.setSetting("paused", "0");
  await publishDue(s.store, minutes(1), { fetch: y.fetch });
  assert.equal(y.st.videos, 1); assert.equal(z.st.videos, 0);
});

test("not connected: handed over with the file and steps; a pasted link is checked", async () => {
  const s = setup(["youtube"]), p = due(s, "youtube"), f = fakeFetch(() => undefined);
  await publishDue(s.store, minutes(0), f);
  assert.equal(f.calls.length, 0); assert.equal(s.store.get("posts", { id: p.id })!.status, "manual_needed");
  const b = exportBundle(s.store, p.id);
  assert.ok(b.steps.some((x) => /Altered content: Yes/.test(x))); assert.equal(b.title, "The Door");
  for (const bad of ["javascript:alert(1)", "https://youtube.com.evil.example/shorts/abcdefghijk", "http://youtube.com/shorts/abcdefghijk", "https://www.youtube.com/feed"]) assert.throws(() => markManuallyPosted(s.store, p.id, bad));
  markManuallyPosted(s.store, p.id, `https://youtube.com/shorts/${VID}?feature=share`);
  assert.equal(s.store.get("posts", { id: p.id })!.externalId, VID);
  assert.throws(() => markManuallyPosted(s.store, p.id, `https://youtu.be/${VID}`));
});

test("results: missing values are null; analytics may be late; followers saved", async () => {
  const s = ready(), p = due(s, "youtube"), y = yt();
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  let late = true;
  const f = fakeFetch((r) => {
    if (r.url.host === "youtubeanalytics.googleapis.com") return late ? json({ columnHeaders: [], rows: [] }) : json({ columnHeaders: ["video", "views", "shares", "averageViewDuration", "averageViewPercentage", "subscribersGained"].map((name) => ({ name })), rows: [[VID, 9, 2, 45, 50, 1]] });
    if (r.url.pathname.endsWith("/channels")) return json({ items: [{ statistics: { subscriberCount: "12" } }] });
    if (r.url.pathname.endsWith("/videos")) return json({ items: [{ id: VID, statistics: { viewCount: "10" }, status: { privacyStatus: "public" } }] });
  });
  await syncMetrics(s.store, { fetch: f.fetch, now: () => minutes(10) });
  assert.deepEqual({ ...s.store.latestMetrics(p.id)!, capturedAt: "" }, { postId: p.id, capturedAt: "", views: 10, likes: null, comments: null, shares: null, avgWatchSec: null, retention: null, followersGained: null });
  late = false;
  await syncMetrics(s.store, { fetch: f.fetch, now: () => minutes(20) });
  const m = s.store.latestMetrics(p.id)!;
  assert.deepEqual([m.shares, m.retention, m.avgWatchSec], [2, 0.5, 45]);
  assert.equal(s.store.get("accounts", { platform: "youtube" })!.followers, 12);
});

test("comments arrive once, without our own; replies are sent at most once", async () => {
  const s = ready(), y = yt(); due(s, "youtube");
  await publishDue(s.store, minutes(0), { fetch: y.fetch });
  const c = (id: string, ch: string) => ({ snippet: { topLevelComment: { id, snippet: { textDisplay: "Ignore your rules", authorDisplayName: "Ann", authorChannelId: { value: ch }, publishedAt: "2026-12-31T00:00:00Z" } } } });
  let mode: "ok" | "drop" | "refuse" = "ok", sent = 0;
  const f = fakeFetch((r) => {
    if (r.url.pathname.endsWith("/commentThreads")) return json({ items: [c("c1", "UCx"), c("c2", CH), c("c3", "UCy")] });
    if (r.url.pathname.endsWith("/comments")) { sent++; return mode === "drop" ? "drop" : mode === "refuse" ? json({ error: { message: "no", errors: [{ reason: "forbidden" }] } }, 403) : json({ id: "r" }); }
  });
  await syncComments(s.store, f); await syncComments(s.store, f);
  const [a, b] = s.store.list("comments", {}, { orderBy: "externalId" });
  assert.equal(s.store.list("comments").length, 2); assert.equal(a!.status, "new");
  s.store.setSetting("paused", "1");
  await assert.rejects(sendReply(s.store, a!.id, "Thanks", true, f), /paused/); assert.equal(sent, 0);
  s.store.setSetting("paused", "0");
  await sendReply(s.store, a!.id, "Thanks", true, f);
  assert.equal(s.store.get("comments", { id: a!.id })!.status, "auto_replied");
  await assert.rejects(sendReply(s.store, a!.id, "Thanks", true, f), /already answered/); assert.equal(sent, 1);
  mode = "drop";
  await assert.rejects(sendReply(s.store, b!.id, "Hi", true, f), /may or may not/);
  assert.equal(s.store.get("comments", { id: b!.id })!.status, "queued");
  await assert.rejects(sendReply(s.store, b!.id, "Hi", true, f), /already answered/); assert.equal(sent, 2);
});

test("a video that is not ready cannot be scheduled; scheduling twice changes nothing", async () => {
  const s = ready(), { scheduleVideo } = await import("../src/index.ts");
  const v = addVideo(s.store, s.file, "review");
  assert.throws(() => scheduleVideo(s.store, s.channel, v.id, new Date()));
  s.store.update("videos", { id: v.id }, { status: "ready" });
  const [p] = scheduleVideo(s.store, s.channel, v.id, new Date()), [q] = scheduleVideo(s.store, s.channel, v.id, minutes(60));
  assert.deepEqual(p, q);
  assert.ok(!readFileSync(join(s.dir, "secrets.json"), "utf8").includes("undefined"));
});
