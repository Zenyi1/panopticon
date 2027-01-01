import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { ROOT, Store, loadChannels, now, type Idea, type Post, type Video } from "@pan/core";
import { safeSeedDir } from "../src/dev/seed.ts";
import { startDashboard } from "../src/server/index.ts";
import { rule } from "../src/server/monetization.ts";
import { slots } from "../src/server/forecast.ts";

const HOUR = 3_600_000, dir = mkdtempSync(join(tmpdir(), "pan-dash-")), CH = "midnight-roulette";
let store: Store, url = "", close: () => Promise<void>, uncertain = new Set<string>(), calls: string[] = [], failReply = false;

const traits = { format: "monster-roulette", hookType: "a", topicCluster: "b", pacing: "medium", endingType: "c" } as const;
const idea = (o: Partial<Idea> = {}): Idea => store.insert("ideas", { id: "idea_1", channelId: CH, title: "A title", premise: "A premise", traits, source: "system", status: "proposed", decidedBy: null, feedback: null, plannedFor: null, createdAt: now(), decidedAt: null, ...o });
const video = (o: Partial<Video> = {}): Video => store.insert("videos", { id: "vid_1", channelId: CH, ideaId: null, status: "scheduled", title: "A video", script: null, traits, playbookVersion: 1, filePath: null, thumbnailPath: null, durationSec: 90, quality: null, error: null, attempts: 1, scheduledFor: new Date(Date.now() + HOUR).toISOString(), createdAt: now(), updatedAt: now(), ...o });
const post = (o: Partial<Post> = {}): Post => store.insert("posts", { id: "post_1", videoId: "vid_1", channelId: CH, platform: "youtube", status: "pending", scheduledFor: now(), publishedAt: null, externalId: null, url: null, error: null, attempts: 0, ...o });
const comment = () => store.insert("comments", { id: "com_1", postId: "post_1", channelId: CH, platform: "youtube", externalId: "x", author: "a", text: "<script>x</script>", status: "queued", suggestedReply: null, reply: null, reason: null, createdAt: now() });

const get = (path: string, headers: Record<string, string> = {}) => fetch(url + path, { headers });
const send = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(url + path, { method, headers: { "Content-Type": "application/json", Origin: url, ...headers }, body: JSON.stringify(body), redirect: "manual" });
/** fetch does not allow choosing the Host header. */
const withHost = (host: string, path = "/api/state") => new Promise<number>((resolve, reject) => {
  const u = new URL(url); request({ host: u.hostname, port: u.port, path, headers: { Host: host } }, (r) => { r.resume(); resolve(r.statusCode!); }).on("error", reject).end();
});

const publish: any = {
  ensureAccounts: () => [], setRoute: () => ({}), routesFor: () => ["youtube_api", "manual"], bufferSlotsLeft: () => 3, connectionStatus: () => [], savedApps: () => ({ google: true, meta: false, buffer: false }),
  mayBeLive: (id: string) => uncertain.has(id), retryPost: (_s: Store, id: string) => { calls.push(`retry ${id}`); }, markManuallyPosted: (_s: Store, id: string, u: string) => { calls.push(`posted ${id} ${u}`); },
  exportBundle: () => ({ filePath: "/secret/path.mp4", caption: "Cap", title: "T", steps: ["One"], warning: "Look first" }),
  sendReply: async (_s: Store, id: string, text: string, auto: boolean) => { if (failReply) throw new Error("not connected"); await new Promise((r) => setTimeout(r, 30)); calls.push(`reply ${id} ${text} ${auto}`); },
  saveGoogleApp: (o: any) => { calls.push(`google ${o.clientId}`); }, saveMetaApp() {}, saveBufferKey: async () => [], listBufferChannels: async () => [], connectBufferChannel: async () => ({}), connectInstagramToken: async () => ({}),
  beginConnection: (_s: Store, _c: string, _p: string, o: any) => { calls.push(o.redirectUri); return { url: "https://accounts.google.com/x", state: "s" }; },
  completeConnection: async (_s: Store, q: any) => { if (q.state !== "good") throw new Error("This sign-in was not started here"); return { platform: "youtube", handle: "@x" }; },
};

