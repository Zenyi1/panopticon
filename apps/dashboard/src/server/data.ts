/** Read side: one function per screen. */
import { existsSync } from "node:fs";
import { PLATFORMS, isPaused, loadChannels, type ChannelConfig, type Idea, type Platform, type Store, type Video, type VideoStatus } from "@pan/core";
import type { BrainPart, Deps } from "./deps.ts";
import { WORKING, automatic, deadline, forecast, safeUrl, type Entry } from "./forecast.ts";
import { mediaFile } from "./files.ts";
import { LINES_CHECKED, rule } from "./monetization.ts";

const DAY = 86_400_000;
const LATE_MS = 3 * 3_600_000;

export class Data {
  private cfg: { at: number; list: ChannelConfig[]; error: string | null } = { at: 0, list: [], error: null };
  private views = new Map<string, { at: number; value: Map<string, DayViews[]> }>();
  constructor(readonly store: Store, readonly deps: Deps, readonly runner: boolean, private readonly place: { hosted: boolean; /** Hosted: the address to paste into Google and Meta. */ returnTo: string | null }) {}

  /** A broken channel file must not take the dashboard down: keep the last good list and say what is wrong. */
  channels(): ChannelConfig[] {
    if (Date.now() - this.cfg.at > 2000) {
      try { this.cfg = { at: Date.now(), list: loadChannels(), error: null }; }
      catch (e) { this.cfg = { ...this.cfg, at: Date.now(), error: (e as Error).message.slice(0, 600) }; }
    }
    return this.cfg.list;
  }
  channel(id: string) { return this.channels().find((c) => c.id === id); }

  private count(sql: string, ...args: (string | number)[]) { return Number((this.store.sql.prepare(sql).get(...args) as { n: number }).n); }

  state() {
    const { store } = this, now = new Date(), channels = this.channels();
    const known = new Map(channels.map((c) => [c.id, c]));
    const paused = isPaused(store);
    const late = (at: string) => now.getTime() - Date.parse(at) > LATE_MS;
    // What pressing Resume sets off straight away.
    const overdueIdeas = store.list("ideas", { status: "proposed" }).filter((i) => {
      const c = known.get(i.channelId); return c?.active && store.setting(`paused:${c.id}`) !== "1" && deadline(c, i) <= now.toISOString();
    }).length;
    const duePosts = (store.sql.prepare("SELECT videoId, channelId, scheduledFor FROM posts WHERE status = 'pending' AND scheduledFor <= ?").all(now.toISOString()) as { videoId: string; channelId: string; scheduledFor: string }[])
      .filter((p) => store.setting(`paused:${p.channelId}`) !== "1");
    const due = [...groupBy(duePosts, (p) => p.videoId)];
    // The runner only moves a late video when none of its posts has been tried yet; anything else goes out.
    const moves = (videoId: string, at: string) => late(at) && store.list("posts", { videoId }).every((p) => p.status === "pending" && p.attempts === 0);
    const moved = due.filter(([id, ps]) => moves(id, ps[0]!.scheduledFor)).length;
    return {
      now: now.toISOString(), runner: this.runner, hosted: this.place.hosted, paused, configError: this.cfg.error,
      neverStarted: store.setting("started") !== "1" && this.count("SELECT count(*) n FROM posts") === 0 && this.count("SELECT count(*) n FROM videos") === 0,
      onResume: { ideas: overdueIdeas, posts: due.length - moved, moved },
      channels: channels.map((c) => ({
        id: c.id, name: c.name, active: c.active, paused: store.setting(`paused:${c.id}`) === "1", formats: c.formats, timezone: c.schedule.timezone,
      })),
      counts: {
        ideas: this.count("SELECT count(*) n FROM ideas WHERE status = 'proposed'"),
        yours: this.count("SELECT (SELECT count(*) FROM comments WHERE status='queued') + (SELECT count(*) FROM proposals WHERE status='open') + (SELECT count(*) FROM posts WHERE status='failed') + (SELECT count(DISTINCT videoId) FROM posts WHERE status='manual_needed') + (SELECT count(*) FROM videos WHERE status IN ('review','failed')) n"),
      },
    };
  }

