import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { Platform, VIDEO_STATUSES, isPaused, newId, now, type ChannelConfig, type Idea, type Traits, type VideoStatus } from "@pan/core";
import { Data } from "./data.ts";
import type { PartName, Parts } from "./deps.ts";
import { WORKING, deadline, safeUrl, slots } from "./forecast.ts";
import { inside, mediaFile, sendFile } from "./files.ts";
import { connectRoutes, returnAddress } from "./connect.ts";
import { Auth, PUBLIC } from "./auth.ts";
import { guard, type Hosted } from "./security.ts";

export const DIST = resolve(import.meta.dirname, "../../dist");
const DAY = 86_400_000;

class Refused extends Error { constructor(readonly status: 400 | 404 | 409 | 502 | 503, message: string) { super(message); } }

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,80}$/);
const Ids = z.array(Id).min(1).max(500);
const Title = z.string().trim().min(3, "Give it a title of at least 3 characters").max(100, "Keep the title under 100 characters");
const Premise = z.string().trim().max(4000);
const Reason = z.string().trim().max(1000).optional();
const When = z.iso.datetime({ offset: true }).transform((s) => new Date(s).toISOString());
const HOSTS: Record<Platform, string[]> = { youtube: ["youtube.com", "youtu.be"], tiktok: ["tiktok.com"], instagram: ["instagram.com"] };
const NAMES: Record<Platform, string> = { youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" };

/** The files the login page needs, from Vite's list. The rest of the app stays behind the login. */
function loginAssets(dist: string) {
  let at = 0, set = new Set<string>();
  return () => {
    try {
      const path = join(dist, ".vite/manifest.json"), m = statSync(path).mtimeMs;
      if (m === at) return set;
      const list = JSON.parse(readFileSync(path, "utf8")) as Record<string, { file: string; css?: string[]; assets?: string[]; imports?: string[]; dynamicImports?: string[] }>, seen = new Set<string>(), files = new Set<string>();
      const add = (k: string) => { const e = list[k]; if (!e || seen.has(k)) return; seen.add(k); for (const f of [e.file, ...e.css ?? [], ...e.assets ?? []]) files.add(`/${f}`); [...e.imports ?? [], ...e.dynamicImports ?? []].forEach(add); };
      add("login.html"); at = m; set = files;
    } catch { at = 0; set = new Set(); }
    return set;
  };
}

/** With `hosted` and `auth` every route needs the login, except what Auth lists. Without them this is the local copy. */
export function createApp(data: Data, port: () => number, { dist = DIST, hosted = null, auth = null }: { dist?: string; hosted?: Hosted | null; auth?: Auth | null } = {}) {
  if (hosted && !auth) throw new Error("A hosted copy needs a login");
  const { store, deps } = data, app = new Hono(), busy = new Set<string>();
  // For the proxy and the container, which ask by another name than the public one. It says nothing else.
  if (hosted) app.get("/healthz", (c) => c.text("ok"));
  app.use(guard(port, hosted));
  if (auth) app.use(auth.guard(loginAssets(dist)));
  app.use("/api/*", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: "Too much text" }, 413) }));
  app.onError((e, c) => {
    if (e instanceof Refused) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError) return c.json({ error: e.issues.map((i) => i.message).join(". ") }, 400);
    console.error("dashboard:", e);
    return c.json({ error: "Something went wrong in the dashboard server. The terminal has the details." }, 500);
  });

  const body = async <S extends z.ZodType>(c: Context, schema: S): Promise<z.infer<S>> => {
    let json: unknown;
    try { json = await c.req.json(); } catch { throw new Refused(400, "That was not valid JSON"); }
    return schema.parse(json);
  };
  const id = (c: Context) => Id.parse(c.req.param("id"));
  const channelOf = (cid: string): ChannelConfig => { const c = data.channel(cid); if (!c) throw new Refused(404, "That channel has no file in channels/"); return c; };
  const part = async <K extends PartName>(name: K): Promise<Parts[K]> => {
    const p = await deps.get(name);
    if (!p) throw new Refused(503, `This needs the ${name} package, which is not available`);
    return p;
  };
  /** Runs one outside action per key at a time, so a double click cannot send twice. */
  const once = async <T>(key: string, f: () => Promise<T>): Promise<T> => {
    if (busy.has(key)) throw new Refused(409, "Already in progress");
    busy.add(key);
    try { return await f(); } finally { busy.delete(key); }
  };
  const outside = async <T>(f: () => Promise<T> | T): Promise<T> => {
    try { return await f(); } catch (e) { throw new Refused(502, (e as Error).message.slice(0, 500)); }
  };

  // ------------------------------------------------------------- reading
  app.get("/api/state", (c) => c.json(data.state()));
  app.get("/api/today", async (c) => c.json(await data.today()));
  app.get("/api/schedule", (c) => {
    const q = z.object({ from: When, to: When }).parse(c.req.query());
    const span = Date.parse(q.to) - Date.parse(q.from), ahead = Date.parse(q.from) - Date.now();
    if (span <= 0 || span > 8 * DAY || ahead > 60 * DAY) throw new Refused(400, "Pick a week within the next 60 days");
    return c.json(data.schedule(new Date(q.from), new Date(q.to)));
  });
  app.get("/api/channels", (c) => c.json(data.channelList()));
  app.get("/api/channels/:id", async (c) => { const p = await data.channelPage(id(c)); return p ? c.json(p) : c.json({ error: "No such channel" }, 404); });
  app.get("/api/channels/:id/slots", (c) => {
    const ch = channelOf(id(c)), taken = takenSlots(ch, null);
    return c.json(slots(ch, new Date(), 21).map((s) => s.toISOString()).filter((s) => !taken.has(s)));
  });
  app.get("/api/videos", (c) => {
    const q = z.object({ status: z.string().optional(), channelId: Id.optional(), search: z.string().max(100).optional(), limit: z.coerce.number().int().min(1).max(500).default(50) }).parse(c.req.query());
    const status = q.status?.split(",").map((s) => z.enum(VIDEO_STATUSES).parse(s)) as VideoStatus[] | undefined;
    return c.json(data.videos({ ...q, status }));
  });
  app.get("/api/videos/:id", (c) => { const v = data.video(id(c)); return v ? c.json(v) : c.json({ error: "No such video" }, 404); });
  app.on(["GET", "HEAD"], "/api/videos/:id/file", (c) => {
    const v = store.get("videos", { id: id(c) }), path = mediaFile(v?.filePath);
    if (!v || !path) return c.json({ error: "No video file yet" }, 404);
    const name = v.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim().slice(0, 80) || v.id;
    return sendFile(c.req.raw, path, c.req.query("download") !== undefined ? { "Content-Disposition": `attachment; filename="video.mp4"; filename*=UTF-8''${encodeURIComponent(name)}.mp4` } : {});
  });
  app.on(["GET", "HEAD"], "/api/videos/:id/thumb", (c) => {
    const path = mediaFile(store.get("videos", { id: id(c) })?.thumbnailPath);
    return path ? sendFile(c.req.raw, path) : c.json({ error: "No picture yet" }, 404);
  });
  app.get("/api/accounts", async (c) => c.json(await data.accounts()));
  app.get("/api/events", (c) => c.json(data.events(z.object({
    before: z.coerce.number().int().positive().optional(), channelId: Id.optional(), level: z.enum(["problems"]).optional(), limit: z.coerce.number().int().min(1).max(200).default(60),
  }).parse(c.req.query()))));

  // ------------------------------------------------------------- pause
  app.post("/api/pause", async (c) => {
    const b = await body(c, z.object({ paused: z.boolean(), channelId: Id.optional() }));
    const ch = b.channelId ? channelOf(b.channelId) : null;
    store.setSetting(ch ? `paused:${ch.id}` : "paused", b.paused ? "1" : "0");
    if (!ch && !b.paused) store.setSetting("started", "1");
    store.log("owner", `${b.paused ? "Paused" : "Resumed"} ${ch ? ch.name : "everything"}${b.paused ? ", posting included" : ""}`, { channelId: ch?.id });
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------- ideas
  /** Times promised to a scheduled video or a pinned idea. */
  const takenSlots = (ch: ChannelConfig, exceptIdea: string | null) => {
    const t = new Set<string>(), at = (s: string) => new Date(s).toISOString();
    for (const v of store.list("videos", { channelId: ch.id, status: ["scheduled", "published"] })) if (v.scheduledFor) t.add(at(v.scheduledFor));
    const inWork = new Set(store.list("videos", { channelId: ch.id, status: [...WORKING, "review", "ready"] }).map((v) => v.ideaId));
    for (const i of store.list("ideas", { channelId: ch.id, status: ["proposed", "approved", "used"] }))
      if (i.plannedFor && i.id !== exceptIdea && (i.status !== "used" || inWork.has(i.id))) t.add(at(i.plannedFor));
    return t;
  };
  const checkSlot = (ch: ChannelConfig, when: string | null | undefined, ideaId: string | null) => {
    if (!when) return;
    if (Date.parse(when) <= Date.now()) throw new Refused(400, "That time has passed");
    if (Date.parse(when) > Date.now() + 60 * DAY) throw new Refused(400, "Pick a time within the next 60 days");
    if (takenSlots(ch, ideaId).has(when)) throw new Refused(409, "Something else already has that slot");
  };
  const checkFormat = (ch: ChannelConfig, format: string | undefined) => {
    if (format && !ch.formats.some((f) => f.id === format)) throw new Refused(400, "That channel has no such format");
  };
  const traitsFor = async (ch: ChannelConfig, format: string | undefined): Promise<Traits> => {
    let t: Traits | undefined;
    try { t = (await deps.get("brain"))?.chooseTraits(store, ch, 1, Math.random, format ? { format } : {})[0]; } catch (e) { console.warn("dashboard: chooseTraits failed:", (e as Error).message); }
    t ??= { format: ch.formats[0]!.id, hookType: "unspecified", topicCluster: "unspecified", pacing: "medium", endingType: "unspecified" };
    return format ? { ...t, format } : t;
  };

  app.post("/api/ideas", async (c) => {
    const b = await body(c, z.object({ channelId: Id, title: Title, premise: Premise.default(""), format: z.string().max(80).optional(), plannedFor: When.nullish() }));
    const ch = channelOf(b.channelId); checkFormat(ch, b.format);
    const traits = await traitsFor(ch, b.format);
    checkSlot(ch, b.plannedFor, null);
    const t = now();
    const idea: Idea = { id: newId("idea"), channelId: ch.id, title: b.title, premise: b.premise || b.title, traits, source: "user", status: "approved", decidedBy: "user", feedback: null, plannedFor: b.plannedFor ?? null, createdAt: t, decidedAt: t };
    store.insert("ideas", idea);
    store.log("owner", `Added the idea "${idea.title}"`, { channelId: ch.id });
    return c.json(idea, 201);
  });

  app.patch("/api/ideas/:id", async (c) => {
    const b = await body(c, z.object({ title: Title.optional(), premise: Premise.min(1, "Say what happens in the video").optional(), format: z.string().max(80).optional(), plannedFor: When.nullable().optional() }));
    const idea = store.get("ideas", { id: id(c) });
    if (!idea) throw new Refused(404, "That idea is gone");
    const ch = channelOf(idea.channelId); checkFormat(ch, b.format); checkSlot(ch, b.plannedFor, idea.id);
    const patch: Partial<Idea> = {};
    if (b.title !== undefined) patch.title = b.title;
    if (b.premise !== undefined) patch.premise = b.premise;
    if (b.format !== undefined) patch.traits = { ...idea.traits, format: b.format };
    if (b.plannedFor !== undefined) patch.plannedFor = b.plannedFor;
    if (Object.keys(patch).length && !store.update("ideas", { id: idea.id, status: ["proposed", "approved"] }, patch)) throw new Refused(409, "Too late to change: this idea is already in production or was rejected");
    if (Object.keys(patch).length) store.log("owner", b.plannedFor !== undefined && Object.keys(patch).length === 1 ? `${b.plannedFor ? "Pinned" : "Unpinned"} "${idea.title}"` : `Edited "${patch.title ?? idea.title}"`, { channelId: ch.id });
    return c.json(store.get("ideas", { id: idea.id }));
  });

  app.post("/api/ideas/decide", async (c) => {
    const b = await body(c, z.object({ ids: Ids, decision: z.enum(["approve", "reject"]), reason: Reason }));
    const changed: string[] = [], missed: { id: string; why: string }[] = [], t = now();
    for (const i of new Set(b.ids)) {
      const ok = b.decision === "approve"
        ? store.update("ideas", { id: i, status: "proposed" }, { status: "approved", decidedBy: "user", decidedAt: t })
        : store.update("ideas", { id: i, status: ["proposed", "approved"] }, { status: "rejected", decidedBy: "user", decidedAt: t, feedback: b.reason || null });
      const idea = store.get("ideas", { id: i });
      if (ok) { changed.push(i); store.log("owner", `${b.decision === "approve" ? "Approved" : "Rejected"} "${idea!.title}"${b.decision === "reject" && b.reason ? `: ${b.reason}` : ""}`, { channelId: idea!.channelId }); }
      else missed.push({ id: i, why: !idea ? "gone" : idea.status === "used" ? "already in production" : idea.status === "approved" ? "already approved" : "already rejected" });
    }
    return c.json({ changed, missed });
  });
  /** Puts ideas back on the list. The owner's own ideas go back to approved, because they never needed an answer. */
  app.post("/api/ideas/undo", async (c) => {
    const b = await body(c, z.object({ ids: Ids })), changed: string[] = [];
    for (const i of new Set(b.ids)) {
      const idea = store.get("ideas", { id: i });
      if (!idea) continue;
      const ch = data.channel(idea.channelId);
      // Its slot may have been given away since.
      const plannedFor = ch && idea.plannedFor && !takenSlots(ch, i).has(new Date(idea.plannedFor).toISOString()) ? idea.plannedFor : null;
      const back = idea.source === "user"
        ? store.update("ideas", { id: i, status: "rejected", decidedBy: "user" }, { status: "approved", feedback: null, plannedFor })
        : store.update("ideas", { id: i, status: ["approved", "rejected"], decidedBy: "user" }, { status: "proposed", decidedBy: null, decidedAt: null, feedback: null, plannedFor });
      if (back) changed.push(i);
    }
    if (changed.length) store.log("owner", `Took back ${changed.length === 1 ? "a decision" : `${changed.length} decisions`}`);
    const goesNow = changed.some((i) => { const idea = store.get("ideas", { id: i })!, ch = data.channel(idea.channelId); return idea.status === "proposed" && ch && !isPaused(store, ch.id) && deadline(ch, idea) <= now(); });
    return c.json({ changed, goesNow });
  });
  app.post("/api/channels/:id/suggest", async (c) => {
    const ch = channelOf(id(c)), b = await body(c, z.object({ count: z.number().int().min(1).max(10) })), studio = await part("studio");
    if (busy.has(`suggest:${ch.id}`)) throw new Refused(409, "Already thinking of ideas for this channel");
    void once(`suggest:${ch.id}`, () => studio.proposeIdeas(store, ch, b.count))
      .catch((e) => store.log("dashboard", `Could not get new ideas: ${(e as Error).message}`.slice(0, 500), { channelId: ch.id, level: "error" }));
    return c.json({ ok: true }, 202);
  });

  // ------------------------------------------------------------- comments
  const queued = (cid: string) => { const m = store.get("comments", { id: cid }); if (!m) throw new Refused(404, "That comment is gone"); if (m.status !== "queued") throw new Refused(409, "Already dealt with"); return m; };
  app.patch("/api/comments/:id", async (c) => {
    const b = await body(c, z.object({ suggestedReply: z.string().max(2000) }));
    if (!store.update("comments", { id: id(c), status: "queued" }, { suggestedReply: b.suggestedReply })) throw new Refused(409, "Already dealt with");
    return c.json({ ok: true });
  });
  app.post("/api/comments/:id/reply", async (c) => {
    const b = await body(c, z.object({ text: z.string().trim().min(1, "Write a reply first").max(2000) }));
    const m = queued(id(c)), publish = await part("publish");
    await once(`comment:${m.id}`, () => { queued(m.id); return outside(() => publish.sendReply(store, m.id, b.text, false)); });
    return c.json({ ok: true });
  });
  app.post("/api/comments/ignore", async (c) => {
    const b = await body(c, z.object({ ids: Ids }));
    const n = store.update("comments", { id: b.ids.filter((i) => !busy.has(`comment:${i}`)), status: "queued" }, { status: "ignored" });
    if (n) store.log("owner", `Left ${n === 1 ? "a comment" : `${n} comments`} without a reply`);
    return c.json({ changed: n });
  });

  // ------------------------------------------------------------- posts
  app.get("/api/posts/:id/bundle", async (c) => {
    const p = store.get("posts", { id: id(c) }), v = p && store.get("videos", { id: p.videoId });
    if (!p || !v) throw new Refused(404, "That post is gone");
    const publish = await part("publish"), { filePath: _, ...bundle } = await outside(() => publish.exportBundle(store, p.id));
    return c.json(bundle);
  });
  app.post("/api/posts/:id/posted", async (c) => {
    const b = await body(c, z.object({ url: z.string().trim().max(500) })), p = store.get("posts", { id: id(c) });
    if (!p) throw new Refused(404, "That post is gone");
    if (p.status !== "manual_needed" && p.status !== "failed") throw new Refused(409, "This post is not waiting for you any more");
    const url = safeUrl(b.url), host = url ? new URL(url).hostname : "";
    if (!url?.startsWith("https:") || !HOSTS[p.platform].some((h) => host === h || host.endsWith(`.${h}`))) throw new Refused(400, `Paste the https link to the ${NAMES[p.platform]} post`);
    const publish = await part("publish");
    await outside(() => publish.markManuallyPosted(store, p.id, url));
    return c.json({ ok: true });
  });
  /** The publisher refuses a post that may already be live until the owner says it is not. */
  app.post("/api/posts/:id/retry", async (c) => {
    const b = await body(c, z.object({ confirmedNotLive: z.boolean().optional() })), p = store.get("posts", { id: id(c) }), publish = await part("publish");
    if (!p) throw new Refused(404, "That post is gone");
    if (publish.mayBeLive(p.id) && !b.confirmedNotLive) throw new Refused(409, `This video may already be on ${NAMES[p.platform]}. Look there first, then confirm that it is not`);
    await outside(() => publish.retryPost(store, p.id, b));
    store.log("owner", `Asked to post to ${NAMES[p.platform]} again`, { channelId: p.channelId });
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------- videos
  app.post("/api/videos/:id/decide", async (c) => {
    const b = await body(c, z.object({ decision: z.enum(["approve", "reject"]), reason: Reason })), v = store.get("videos", { id: id(c) });
    if (!v) throw new Refused(404, "That video is gone");
    const ok = store.update("videos", { id: v.id, status: "review" }, { status: b.decision === "approve" ? "ready" : "rejected", updatedAt: now() });
    if (!ok) throw new Refused(409, "This video is not waiting for review any more");
    // The reason is kept on the idea, where learning looks for feedback.
    if (b.decision === "reject" && b.reason && v.ideaId) store.update("ideas", { id: v.ideaId }, { feedback: b.reason });
    store.log("owner", `${b.decision === "approve" ? "Approved" : "Rejected"} the video "${v.title}"${b.reason ? `: ${b.reason}` : ""}`, { channelId: v.channelId });
    return c.json({ ok: true });
  });
  /** Stops a video that has not gone out. Platforms where it is already live are left alone. */
  app.post("/api/videos/:id/cancel", async (c) => {
    await body(c, z.object({}));
    const v = store.get("videos", { id: id(c) });
    if (!v) throw new Refused(404, "That video is gone");
    if (!["ready", "scheduled", "failed"].includes(v.status)) throw new Refused(409, "Only a finished video that is not out yet can be stopped");
    // Only posts that have not started: one that is being processed may already be out.
    const stopped = store.update("posts", { videoId: v.id, status: "pending" }, { status: "cancelled" });
    const left = store.list("posts", { videoId: v.id }).filter((p) => p.status !== "cancelled");
    if (v.status === "scheduled" && left.length && !stopped) throw new Refused(409, "Nothing left to stop: every post has already started or waits for you");
    const status = !left.length ? "rejected" : left.some((p) => p.status === "published") && !left.some((p) => p.status === "publishing") ? "published" : null;
    if (status) store.update("videos", { id: v.id, status: v.status }, { status, updatedAt: now() });
    store.log("owner", `Stopped "${v.title}" from being posted${left.length ? ` on ${stopped} of ${stopped + left.length} platforms; the rest had already started` : ""}`, { channelId: v.channelId });
    return c.json({ ok: true, left: left.length });
  });
  app.post("/api/videos/:id/retry", async (c) => {
    await body(c, z.object({}));
    const v = store.get("videos", { id: id(c) }), studio = await part("studio");
    // Studio keeps the finished script when there is one, so a retry costs less and stays the same episode.
    if (!v || !studio.retryVideo(store, v.id)) throw new Refused(409, "This video is not marked as failed any more");
    store.log("owner", `Asked to make "${v.title}" again`, { channelId: v.channelId });
    return c.json({ ok: true });
  });

  // ------------------------------------------------------------- proposals, playbook, accounts
  app.post("/api/proposals/:id/decide", async (c) => {
    const b = await body(c, z.object({ decision: z.enum(["approve", "reject"]) })), p = store.get("proposals", { id: id(c) });
    if (!p || !store.update("proposals", { id: p.id, status: "open" }, { status: b.decision === "approve" ? "approved" : "rejected", decidedAt: now() })) throw new Refused(409, "Already decided");
    const stop = b.decision === "approve" && p.kind === "close_channel" && p.channelId;
    if (stop) store.setSetting(`paused:${p.channelId}`, "1");
    store.log("owner", `${b.decision === "approve" ? "Approved" : "Rejected"} the proposal "${p.title}"${stop ? "; the channel is paused" : ""}`, { channelId: p.channelId });
    return c.json({ ok: true });
  });
  app.post("/api/channels/:id/rollback", async (c) => {
    const ch = channelOf(id(c)), b = await body(c, z.object({ version: z.number().int().min(0) }));
    const latest = store.latestPlaybook(ch.id);
    if (!store.get("playbooks", { channelId: ch.id, version: b.version })) throw new Refused(404, "No such version");
    if (latest?.version === b.version) throw new Refused(409, "That version is already in use");
    const brain = await part("brain"), p = await outside(() => brain.rollbackPlaybook(store, ch.id, b.version));
    return c.json({ version: p.version });
  });
  app.patch("/api/accounts/:id", async (c) => {
    const b = await body(c, z.object({ handle: z.string().trim().regex(/^@?[\p{L}\p{N}._-]{1,60}$/u, "A handle has only letters, numbers, dots, dashes and underscores").optional(), monetized: z.boolean().optional() }));
    const a = store.get("accounts", { id: id(c) });
    if (!a) throw new Refused(404, "That account is not set up yet");
    if (b.handle !== undefined) {
      store.update("accounts", { id: a.id }, { handle: b.handle.startsWith("@") ? b.handle : `@${b.handle}`, updatedAt: now() });
      store.update("accounts", { id: a.id, status: "not_created" }, { status: a.route === "manual" ? "connected" : "needs_connection" });
      store.log("owner", `Saved the ${NAMES[a.platform]} handle`, { channelId: a.channelId });
    }
    if (b.monetized !== undefined) {
      store.update("accounts", { id: a.id }, { monetized: b.monetized, updatedAt: now() });
      store.log("owner", `Marked ${NAMES[a.platform]} as ${b.monetized ? "earning" : "not earning"}`, { channelId: a.channelId });
    }
    return c.json({ ok: true });
  });

  auth?.routes(app);
  connectRoutes(app, { store, home: () => hosted?.origin ?? `http://127.0.0.1:${port()}`, returnTo: returnAddress(hosted, port), publish: () => part("publish"), body, outside });

  // ------------------------------------------------------------- the page
  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));
  app.get("/assets/*", (c) => {
    const path = inside(join(dist, "assets"), join(dist, c.req.path), [".js", ".css", ".svg", ".woff2"]);
    return path ? sendFile(c.req.raw, path, { "Cache-Control": "public, max-age=31536000, immutable" }) : c.notFound();
  });
  // Hosted pages are not kept, so the Back button after logging out shows nothing.
  const page = (c: Context, name: string) => existsSync(join(dist, name))
    ? sendFile(c.req.raw, join(dist, name), { "Cache-Control": hosted ? "no-store" : "no-cache" })
    : c.text("The dashboard has not been built yet. Run: npm run build -w @pan/dashboard", 503);
  if (auth) app.get(PUBLIC.login, (c) => page(c, "login.html"));
  app.get("*", (c) => page(c, "index.html"));
  return app;
}