before(async () => {
  process.env.PAN_DATA_DIR = dir;
  store = new Store(join(dir, "t.db"));
  ({ url, close } = await startDashboard({ store, port: 0, publish, brain: { chooseTraits: () => [traits], scoreVideos: () => [], rollbackPlaybook: () => { throw new Error("no"); } } as any, studio: { retryVideo: (s: Store, v: string) => Boolean(s.update("videos", { id: v, status: "failed" }, { status: "voicing", error: null })) } as any, animation: { listStyles: () => [] } }));
});
after(async () => { await close(); store.close(); rmSync(dir, { recursive: true }); });
beforeEach(() => { for (const t of ["ideas", "videos", "posts", "comments", "proposals", "accounts", "metrics", "events", "settings", "playbooks"]) store.sql.exec(`DELETE FROM ${t}`); uncertain = new Set(); calls = []; failReply = false; });

test("only listens for its own two names", async () => {
  const port = new URL(url).port;
  assert.equal(await withHost(`127.0.0.1:${port}`), 200);
  assert.equal(await withHost(`localhost:${port}`), 200);
  for (const h of ["evil.example", `evil.example:${port}`, "127.0.0.1", `127.0.0.1:${Number(port) + 1}`, `[::1]:${port}`]) assert.equal(await withHost(h), 403, h);
  assert.equal(await withHost("evil.example", "/connect/return?state=good"), 403);
});