  ideaView(channelById: Map<string, ChannelConfig>, i: Idea, slot: string | null) {
    const c = channelById.get(i.channelId);
    return { ...i, channelName: c?.name ?? i.channelId, deadline: c && i.status === "proposed" ? deadline(c, i) : null, slot, held: !c || !c.active || isPaused(this.store, i.channelId) };
  }

  async today() {
    const publish = await this.deps.get("publish");
    /** An upload that broke off half-way may still have reached the platform. */
    const mayBeLive = (id: string) => { try { return publish?.mayBeLive(id) ?? true; } catch { return true; } };
    const { store } = this, now = new Date(), channels = this.channels(), byId = new Map(channels.map((c) => [c.id, c]));
    const proposed = store.list("ideas", { status: "proposed" });
    const busy = new Set(proposed.map((i) => i.channelId));
    const week = new Date(now.getTime() + 7 * DAY), next24 = new Date(now.getTime() + DAY).toISOString();
    const slotOf = new Map<string, string>(), upcoming: (Entry & { channelName: string; held: boolean })[] = [];
    for (const c of channels) {
      const entries = forecast(store, c, now, now, busy.has(c.id) ? week : new Date(now.getTime() + DAY));
      for (const e of entries) {
        if (e.ideaId) slotOf.set(e.ideaId, e.at);
        if (e.at < next24 && e.kind !== "open") upcoming.push({ ...e, channelName: c.name, held: isPaused(store, c.id) || !c.active });
      }
    }
    const ideas = proposed.map((i) => this.ideaView(byId, i, slotOf.get(i.id) ?? null)).sort((a, b) => (a.deadline ?? "9").localeCompare(b.deadline ?? "9"));
    const name = (id: string) => byId.get(id)?.name ?? id;
    const postInfo = (id: string) => {
      const p = store.get("posts", { id }), v = p && store.get("videos", { id: p.videoId });
      return { videoId: p?.videoId ?? null, videoTitle: v?.title ?? null, postUrl: safeUrl(p?.url) };
    };
    return {
      now: now.toISOString(), ideas,
      upcoming: upcoming.sort((a, b) => a.at.localeCompare(b.at)),
      comments: store.list("comments", { status: "queued" }, { orderBy: "createdAt" }).map((m) => ({ ...m, channelName: name(m.channelId), ...postInfo(m.postId) })),
      handoffs: store.list("posts", { status: "manual_needed" }, { orderBy: "scheduledFor" }).map((p) => {
        const v = store.get("videos", { id: p.videoId });
        return { ...p, url: null, mayBeLive: mayBeLive(p.id), canRetry: automatic(store.get("accounts", { channelId: p.channelId, platform: p.platform })), channelName: name(p.channelId), title: v?.title ?? "Untitled", hasFile: Boolean(mediaFile(v?.filePath)), handle: store.get("accounts", { channelId: p.channelId, platform: p.platform })?.handle ?? null };
      }),
      reviews: store.list("videos", { status: "review" }, { orderBy: "createdAt" }).map((v) => this.videoRow(v)),
      proposals: store.list("proposals", { status: "open" }, { orderBy: "createdAt" }).map((p) => ({ ...p, channelName: p.channelId ? name(p.channelId) : null })),
      failures: {
        videos: store.list("videos", { status: "failed" }, { orderBy: "updatedAt", desc: true }).map((v) => this.videoRow(v)),
        posts: store.list("posts", { status: "failed" }, { orderBy: "scheduledFor", desc: true }).map((p) => ({ ...p, url: safeUrl(p.url), mayBeLive: mayBeLive(p.id), channelName: name(p.channelId), title: store.get("videos", { id: p.videoId })?.title ?? "Untitled" })),
        accounts: store.list("accounts", { status: "error" }).filter((a) => byId.get(a.channelId)?.platforms.includes(a.platform)).map(({ meta: _, ...a }) => ({ ...a, channelName: name(a.channelId) })),
      },
    };
  }

