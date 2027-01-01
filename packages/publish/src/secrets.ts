/**
 * data/secrets.json (mode 0600): app credentials, tokens, unfinished sign-ins and posting journals.
 * Nothing in here may reach the database, logs or API responses; `redact` is the last line of defence for error text.
 */
import { chmodSync, chownSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { dataDir, type Platform } from "@pan/core";

export interface Token { access: string; refresh?: string; /** ISO; missing = does not expire */ expiresAt?: string }
export interface PendingConnection { accountId: string; channelId: string; platform: Platform; redirectUri: string; verifier?: string; handle?: string; expiresAt: string }
/**
 * Journal for one post. Written before each outside step, so a restart knows exactly how far we got.
 * `committedAt` is set just before the request that can make the video public. From then on we never start over blindly.
 */
export interface Job {
  startedAt: string; committedAt?: string; failures: number; notBefore?: string; polls?: number;
  /** YouTube: anyone holding the session address can write to the upload, so it counts as a secret. */
  sessionUri?: string; size?: number; sent?: boolean; videoId?: string;
  containerId?: string; uploaded?: boolean; mediaId?: string;
  assetId?: string; bufferPostId?: string; misses?: number;
  /** We could not find out whether the post is live. */
  uncertain?: boolean;
}
export interface Secrets {
  apps: {
    google?: { clientId: string; clientSecret: string };
    meta?: { appId: string; appSecret: string; configId?: string };
    buffer?: { apiKey: string; organizationId: string };
  };
  tokens: Record<string, Token>; pending: Record<string, PendingConnection>; jobs: Record<string, Job>;
}
const file = () => join(dataDir(), "secrets.json");

export function readSecrets(): Secrets {
  const empty: Secrets = { apps: {}, tokens: {}, pending: {}, jobs: {} };
  if (!existsSync(file())) return empty;
  if (process.platform !== "win32" && statSync(file()).mode & 0o077) chmodSync(file(), 0o600);
  let raw: Partial<Secrets>;
  // The parser's own message can quote the file, so it is not passed on.
  try { raw = JSON.parse(readFileSync(file(), "utf8")) as Partial<Secrets>; }
  catch { throw new Error("data/secrets.json is damaged. Fix it or remove it, then connect the accounts again."); }
  return { ...empty, ...raw };
}

const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** Read, change and replace the file as one step, so the runner and the command line cannot undo each other's changes. */
export function updateSecrets<R>(change: (s: Secrets) => R): R {
  const lock = `${file()}.lock`;
  let fd: number | undefined;
  for (let i = 0; fd === undefined; i++) {
    try { fd = openSync(lock, "wx", 0o600); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) { rmSync(lock, { force: true }); continue; } } catch { continue; }
      if (i > 500) throw new Error("data/secrets.json is locked by another process");
      pause(10);
    }
  }
  try {
    const s = readSecrets(), result = change(s), tmp = `${file()}.${process.pid}.tmp`;
    const out = openSync(tmp, "w", 0o600);
    try { writeSync(out, JSON.stringify(s, null, 1)); fsyncSync(out); } finally { closeSync(out); }
    chmodSync(tmp, 0o600);
    // `docker exec` runs as root by default. Keep the folder owner's ownership, or the service could no longer read its own file.
    if (process.getuid?.() === 0) { const d = statSync(dataDir()); if (d.uid !== 0) chownSync(tmp, d.uid, d.gid); }
    renameSync(tmp, file());
    return result;
  } finally { closeSync(fd); rmSync(lock, { force: true }); }
}

/** Removes every stored secret, and anything shaped like a token, from text that will be shown or saved. */
export function redact(text: string): string {
  let out = text;
  try {
    const s = readSecrets();
    const known = [s.apps.google?.clientSecret, s.apps.meta?.appSecret, s.apps.buffer?.apiKey,
      ...Object.values(s.tokens).flatMap((t) => [t.access, t.refresh]), ...Object.values(s.jobs).map((j) => j.sessionUri),
      ...Object.values(s.pending).map((p) => p.verifier), ...Object.keys(s.pending)];
    for (const k of known) if (k && k.length >= 6) out = out.replaceAll(k, "[hidden]").replaceAll(encodeURIComponent(k), "[hidden]");
  } catch { /* an unreadable file still leaves the patterns below */ }
  return out
    .replace(/\b(Bearer|OAuth)\s+[\w.~+/=|-]{8,}/gi, "$1 [hidden]")
    .replace(/((?:access_token|refresh_token|client_secret|fb_exchange_token|input_token|code_verifier|code|api_?key|upload_id)["']?\s*[=:]\s*["']?)[^\s"'&,}]{6,}/gi, "$1[hidden]")
    .replace(/\b(ya29\.|1\/\/|GOCSPX-|EAA)[\w-]{8,}/g, "[hidden]");
}
/** Error text for people: redacted, on one line, short. Platform messages are data and only ever displayed. */
export const say = (e: unknown, max = 400) => redact(e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").slice(0, max);