test("refuses changes from other sites", async () => {
  for (const Origin of ["https://evil.example", "null", url.replace("127.0.0.1", "localhost")]) assert.equal((await send("POST", "/api/pause", { paused: true }, { Origin })).status, 403, Origin);
  assert.equal((await fetch(`${url}/api/pause`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{\"paused\":true}" })).status, 403);
  assert.equal((await send("POST", "/api/pause", { paused: true }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal(store.setting("paused"), undefined);
  assert.equal((await get("/api/state", { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.match((await get("/api/state")).headers.get("content-security-policy")!, /frame-ancestors 'none'/);
});

test("a taken port rejects", async () => {
  await assert.rejects(startDashboard({ store, port: Number(new URL(url).port), publish }), /EADDRINUSE/);
});

test("pauses everything or one channel, and says what resuming sets off", async () => {
  idea({ createdAt: new Date(Date.now() - 13 * HOUR).toISOString() }); video();
  post({ scheduledFor: new Date(Date.now() - HOUR).toISOString() });
  video({ id: "vid_2" }); post({ id: "post_2", videoId: "vid_2", scheduledFor: new Date(Date.now() - 5 * HOUR).toISOString() });
  await send("POST", "/api/pause", { paused: true });
  assert.equal(store.setting("paused"), "1");
  const s = await (await get("/api/state")).json() as any;
  assert.deepEqual([s.paused, s.onResume], [true, { ideas: 1, posts: 1, moved: 1 }]);
  await send("POST", "/api/pause", { paused: true, channelId: CH });
  assert.equal(store.setting(`paused:${CH}`), "1");
  assert.equal((await send("POST", "/api/pause", { paused: true, channelId: "nope" })).status, 404);
});

test("ideas: decide once, undo, and never touch one in production", async () => {
  idea(); idea({ id: "idea_2", status: "used" });
  const r = await (await send("POST", "/api/ideas/decide", { ids: ["idea_1", "idea_2", "idea_3"], decision: "reject", reason: "Seen it" })).json() as any;
  assert.deepEqual(r.changed, ["idea_1"]); assert.deepEqual(r.missed.map((m: any) => m.why), ["already in production", "gone"]);
  assert.deepEqual([store.get("ideas", { id: "idea_1" })!.status, store.get("ideas", { id: "idea_1" })!.feedback], ["rejected", "Seen it"]);
  await send("POST", "/api/ideas/undo", { ids: ["idea_1", "idea_2"] });
  assert.deepEqual([store.get("ideas", { id: "idea_1" })!.status, store.get("ideas", { id: "idea_2" })!.status], ["proposed", "used"]);
  assert.equal((await send("PATCH", "/api/ideas/idea_2", { title: "New title" })).status, 409);
  assert.equal((await send("PATCH", "/api/ideas/idea_1", { title: "" })).status, 400);
});

test("own ideas are approved, and a slot holds only one", async () => {
  const slot = slots(loadChannels().find((c) => c.id === CH)!, new Date(), 7)[2]!.toISOString();
  const r = await send("POST", "/api/ideas", { channelId: CH, title: "Mine", plannedFor: slot });
  assert.equal(r.status, 201);
  const mine = store.list("ideas")[0]!;
  assert.deepEqual([mine.source, mine.status, mine.decidedBy, mine.plannedFor], ["user", "approved", "user", slot]);
  assert.equal((await send("POST", "/api/ideas", { channelId: CH, title: "Other", plannedFor: slot })).status, 409);
  assert.equal((await send("POST", "/api/ideas", { channelId: CH, title: "Past", plannedFor: "2020-01-01T00:00:00Z" })).status, 400);
  assert.equal((await send("POST", "/api/ideas", { channelId: CH, title: "Bad format", format: "nope" })).status, 400);
  assert.ok(!(await (await get(`/api/channels/${CH}/slots`)).json() as string[]).includes(slot));
});

test("the forecast puts pinned ideas on their slot and the rest around them", async () => {
  const s = slots(loadChannels().find((c) => c.id === CH)!, new Date(), 7).map((d) => d.toISOString());
  idea({ plannedFor: s[2]!, status: "approved" }); idea({ id: "idea_2", status: "approved", decidedAt: now() }); idea({ id: "idea_3", createdAt: new Date(Date.now() - 11 * HOUR).toISOString() });
  const d = await (await get(`/api/schedule?from=${new Date().toISOString()}&to=${new Date(Date.now() + 7 * 24 * HOUR).toISOString()}`)).json() as any;
  const e = d.rows.find((r: any) => r.id === CH).entries;
  assert.deepEqual(e.slice(0, 4).map((x: any) => [x.at, x.ideaId, x.fixed]).filter((x: any) => x[1]).map((x: any) => x[1]).sort(), ["idea_1", "idea_2", "idea_3"]);
  assert.deepEqual([e[2].ideaId, e[2].fixed, e[0].ideaId], ["idea_1", true, "idea_2"]);
  assert.equal(e[0].platforms[0].status, "by_hand", "nothing is connected");
});

test("a reply goes out once, and failures reach the owner", async () => {
  video(); post(); comment();
  const [a, b] = await Promise.all([send("POST", "/api/comments/com_1/reply", { text: "Hi" }), send("POST", "/api/comments/com_1/reply", { text: "Hi" })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]); assert.deepEqual(calls, ["reply com_1 Hi false"]);
  failReply = true;
  const r = await send("POST", "/api/comments/com_1/reply", { text: "Hi" });
  assert.deepEqual([r.status, (await r.json() as any).error], [502, "not connected"]);
  assert.equal((await send("POST", "/api/comments/com_1/reply", { text: "  " })).status, 400);
});

test("hand-off, marking as posted, and retry with confirmation", async () => {
  video(); post({ status: "manual_needed" });
  const b = await (await get("/api/posts/post_1/bundle")).json() as any;
  assert.deepEqual(b, { caption: "Cap", title: "T", steps: ["One"], warning: "Look first" });
  assert.equal((await send("POST", "/api/posts/post_1/posted", { url: "https://evil.example/youtube.com" })).status, 400);
  assert.equal((await send("POST", "/api/posts/post_1/posted", { url: "javascript:alert(1)" })).status, 400);
  assert.equal((await send("POST", "/api/posts/post_1/posted", { url: "https://youtu.be/abcdefghijk" })).status, 200);
  uncertain.add("post_1");
  assert.equal((await send("POST", "/api/posts/post_1/retry", {})).status, 409);
  assert.equal((await send("POST", "/api/posts/post_1/retry", { confirmedNotLive: true })).status, 200);
  assert.deepEqual(calls, ["posted post_1 https://youtu.be/abcdefghijk", "retry post_1"]);
});

test("one video to post by hand on three platforms counts as one thing to do", async () => {
  video(); post({ status: "manual_needed" }); post({ id: "post_2", platform: "tiktok", status: "manual_needed" }); post({ id: "post_3", platform: "instagram", status: "manual_needed" });
  const s = await (await get("/api/state")).json() as any;
  assert.equal(s.counts.yours, 1);
});

test("stopping a video only cancels posts that have not started", async () => {
  video(); post(); post({ id: "post_2", platform: "tiktok", status: "publishing" }); post({ id: "post_3", platform: "instagram", status: "manual_needed" });
  assert.equal((await send("POST", "/api/videos/vid_1/cancel")).status, 200);
  assert.deepEqual(["post_1", "post_2", "post_3"].map((id) => store.get("posts", { id })!.status), ["cancelled", "publishing", "manual_needed"]);
  assert.equal(store.get("videos", { id: "vid_1" })!.status, "scheduled");
  assert.equal((await send("POST", "/api/videos/vid_1/cancel")).status, 409);
  video({ id: "vid_2" }); post({ id: "post_4", videoId: "vid_2" });
  await send("POST", "/api/videos/vid_2/cancel");
  assert.equal(store.get("videos", { id: "vid_2" })!.status, "rejected");
});

test("review decisions, and the reason reaches the idea", async () => {
  idea({ status: "used" }); video({ status: "review", ideaId: "idea_1" });
  assert.equal((await send("POST", "/api/videos/vid_1/decide", { decision: "reject", reason: "Too slow" })).status, 200);
  assert.equal(store.get("ideas", { id: "idea_1" })!.feedback, "Too slow");
  assert.equal((await send("POST", "/api/videos/vid_1/decide", { decision: "approve" })).status, 409);
});

test("videos are served by id, with ranges, and only from the data folder", async () => {
  mkdirSync(join(dir, "videos"), { recursive: true });
  writeFileSync(join(dir, "videos", "a.mp4"), "0123456789"); writeFileSync(join(dir, "secrets.json"), "{}");
  const outside = mkdtempSync(join(tmpdir(), "pan-out-")); writeFileSync(join(outside, "b.mp4"), "x"); symlinkSync(join(outside, "b.mp4"), join(dir, "videos", "link.mp4"));
  video({ filePath: join(dir, "videos", "a.mp4") });
  for (const [id, filePath] of [["vid_s", join(dir, "secrets.json")], ["vid_o", join(outside, "b.mp4")], ["vid_l", join(dir, "videos", "link.mp4")]] as const) { video({ id, filePath }); assert.equal((await get(`/api/videos/${id}/file`)).status, 404, id); }
  const file = "/api/videos/vid_1/file", range = async (Range: string) => { const r = await get(file, { Range }); return [r.status, await r.text(), r.headers.get("content-range")]; };
  assert.equal(await (await get(file)).text(), "0123456789");
  assert.deepEqual(await range("bytes=2-4"), [206, "234", "bytes 2-4/10"]);
  assert.deepEqual(await range("bytes=7-"), [206, "789", "bytes 7-9/10"]);
  assert.deepEqual(await range("bytes=-2"), [206, "89", "bytes 8-9/10"]);
  assert.deepEqual(await range("bytes=99-"), [416, "", "bytes */10"]);
  assert.equal((await get("/api/videos/..%2F..%2Fsecrets.json/file")).status, 400);
  assert.notEqual(await (await get("/assets/..%2f..%2fpackage.json")).text().then((t) => t.includes("@pan/dashboard")), true);
  rmSync(outside, { recursive: true });
});

test("connecting: the right return address, no secrets back, results by one-time state", async () => {
  const port = new URL(url).port;
  await send("POST", "/api/connect/begin", { channelId: CH, platform: "youtube" }); await send("POST", "/api/connect/begin", { channelId: CH, platform: "instagram", handle: "x" });
  assert.deepEqual(calls, [`http://127.0.0.1:${port}/connect/return`, `http://localhost:${port}/connect/return`]);
  const saved = await send("POST", "/api/connect/app/google", { clientId: "id", clientSecret: "TOPSECRET" });
  assert.ok(!(await saved.text()).includes("TOPSECRET"));
  for (const p of ["/api/accounts", "/api/events", `/api/channels/${CH}`]) assert.ok(!(await (await get(p)).text()).includes("TOPSECRET"), p);
  // Google and Meta send the browser here from another site.
  const back = await fetch(`${url}/connect/return?state=good&code=1`, { redirect: "manual", headers: { "Sec-Fetch-Site": "cross-site" } });
  assert.deepEqual([back.status, back.headers.get("location")], [303, `${url}/#/accounts/return`]);
  assert.deepEqual(await (await get("/api/connect/result")).json(), { ok: true, message: "YouTube is connected as @x." });
  await fetch(`${url}/connect/return?state=bad`, { redirect: "manual" });
  assert.equal(((await (await get("/api/connect/result")).json()) as any).ok, false);
});

test("closing a channel only pauses it, and only after approval", async () => {
  store.insert("proposals", { id: "prop_1", channelId: CH, kind: "close_channel", title: "Close", rationale: "", status: "open", createdAt: now(), decidedAt: null });
  assert.equal(store.setting(`paused:${CH}`), undefined);
  await send("POST", "/api/proposals/prop_1/decide", { decision: "approve" });
  assert.equal(store.setting(`paused:${CH}`), "1");
  assert.equal((await send("POST", "/api/proposals/prop_1/decide", { decision: "reject" })).status, 409);
});

test("unknown numbers stay unknown", async () => {
  video({ status: "published" }); post({ status: "published", publishedAt: now(), url: "javascript:alert(1)" });
  store.insert("metrics", { postId: "post_1", capturedAt: now(), views: 10, likes: null, comments: null, shares: 2, avgWatchSec: null, retention: null, followersGained: null });
  const p = (await (await get("/api/videos/vid_1")).json() as any).postDetails[0];
  assert.deepEqual([p.metrics.likes, p.metrics.shares, p.url], [null, 2, null]);
  const c = (await (await get("/api/channels")).json() as any).channels.find((x: any) => x.id === "see-the-maths");
  assert.deepEqual([c.views7, c.followers], [null, null]);
});

test("earning rules follow the date", () => {
  assert.deepEqual([rule("youtube", new Date("2027-01-31T12:00:00Z")).now!.views, rule("youtube", new Date("2027-01-31T12:00:00Z")).next!.views], [10_000_000, 20_000_000]);
  assert.deepEqual([rule("youtube", new Date("2027-02-01T12:00:00Z")).now!.views, rule("youtube", new Date("2027-02-01T12:00:00Z")).next], [20_000_000, null]);
});

test("the seed never touches the real data", () => {
  assert.throws(() => safeSeedDir(undefined)); assert.throws(() => safeSeedDir(join(ROOT, "data")), /inside the project/); assert.throws(() => safeSeedDir("/"), /inside the project/);
  const d = mkdtempSync(join(tmpdir(), "pan-seed-")); writeFileSync(join(d, "panopticon.db"), "");
  assert.throws(() => safeSeedDir(d), /did not make/); rmSync(d, { recursive: true });
});

test("trying a failed video again goes through studio, once", async () => {
  video({ status: "failed", error: "x" });
  assert.equal((await send("POST", "/api/videos/vid_1/retry", {})).status, 200);
  assert.equal(store.get("videos", { id: "vid_1" })!.status, "voicing");
  assert.equal((await send("POST", "/api/videos/vid_1/retry", {})).status, 409);
});