  schedule(from: Date, to: Date) {
    const now = new Date(), channels = this.channels();
    const loose = this.store.list("ideas", { status: ["proposed", "approved"] }).filter((i) => !i.plannedFor || Date.parse(i.plannedFor) <= now.getTime());
    const byId = new Map(channels.map((c) => [c.id, c]));
    return {
      now: now.toISOString(), from: from.toISOString(), to: to.toISOString(),
      rows: channels.map((c) => ({
        id: c.id, name: c.name, active: c.active, paused: isPaused(this.store, c.id), review: c.autonomy.reviewFinishedVideo,
        entries: forecast(this.store, c, now, from, to),
      })),
      loose: loose.map((i) => this.ideaView(byId, i, null)),
    };
  }

  videoRow(v: Video) {
    const posts = this.store.list("posts", { videoId: v.id });
    const views = posts.map((p) => this.store.latestMetrics(p.id)?.views).filter((x): x is number => x !== undefined);
    const { script: _s, filePath, thumbnailPath, quality, ...rest } = v;
    return {
      ...rest, channelName: this.channel(v.channelId)?.name ?? v.channelId, hasFile: Boolean(filePath && existsSync(filePath)), hasThumb: Boolean(thumbnailPath && existsSync(thumbnailPath)),
      /** 0..1 while the studio is drawing it */
      progress: v.status === "rendering" ? Number(this.store.setting(`studio:progress:${v.id}`) ?? 0) : null,
      failedChecks: quality?.checks.filter((c) => !c.passed).map((c) => c.name) ?? [],
      posts: posts.map((p) => ({ platform: p.platform, status: p.status, url: safeUrl(p.url) })),
      views: views.length ? views.reduce((a, b) => a + b, 0) : null,
    };
  }

