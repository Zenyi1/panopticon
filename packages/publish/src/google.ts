/** Google sign-in and authorised requests, shared by the YouTube adapter and the connection flow. */
import { PanError } from "./errors.ts";
import { call, retryAt, type Call, type Env, type Reply } from "./http.ts";
import { readSecrets, updateSecrets, type Token } from "./secrets.ts";

export const GOOGLE_SCOPES = ["youtube.upload", "youtube.readonly", "youtube.force-ssl", "yt-analytics.readonly"].map((s) => `https://www.googleapis.com/auth/${s}`);
export const YT = "https://www.googleapis.com/youtube/v3";

export async function googleTokenRequest(e: Env, form: Record<string, string>): Promise<Token & { scope: string }> {
  const app = readSecrets().apps.google;
  if (!app) throw new PanError("auth", "Google app details are missing. See docs/ACCOUNTS.md.");
  const r = await call(e, "https://oauth2.googleapis.com/token", { form: { client_id: app.clientId, client_secret: app.clientSecret, ...form } });
  if (r.status >= 500) throw new PanError("transient", `Google sign-in answered ${r.status}`);
  if (r.status === 429) throw new PanError("rate", "Google sign-in is rate limited", retryAt(e, r, 5));
  if (r.status !== 200 || typeof r.body?.access_token !== "string") {
    const code = String(r.body?.error ?? r.status);
    throw new PanError("auth", code === "invalid_grant"
      ? "Google no longer accepts this sign-in. Connect YouTube again. If this happens every week, the Google project is in Testing mode (see docs/ACCOUNTS.md)."
      : `Google refused the sign-in (${code})`, null, code);
  }
  return { access: r.body.access_token, refresh: r.body.refresh_token, expiresAt: new Date(e.now().getTime() + Number(r.body.expires_in ?? 3600) * 1000).toISOString(), scope: String(r.body.scope ?? "") };
}

async function accessToken(e: Env, accountId: string, stale?: string): Promise<string> {
  const t = readSecrets().tokens[accountId];
  if (!t) throw new PanError("auth", "YouTube is not connected.");
  if (t.access !== stale && t.expiresAt && Date.parse(t.expiresAt) - e.now().getTime() > 120_000) return t.access;
  if (!t.refresh) throw new PanError("auth", "The YouTube sign-in has run out. Connect it again.");
  const n = await googleTokenRequest(e, { grant_type: "refresh_token", refresh_token: t.refresh });
  updateSecrets((s) => {
    // Google normally keeps the same refresh token. Do not undo a reconnection that happened meanwhile.
    if (s.tokens[accountId]?.refresh === t.refresh) s.tokens[accountId] = { access: n.access, expiresAt: n.expiresAt, refresh: n.refresh ?? t.refresh };
  });
  return n.access;
}

const WAIT = new Set(["quotaExceeded", "dailyLimitExceeded", "uploadLimitExceeded", "rateLimitExceeded", "userRateLimitExceeded", "RATE_LIMIT_EXCEEDED"]);
export function googleError(e: Env, r: Reply): PanError {
  const err = r.body?.error, reason = String(err?.errors?.[0]?.reason ?? err?.status ?? r.status);
  const text = `YouTube: ${String(err?.message ?? `answered ${r.status}`).replace(/<[^>]*>/g, "")} (${reason})`;
  if (r.status === 429 || WAIT.has(reason)) return new PanError("rate", text, retryAt(e, r, /rate/i.test(reason) ? 5 : 180), reason);
  if (r.status === 401 || reason === "insufficientPermissions" || reason === "authorizationRequired") return new PanError("auth", text, null, reason);
  if (r.status >= 500 || r.status === 408) return new PanError("transient", text, null, reason);
  return new PanError("permanent", text, null, reason);
}
/** Authorised request; refreshes the token once if Google says it is stale. Returns any answer except 401. */
export async function google(e: Env, accountId: string, url: string, c: Call = {}): Promise<Reply> {
  let token = await accessToken(e, accountId);
  for (let i = 0; ; i++) {
    const r = await call(e, url, { ...c, headers: { ...c.headers, Authorization: `Bearer ${token}` } });
    if (r.status !== 401) return r;
    if (i) throw googleError(e, r);
    token = await accessToken(e, accountId, token);
  }
}
export async function googleJson(e: Env, accountId: string, url: string, c: Call = {}): Promise<any> {
  const r = await google(e, accountId, url, c);
  if (r.status >= 200 && r.status < 300) return r.body;
  throw googleError(e, r);
}
