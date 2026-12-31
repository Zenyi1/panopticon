import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { dataDir } from "./paths.ts";
import type * as T from "./types.ts";

export const now = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${randomUUID().replaceAll("-", "").slice(0, 12)}`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ideas (id TEXT PRIMARY KEY, channelId TEXT NOT NULL, title TEXT NOT NULL, premise TEXT NOT NULL, traits TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL, decidedBy TEXT, feedback TEXT, plannedFor TEXT, createdAt TEXT NOT NULL, decidedAt TEXT);
CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, channelId TEXT NOT NULL, ideaId TEXT, status TEXT NOT NULL, title TEXT NOT NULL, script TEXT, traits TEXT NOT NULL,
  playbookVersion INTEGER NOT NULL, filePath TEXT, thumbnailPath TEXT, durationSec REAL, quality TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  scheduledFor TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, videoId TEXT NOT NULL, channelId TEXT NOT NULL, platform TEXT NOT NULL, status TEXT NOT NULL, scheduledFor TEXT NOT NULL,
  publishedAt TEXT, externalId TEXT, url TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0, UNIQUE(videoId, platform));
CREATE TABLE IF NOT EXISTS metrics (postId TEXT NOT NULL, capturedAt TEXT NOT NULL, views INTEGER NOT NULL, likes INTEGER NOT NULL, comments INTEGER NOT NULL, shares INTEGER NOT NULL,
  avgWatchSec REAL, retention REAL, followersGained INTEGER, PRIMARY KEY(postId, capturedAt));
CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, postId TEXT NOT NULL, channelId TEXT NOT NULL, platform TEXT NOT NULL, externalId TEXT NOT NULL, author TEXT NOT NULL, text TEXT NOT NULL,
  status TEXT NOT NULL, suggestedReply TEXT, reply TEXT, reason TEXT, createdAt TEXT NOT NULL, UNIQUE(platform, externalId));
CREATE TABLE IF NOT EXISTS playbooks (channelId TEXT NOT NULL, version INTEGER NOT NULL, rules TEXT NOT NULL, weights TEXT NOT NULL, changeSummary TEXT NOT NULL, evidence TEXT NOT NULL, createdAt TEXT NOT NULL, PRIMARY KEY(channelId, version));
CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, channelId TEXT NOT NULL, platform TEXT NOT NULL, handle TEXT, route TEXT NOT NULL, status TEXT NOT NULL, meta TEXT NOT NULL,
  followers INTEGER, monetized INTEGER NOT NULL DEFAULT 0, error TEXT, updatedAt TEXT NOT NULL, UNIQUE(channelId, platform));
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, channelId TEXT, actor TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL, data TEXT);
CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, channelId TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, rationale TEXT NOT NULL, status TEXT NOT NULL, createdAt TEXT NOT NULL, decidedAt TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ideas_by_channel ON ideas(channelId, status);
CREATE INDEX IF NOT EXISTS videos_by_channel ON videos(channelId, status);
CREATE INDEX IF NOT EXISTS posts_due ON posts(status, scheduledFor);
CREATE INDEX IF NOT EXISTS comments_by_status ON comments(channelId, status);
`;

const TABLES = {
  ideas: { json: ["traits"], bool: [], key: ["id"] },
  videos: { json: ["script", "traits", "quality"], bool: [], key: ["id"] },
  posts: { json: [], bool: [], key: ["id"] },
  metrics: { json: [], bool: [], key: ["postId", "capturedAt"] },
  comments: { json: [], bool: [], key: ["id"] },
  playbooks: { json: ["weights"], bool: [], key: ["channelId", "version"] },
  accounts: { json: ["meta"], bool: ["monetized"], key: ["id"] },
  events: { json: ["data"], bool: [], key: ["id"] },
  proposals: { json: [], bool: [], key: ["id"] },
} as const;
interface Rows {
  ideas: T.Idea; videos: T.Video; posts: T.Post; metrics: T.MetricSnapshot; comments: T.Comment;
  playbooks: T.Playbook; accounts: T.Account; events: T.EventRow; proposals: T.Proposal;
}
type Table = keyof Rows;
type Col = null | string | number;
type Where<R> = { [K in keyof R]?: R[K] | readonly R[K][] };

/** Tiny typed store over SQLite. Column names are checked against the row, never taken from user input. */
export class Store {
  readonly sql: DatabaseSync;
  constructor(path = join(dataDir(), "panopticon.db")) {
    this.sql = new DatabaseSync(path);
    this.sql.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
    this.sql.exec(SCHEMA);
  }
  close() { this.sql.close(); }