  videos(q: { status?: VideoStatus[]; channelId?: string; search?: string; limit: number }) {
    const where: string[] = [], args: string[] = [];
    if (q.channelId) { where.push("channelId = ?"); args.push(q.channelId); }
    if (q.search) { where.push("title LIKE ? ESCAPE '\\'"); args.push(`%${q.search.replace(/[\\%_]/g, "\\$&")}%`); }
    const sql = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const counts = Object.fromEntries((this.store.sql.prepare(`SELECT status, count(*) n FROM videos${sql} GROUP BY status`).all(...args) as { status: VideoStatus; n: number }[]).map((r) => [r.status, r.n])) as Partial<Record<VideoStatus, number>>;
    if (q.status?.length) { where.push(`status IN (${q.status.map(() => "?").join(",")})`); args.push(...q.status); }
    const ids = this.store.sql.prepare(`SELECT id FROM videos${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY coalesce(scheduledFor, updatedAt) DESC LIMIT ?`).all(...args, q.limit + 1).map((r) => r.id as string);
    const rows = this.store.list("videos", { id: ids.slice(0, q.limit) }), order = new Map(ids.map((id, i) => [id, i]));
    return { counts, more: ids.length > q.limit, videos: rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!).map((v) => this.videoRow(v)) };
  }

  video(id: string) {
    const v = this.store.get("videos", { id });
    if (!v) return null;
    const idea = v.ideaId ? this.store.get("ideas", { id: v.ideaId }) : undefined;
    return {
      ...this.videoRow(v), script: v.script, quality: v.quality,
      idea: idea ? { id: idea.id, premise: idea.premise, source: idea.source, decidedBy: idea.decidedBy, feedback: idea.feedback } : null,
      postDetails: this.store.list("posts", { videoId: id }).map((p) => ({ ...p, url: safeUrl(p.url), metrics: this.store.latestMetrics(p.id) ?? null })),
      comments: this.store.list("comments", { postId: this.store.list("posts", { videoId: id }).map((p) => p.id) }, { orderBy: "createdAt", desc: true, limit: 50 }),
    };
  }

  /** Views gained per day, by channel. Gains land on the day they were measured. Kept for a minute because it reads many rows. */
  private daily(channelId: string | null, days: number): Map<string, DayViews[]> {
    const key = `${channelId}|${days}`, hit = this.views.get(key);
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const start = new Date(midnight); start.setDate(start.getDate() - days + 1);
    const names = Array.from({ length: days }, (_, k) => { const d = new Date(start); d.setDate(d.getDate() + k); return localDay(d); });
    const index = new Map(names.map((d, k) => [d, k]));
    const ch = channelId ? "AND p.channelId = ?" : "", args = channelId ? [channelId] : [];
    const last = new Map((this.store.sql.prepare(`SELECT m.postId, max(m.views) v FROM metrics m JOIN posts p ON p.id = m.postId WHERE m.capturedAt < ? ${ch} GROUP BY m.postId`)
      .all(start.toISOString(), ...args) as { postId: string; v: number }[]).map((r) => [r.postId, r.v]));
    const out = new Map<string, DayViews[]>();
    for (const r of this.store.sql.prepare(`SELECT m.postId, p.channelId, p.platform, date(m.capturedAt, 'localtime') d, max(m.views) v FROM metrics m JOIN posts p ON p.id = m.postId
      WHERE m.capturedAt >= ? ${ch} GROUP BY m.postId, d ORDER BY m.postId, d`).all(start.toISOString(), ...args) as { postId: string; channelId: string; platform: Platform; d: string; v: number }[]) {
      let rows = out.get(r.channelId);
      if (!rows) out.set(r.channelId, rows = names.map((day) => ({ day, youtube: 0, tiktok: 0, instagram: 0 })));
      const gain = Math.max(0, r.v - (last.get(r.postId) ?? 0)); last.set(r.postId, Math.max(r.v, last.get(r.postId) ?? 0));
      const row = rows[index.get(r.d) ?? -1]; if (row) row[r.platform] += gain;
    }
    this.views.set(key, { at: Date.now(), value: out });
    return out;
  }

  channelList() {
    const now = new Date(), views = this.daily(null, 28);
    const group = (sql: string) => new Map((this.store.sql.prepare(sql).all() as { channelId: string; n: number }[]).map((r) => [r.channelId, r.n]));
    const waiting = group("SELECT channelId, count(*) n FROM ideas WHERE status='proposed' GROUP BY channelId");
    const posted = group("SELECT channelId, count(*) n FROM videos WHERE status='published' GROUP BY channelId");
    const failed = group("SELECT channelId, count(*) n FROM videos WHERE status='failed' GROUP BY channelId");
    const accounts = groupBy(this.store.list("accounts"), (a) => a.channelId);
    return {
      now: now.toISOString(),
      channels: this.channels().map((c) => {
        const daily = views.get(c.id)?.map((d) => d.youtube + d.tiktok + d.instagram) ?? null, acc = accounts.get(c.id) ?? [];
        const followers = acc.map((a) => a.followers).filter((x): x is number => x !== null);
        return {
          id: c.id, name: c.name, niche: c.niche, active: c.active, paused: this.store.setting(`paused:${c.id}`) === "1",
          daily, views7: daily ? sum(daily.slice(-7)) : null, viewsPrev7: daily ? sum(daily.slice(-14, -7)) : null, views28: daily ? sum(daily) : null,
          followers: followers.length ? sum(followers) : null, ideas: waiting.get(c.id) ?? 0, posted: posted.get(c.id) ?? 0, failed: failed.get(c.id) ?? 0,
          next: forecast(this.store, c, now, now, new Date(now.getTime() + 2 * DAY)).find((e) => e.kind !== "open" && e.kind !== "posted")?.at ?? null,
          accounts: c.platforms.map((platform) => { const a = acc.find((x) => x.platform === platform); return { platform, status: a?.status ?? "not_created" as const, route: a?.route ?? null, monetized: a?.monetized ?? false }; }),
        };
      }),
    };
  }

  /** The runner makes account rows, but not while paused, and accounts are set up before the first Resume. */
  private async ensureAccounts(channels: ChannelConfig[]) {
    const have = new Set(this.store.list("accounts").map((a) => `${a.channelId}/${a.platform}`));
    const missing = channels.filter((c) => c.platforms.some((p) => !have.has(`${c.id}/${p}`)));
    const publish = missing.length ? await this.deps.get("publish") : undefined;
    for (const c of missing) try { publish?.ensureAccounts(this.store, c); } catch (e) { console.warn("dashboard: ensureAccounts failed:", (e as Error).message); }
  }

  private async accountsFor(c: ChannelConfig, many = false) {
    const publish = await this.deps.get("publish");
    const acc = this.store.list("accounts", { channelId: c.id }), status = publish?.connectionStatus(this.store, c.id) ?? [];
    return c.platforms.map((platform) => {
      const a = acc.find((x) => x.platform === platform), r = rule(platform), s = status.find((x) => x.platform === platform);
      const views = r.now ? this.daily(many ? null : c.id, r.now.days).get(c.id)?.reduce((n, d) => n + d[platform], 0) ?? null : null;
      return {
        id: a?.id ?? null, channelId: c.id, platform, handle: a?.handle ?? null, route: a?.route ?? null, status: a?.status ?? "not_created" as const, followers: a?.followers ?? null,
        monetized: a?.monetized ?? false, error: a?.error ?? null, rule: r, views, routes: publish?.routesFor(platform) ?? [], endsAt: s?.endsAt ?? null,
      };
    });
  }
  /** Which shared app details are saved: yes or no, never the details. */
  private async apps() { const p = await this.deps.get("publish"); return p ? { ...p.savedApps(), bufferLeft: p.bufferSlotsLeft(this.store), returnTo: this.place.returnTo } : null; }
  async accounts() {
    const channels = this.channels();
    await this.ensureAccounts(channels);
    return { checked: LINES_CHECKED, apps: await this.apps(), channels: await Promise.all(channels.map(async (c) => ({ id: c.id, name: c.name, active: c.active, accounts: await this.accountsFor(c, true) }))) };
  }

  async channelPage(id: string) {
    const c = this.channel(id);
    if (!c) return null;
    await this.ensureAccounts([c]);
    const { store } = this, now = new Date();
    const daily = this.daily(id, 56).get(id) ?? null;
    const styles = await this.deps.get("animation").then((a) => a?.listStyles()).catch(() => undefined);
    const posts = store.list("posts", { channelId: id, status: "published" });
    const latest = posts.map((p) => ({ p, m: store.latestMetrics(p.id) })).filter((x) => x.m);
    let scored: Awaited<ReturnType<BrainPart["scoreVideos"]>> = [];
    try { scored = (await this.deps.get("brain"))?.scoreVideos(store, id) ?? []; } catch (e) { console.warn("dashboard: scoreVideos failed:", (e as Error).message); }
    const score = new Map(scored.filter((s) => s.score !== null).map((s) => [s.videoId, s.score!]));
    // Some platforms give a fraction, others a percentage.
    const watched = latest.map((x) => x.m!.retention).filter((x): x is number => x !== null).map((x) => (x > 2 ? x / 100 : x));
    const playbooks = store.list("playbooks", { channelId: id }, { orderBy: "version", desc: true });
    // Only videos with a few days behind them, so new ones do not look like failures.
    const cutoff = now.getTime() - 3 * DAY, byVideo = new Map<string, number>();
    for (const { p, m } of latest) if (p.publishedAt && Date.parse(p.publishedAt) <= cutoff) byVideo.set(p.videoId, (byVideo.get(p.videoId) ?? 0) + m!.views);
    const old = store.list("videos", { id: [...byVideo.keys()] });
    const names = Object.fromEntries(c.formats.map((f) => [f.id, f.description]));
    const traits = (["format", "hookType", "topicCluster", "pacing", "endingType", "slot"] as const).map((trait) => {
      const groups = groupBy(old.filter((v) => v.traits[trait]), (v) => v.traits[trait]!), weights = playbooks[0]?.weights[trait] ?? {};
      const total = sum(Object.values(weights));
      return {
        trait, rows: [...new Set([...groups.keys(), ...Object.keys(weights)])].map((value) => {
          const vs = groups.get(value) ?? [], scores = vs.map((v) => score.get(v.id)).filter((x): x is number => x !== undefined);
          return { value, score: scores.length ? sum(scores) / scores.length : null, scored: scores.length, note: trait === "format" ? names[value] ?? null : null, videos: vs.length, median: vs.length ? median(vs.map((v) => byVideo.get(v.id)!)) : null, share: total && weights[value] !== undefined ? weights[value]! / total : null };
        }).sort((a, b) => (b.score ?? -9) - (a.score ?? -9) || (b.median ?? -1) - (a.median ?? -1)),
      };
    }).filter((t) => t.rows.length);
    const upcoming = forecast(store, c, now, now, new Date(now.getTime() + 7 * DAY)).filter((e) => e.kind !== "open").slice(0, 6);
    return {
      now: now.toISOString(), config: c, file: `channels/${c.id}.yaml`, style: styles?.find((s) => s.id === c.style) ?? null,
      paused: store.setting(`paused:${id}`) === "1", daily,
      stats: {
        views28: daily ? sum(daily.slice(-28).map(total)) : null, viewsPrev28: daily ? sum(daily.slice(0, 28).map(total)) : null,
        median: byVideo.size ? median([...byVideo.values()]) : null, medianOf: byVideo.size,
        retention: watched.length ? sum(watched) / watched.length : null, retentionOf: watched.length,
      },
      traits, playbooks, accounts: await this.accountsFor(c), apps: await this.apps(), upcoming, videos: this.videos({ channelId: id, limit: 8 }).videos,
      ideas: store.list("ideas", { channelId: id, status: "proposed" }).length,
      making: this.count(`SELECT count(*) n FROM videos WHERE channelId = ? AND status IN (${WORKING.map((s) => `'${s}'`).join(",")})`, id),
    };
  }

  events(q: { before?: number; channelId?: string; level?: string; limit: number }) {
    const where = ["1=1"], args: (string | number)[] = [];
    if (q.before) { where.push("id < ?"); args.push(q.before); }
    if (q.channelId) { where.push("channelId = ?"); args.push(q.channelId); }
    if (q.level === "problems") where.push("level IN ('warn','error')");
    const rows = this.store.sql.prepare(`SELECT id, at, channelId, actor, level, message FROM events WHERE ${where.join(" AND ")} ORDER BY id DESC LIMIT ?`).all(...args, q.limit + 1) as
      { id: number; at: string; channelId: string | null; actor: string; level: "info" | "warn" | "error"; message: string }[];
    return { events: rows.slice(0, q.limit).map((e) => ({ ...e, channelName: e.channelId ? this.channel(e.channelId)?.name ?? e.channelId : null })), more: rows.length > q.limit };
  }
}

export type DayViews = { day: string } & Record<Platform, number>;
const total = (d: DayViews) => PLATFORMS.reduce((s, p) => s + d[p], 0);
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const median = (a: number[]) => { const s = a.toSorted((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export type State = ReturnType<Data["state"]>;
export type Today = Awaited<ReturnType<Data["today"]>>;
export type Schedule = ReturnType<Data["schedule"]>;
export type VideoList = ReturnType<Data["videos"]>;
export type VideoDetail = NonNullable<ReturnType<Data["video"]>>;
export type ChannelList = ReturnType<Data["channelList"]>;
export type ChannelPage = NonNullable<Awaited<ReturnType<Data["channelPage"]>>>;
export type Accounts = Awaited<ReturnType<Data["accounts"]>>;
export type Events = ReturnType<Data["events"]>;
export type { Entry } from "./forecast.ts";
function groupBy<T>(rows: T[], key: (r: T) => string) { const m = new Map<string, T[]>(); for (const r of rows) { const k = key(r); m.get(k)?.push(r) ?? m.set(k, [r]); } return m; }
