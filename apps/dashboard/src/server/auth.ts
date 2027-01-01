/**
 * The owner's login on a hosted copy. One person, one password, no sign-up.
 * data/login.json (0600) holds the scrypt hash of the password and the hashes of the session tokens, never the tokens.
 * The command line and the server both write it, so every change reads, changes and replaces the file under a lock.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { chmodSync, chownSync, closeSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { dataDir, type Store } from "@pan/core";

export const COOKIE = "__Host-pan", SESSION_DAYS = 30, MIN_LENGTH = 12, MAX_LENGTH = 1024;
const MAX_SESSIONS = 50, MIN = 60_000;
const scrypt = promisify(scryptCb) as (p: string, salt: Buffer, len: number, o: object) => Promise<Buffer>;
/** 64 MB and roughly a quarter of a second for each guess. */
const COST = { N: 2 ** 16, r: 8, p: 2 };

const LoginFile = z.object({
  password: z.object({ salt: z.string().min(20), hash: z.string().min(40), N: z.number().int().min(2).max(2 ** 20), r: z.number().int().min(1).max(32), p: z.number().int().min(1).max(16) }),
  sessions: z.array(z.object({ hash: z.string(), expiresAt: z.string() })),
});
type LoginFile = z.infer<typeof LoginFile>;
type Password = LoginFile["password"];
const file = () => join(dataDir(), "login.json");
const sha = (s: string) => createHash("sha256").update(s).digest("base64url");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

/** Null when there is no usable login. Everything then stays closed. */
export function readLogin(): LoginFile | null {
  try { return LoginFile.parse(JSON.parse(readFileSync(file(), "utf8"))); } catch { return null; }
}

const wait = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function change(f: (now: LoginFile | null) => LoginFile | null): void {
  const path = file(), lock = `${path}.lock`, tmp = `${path}.${process.pid}.tmp`;
  let fd: number | undefined;
  for (let i = 0; fd === undefined; i++) {
    try { fd = openSync(lock, "wx", 0o600); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) { rmSync(lock, { force: true }); continue; } } catch { continue; }
      if (i > 200) throw new Error("data/login.json is locked by another process");
      wait(10);
    }
  }
  try {
    const next = f(readLogin());
    if (!next) return;
    const out = openSync(tmp, "w", 0o600);
    try { writeSync(out, JSON.stringify(next)); fsyncSync(out); } finally { closeSync(out); }
    chmodSync(tmp, 0o600);
    // Run as root inside a container, the file must still belong to the user the server runs as.
    if (process.getuid?.() === 0) { const s = statSync(dataDir()); chownSync(tmp, s.uid, s.gid); }
    renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); closeSync(fd); rmSync(lock, { force: true }); }
}

/** Keyboards write the same accented letter in different ways. */
const normal = (s: string) => s.normalize("NFKC");
const derive = async (text: string, p: Password) => (await scrypt(normal(text), Buffer.from(p.salt, "base64url"), 32, { N: p.N, r: p.r, p: p.p, maxmem: 256 * p.N * p.r })).toString("base64url");

/** Saving a password ends every session, because the file is written anew. */
export async function setPassword(text: string): Promise<void> {
  const n = [...normal(text)].length;
  if (n < MIN_LENGTH) throw new Error(`Use at least ${MIN_LENGTH} characters.`);
  if (n > MAX_LENGTH) throw new Error(`Use at most ${MAX_LENGTH} characters.`);
  const p: Password = { ...COST, salt: randomBytes(16).toString("base64url"), hash: "" };
  p.hash = await derive(text, p);
  change(() => ({ password: p, sessions: [] }));
}