  private enc(t: Table, k: string, v: unknown): Col {
    if (v === undefined || v === null) return null;
    if ((TABLES[t].json as readonly string[]).includes(k)) return JSON.stringify(v);
    if (typeof v === "boolean") return v ? 1 : 0;
    return v as Col;
  }
  private dec<K extends Table>(t: K, row: Record<string, unknown>): Rows[K] {
    const out: Record<string, unknown> = { ...row };
    for (const k of TABLES[t].json) if (typeof out[k] === "string") out[k] = JSON.parse(out[k] as string);
    for (const k of TABLES[t].bool) out[k] = Boolean(out[k]);
    return out as unknown as Rows[K];
  }
  private col(k: string) { if (!/^[A-Za-z]+$/.test(k)) throw new Error(`bad column ${k}`); return `"${k}"`; }
  private where(t: Table, w: Record<string, unknown>): [string, Col[]] {
    const parts: string[] = [], vals: Col[] = [];
    for (const [k, v] of Object.entries(w)) {
      if (v === undefined) continue;
      if (Array.isArray(v)) {
        if (!v.length) { parts.push("0"); continue; }
        parts.push(`${this.col(k)} IN (${v.map(() => "?").join(",")})`); vals.push(...v.map((x) => this.enc(t, k, x)));
      } else if (v === null) parts.push(`${this.col(k)} IS NULL`);
      else { parts.push(`${this.col(k)} = ?`); vals.push(this.enc(t, k, v)); }
    }
    return [parts.length ? " WHERE " + parts.join(" AND ") : "", vals];
  }

  insert<K extends Table>(t: K, row: Rows[K]): Rows[K] {
    const ks = Object.keys(row);
    this.sql.prepare(`INSERT INTO ${t} (${ks.map((k) => this.col(k)).join(",")}) VALUES (${ks.map(() => "?").join(",")})`)
      .run(...ks.map((k) => this.enc(t, k, (row as unknown as Record<string, unknown>)[k])));
    return row;
  }
  /** Updates matching rows and returns how many changed. Put the expected status in `where` to claim work safely. */
  update<K extends Table>(t: K, where: Where<Rows[K]>, patch: Partial<Rows[K]>): number {
    const ks = Object.keys(patch); if (!ks.length) return 0;
    const [w, vals] = this.where(t, where as Record<string, unknown>);
    if (!w) throw new Error("update needs a where clause");
    const r = this.sql.prepare(`UPDATE ${t} SET ${ks.map((k) => `${this.col(k)} = ?`).join(",")}${w}`)
      .run(...ks.map((k) => this.enc(t, k, (patch as Record<string, unknown>)[k])), ...vals);
    return Number(r.changes);
  }
  list<K extends Table>(t: K, where: Where<Rows[K]> = {}, opts: { orderBy?: keyof Rows[K] & string; desc?: boolean; limit?: number } = {}): Rows[K][] {
    const [w, vals] = this.where(t, where as Record<string, unknown>);
    const order = opts.orderBy ? ` ORDER BY ${this.col(opts.orderBy)}${opts.desc ? " DESC" : ""}` : "";
    const lim = opts.limit ? ` LIMIT ${Math.floor(opts.limit)}` : "";
    return this.sql.prepare(`SELECT * FROM ${t}${w}${order}${lim}`).all(...vals).map((r) => this.dec(t, r as Record<string, unknown>));
  }
  get<K extends Table>(t: K, where: Where<Rows[K]>): Rows[K] | undefined { return this.list(t, where, { limit: 1 })[0]; }

  log(actor: string, message: string, o: { channelId?: string | null; level?: T.EventRow["level"]; data?: unknown } = {}) {
    this.sql.prepare("INSERT INTO events (at, channelId, actor, level, message, data) VALUES (?,?,?,?,?,?)")
      .run(now(), o.channelId ?? null, actor, o.level ?? "info", message, o.data === undefined ? null : JSON.stringify(o.data));
  }
  setting(key: string): string | undefined { return (this.sql.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value; }
  setSetting(key: string, value: string) { this.sql.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value); }
  latestPlaybook(channelId: string): T.Playbook | undefined { return this.list("playbooks", { channelId }, { orderBy: "version", desc: true, limit: 1 })[0]; }
  latestMetrics(postId: string): T.MetricSnapshot | undefined { return this.list("metrics", { postId }, { orderBy: "capturedAt", desc: true, limit: 1 })[0]; }
}