// ------------------------------------------------------------- slowing down guesses
/** One /64 is what a home or a server usually gets, so IPv6 neighbours count as one. */
export function addressKey(ip: string): string {
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1]!;
  if (isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("%")[0]!.toLowerCase().split("::"), a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const all = tail === undefined ? a : [...a, ...Array<string>(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return `${all.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
export class Throttle {
  private per = new Map<string, { n: number; until: number; at: number }>();
  private recent: number[] = [];
  private nextAny = 0;
  /** Addresses that have held a session: a crowd of strangers must not slow these down. */
  private known = new Set<string>();
  trust(key: string) { if (!this.known.has(key)) { if (this.known.size >= 200) this.known.delete(this.known.values().next().value!); this.known.add(key); } }
  /** Milliseconds to wait, or 0 to go ahead. Every attempt counts as a failure until `succeeded`, so attempts side by side count too. */
  attempt(key: string, now = Date.now()): number {
    let e = this.per.get(key);
    if (e && now - e.at > 24 * 60 * MIN) e = undefined;
    if (e && e.until > now) return e.until - now;
    this.recent = this.recent.filter((t) => now - t < 15 * MIN);
    const crowded = this.recent.length >= 30;
    if (crowded && !this.known.has(key)) { if (this.nextAny > now) return this.nextAny - now; this.nextAny = now + 10_000; }
    const n = (e?.n ?? 0) + 1;
    this.per.delete(key); this.per.set(key, { n, at: now, until: n < 5 ? 0 : now + Math.min(15 * MIN, 2 ** (n - 5) * 1000) });
    if (this.per.size > 5000) this.per.delete(this.per.keys().next().value!);
    this.recent.push(now); if (this.recent.length > 1000) this.recent.shift();
    return 0;
  }
  succeeded(key: string) { this.per.delete(key); this.recent.pop(); this.trust(key); }
}

// ------------------------------------------------------------- the server's side
export const PUBLIC = { login: "/login", send: "/api/login" };
export class Auth {
  private seen = { stamp: "", login: null as LoginFile | null };
  private working = false;
  private queue: (() => void)[] = [];
  private failed = { n: 0, last: "", timer: undefined as NodeJS.Timeout | undefined };
  constructor(private store: Store, readonly throttle = new Throttle()) {
    if (!readLogin()) throw new Error("This copy is on the internet (PAN_PUBLIC_URL is set) but has no password yet. Set one with: npm run password");
    chmodSync(file(), 0o600);
  }
  /** Reads again only when the file changed, for example after a new password from the command line. */
  private login(): LoginFile | null {
    try {
      const s = statSync(file(), { bigint: true }), stamp = `${s.ino}:${s.mtimeNs}:${s.size}`;
      if (stamp !== this.seen.stamp) this.seen = { stamp, login: readLogin() };
    } catch { this.seen = { stamp: "", login: null }; }
    return this.seen.login;
  }
  private session(c: Context): string | null {
    const token = getCookie(c, COOKIE);
    if (!token || !/^[\w-]{43}$/.test(token)) return null;
    const hash = sha(token), now = new Date().toISOString();
    return this.login()?.sessions.some((s) => same(s.hash, hash) && s.expiresAt > now) ? hash : null;
  }
  /** The proxy writes the last entry itself; whatever stands before it came from the visitor. */
  private address(c: Context): string {
    const said = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "";
    const socket = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
    return addressKey(isIP(said) ? said : socket ?? "unknown");
  }
  private noteFailure(from: string) {
    const f = this.failed;
    if (f.timer) { f.n++; f.last = from; return; }
    this.store.log("dashboard", `Failed login from ${from}`, { level: "warn" });
    f.timer = setTimeout(() => {
      f.timer = undefined;
      if (f.n) this.store.log("dashboard", `${f.n} more failed login${f.n === 1 ? "" : "s"} in 10 minutes, the last from ${f.last}`, { level: "warn" });
      f.n = 0;
    }, 10 * MIN);
    f.timer.unref();
  }
  close() { clearTimeout(this.failed.timer); }

  /** One guess at a time and a short line: the work is made to be heavy. False when the line is full. */
  private async turn(): Promise<boolean> {
    if (!this.working) { this.working = true; return true; }
    if (this.queue.length >= 5) return false;
    await new Promise<void>((go) => this.queue.push(go));
    return true;
  }
  private done() { const next = this.queue.shift(); if (next) next(); else this.working = false; }

  /** Closed unless listed: a route added later needs the login without anyone having to remember. */
  guard(loginAssets: () => Set<string>): MiddlewareHandler {
    return async (c, next) => {
      const read = c.req.method === "GET" || c.req.method === "HEAD", path = c.req.path;
      const on = this.session(c);
      if (on) { this.throttle.trust(this.address(c)); return read && path === PUBLIC.login ? c.redirect("/", 303) : next(); }
      if ((read && (path === PUBLIC.login || loginAssets().has(path))) || (c.req.method === "POST" && path === PUBLIC.send)) return next();
      if (!read || path.startsWith("/api/") || path.startsWith("/assets/")) { c.header("Cache-Control", "no-store"); return c.json({ error: "Log in first" }, 401); }
      // The place inside the app is behind the #, which the browser carries over by itself. Only a sign-in coming back has more to keep.
      c.header("Cache-Control", "no-store");
      return c.redirect(path === "/connect/return" ? `${PUBLIC.login}?next=${encodeURIComponent(path + new URL(c.req.url).search)}` : PUBLIC.login, 303);
    };
  }

  routes(app: Hono) {
    app.post(PUBLIC.send, async (c) => {
      const b = z.object({ password: z.string() }).safeParse(await c.req.json().catch(() => null));
      if (!b.success) return c.json({ error: "Enter the password" }, 400);
      const from = this.address(c), no = () => { this.noteFailure(from); return c.json({ error: "That password is not right" }, 401); };
      const slow = (ms: number) => { c.header("Retry-After", String(Math.ceil(ms / 1000))); return c.json({ error: `Too many tries. Wait ${ms < 90_000 ? `${Math.ceil(ms / 1000)} seconds` : `${Math.ceil(ms / MIN)} minutes`} and try again` }, 429); };
      const hold = this.throttle.attempt(from);
      if (hold) return slow(hold);
      if (!(await this.turn())) return slow(5000);
      let right = false, checked: Password | undefined;
      try {
        checked = this.login()?.password;
        // Without a usable file the same work is done, and the answer is the same no.
        const p = checked ?? { ...COST, salt: "A".repeat(22), hash: "A".repeat(43) };
        right = same(await derive(b.data.password.slice(0, MAX_LENGTH * 2), p), p.hash) && Boolean(checked);
      } finally { this.done(); }
      if (!right) return no();
      const token = randomBytes(32).toString("base64url"), now = Date.now();
      let saved = false;
      change((l) => {
        // The password may have changed while this one was being checked.
        if (!l || l.password.hash !== checked!.hash) return null;
        saved = true;
        const alive = l.sessions.filter((s) => s.expiresAt > new Date(now).toISOString()).slice(-(MAX_SESSIONS - 1));
        return { ...l, sessions: [...alive, { hash: sha(token), expiresAt: new Date(now + SESSION_DAYS * 24 * 60 * MIN).toISOString() }] };
      });
      if (!saved) return no();
      this.throttle.succeeded(from);
      this.store.log("owner", `Logged in from ${from}`);
      setCookie(c, COOKIE, token, { path: "/", secure: true, httpOnly: true, sameSite: "Lax", maxAge: SESSION_DAYS * 24 * 3600 });
      return c.json({ ok: true });
    });
    app.post("/api/logout", async (c) => {
      const b = z.object({ everywhere: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null)), hash = this.session(c);
      if (!b.success) return c.json({ error: "That was not valid JSON" }, 400);
      change((l) => l && { ...l, sessions: b.data.everywhere ? [] : l.sessions.filter((s) => s.hash !== hash) });
      this.store.log("owner", b.data.everywhere ? "Logged out everywhere" : "Logged out");
      deleteCookie(c, COOKIE, { path: "/", secure: true });
      return c.json({ ok: true });
    });
  }
}
