/**
 * Connecting accounts. The owner signs in on the platform's own page; we only receive a token.
 * Used by the command line and by the dashboard. Functions here never return a secret.
 */
import { createHash, randomBytes } from "node:crypto";
import { now as isoNow, type Account, type Platform, type Store } from "@pan/core";
import { bufferSlotsLeft } from "./accounts.ts";
import { buffer, bufferKey } from "./buffer.ts";
import { googleJson, googleTokenRequest, GOOGLE_SCOPES, YT } from "./google.ts";
import { env, type Deps } from "./http.ts";
import { graph, GRAPH_VERSION, META_SCOPES } from "./meta.ts";
import { numberOrNull } from "./adapter.ts";
import { readSecrets, say, updateSecrets } from "./secrets.ts";

export type AppName = "google" | "meta" | "buffer";
/** Which shared app details are saved. Never says what they are. */
export function savedApps(): Record<AppName, boolean> { const a = readSecrets().apps; return { google: Boolean(a.google), meta: Boolean(a.meta), buffer: Boolean(a.buffer) }; }

const need = (v: string | undefined, what: string) => { const t = v?.trim(); if (!t) throw new Error(`${what} is missing`); return t; };
export function saveGoogleApp(o: { clientId: string; clientSecret: string }) {
  const clientId = need(o.clientId, "Client ID"), clientSecret = need(o.clientSecret, "Client secret");
  if (!clientId.endsWith(".apps.googleusercontent.com")) throw new Error("The client ID should end with .apps.googleusercontent.com");
  updateSecrets((s) => { s.apps.google = { clientId, clientSecret }; });
}
export function saveMetaApp(o: { appId: string; appSecret: string; configId?: string }) {
  const appId = need(o.appId, "App ID"), appSecret = need(o.appSecret, "App secret"), configId = o.configId?.trim();
  if (!/^\d+$/.test(appId) || (configId && !/^\d+$/.test(configId))) throw new Error("The app ID and configuration ID contain digits only");
  updateSecrets((s) => { s.apps.meta = { appId, appSecret, ...(configId ? { configId } : {}) }; });
}

function account(store: Store, channelId: string, platform: Platform): Account {
  const a = store.get("accounts", { channelId, platform });
  if (!a) throw new Error(`There is no ${platform} account for ${channelId} yet`);
  return a;
}
/** Two channels must never post to the same place. */
function claimed(store: Store, a: Account, key: string, value: string) {
  const other = store.list("accounts", { platform: a.platform }).find((x) => x.id !== a.id && x.meta[key] === value);
  if (other) throw new Error(`That account is already used by the channel ${other.channelId}. Sign in again and choose the right one.`);
}
function connected(store: Store, a: Account, patch: { handle: string | null; meta: Record<string, unknown>; followers?: number | null }) {
  store.update("accounts", { id: a.id }, { status: "connected", error: null, handle: patch.handle, meta: { ...a.meta, ...patch.meta }, ...(typeof patch.followers === "number" ? { followers: patch.followers } : {}), updatedAt: isoNow() });
  store.log("owner", `Connected ${a.platform} ${patch.handle ?? ""}`.trim(), { channelId: a.channelId });
  return store.get("accounts", { id: a.id })!;
}

// ---------------------------------------------------------------- sign-in (YouTube, Instagram)
/** The one return address of a hosted copy, or null when this copy runs on the owner's computer. */
export function hostedReturnAddress(): string | null {
  const raw = process.env.PAN_PUBLIC_URL?.trim();
  if (!raw) return null;
  const u = URL.canParse(raw) ? new URL(raw) : null;
  if (!u || u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || /[?#]/.test(raw)) throw new Error("PAN_PUBLIC_URL must be an https address without a path, such as https://pan.example.com");
  return `${u.origin}/connect/return`;
}
function checkReturnAddress(redirectUri: string) {
  const hosted = hostedReturnAddress();
  if (hosted) { if (redirectUri !== hosted) throw new Error(`On a server the return address must be ${hosted}. Start the sign-in from the dashboard.`); return; }
  const r = new URL(redirectUri);
  if (r.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(r.hostname)) throw new Error("The return address must be on this computer");
}
/**
 * Step 1: returns the address the owner has to open.
 * On the owner's computer `redirectUri` must be a loopback address the caller listens on: Google accepts any port on
 * 127.0.0.1 (Desktop app client), Meta wants http://localhost and the app in development mode.
 * With PAN_PUBLIC_URL set it must be exactly `hostedReturnAddress()`, registered with Google (Web application client) and Meta.
 * Instagram needs `handle`, because one Facebook login can give access to several Instagram accounts.
 */
export function beginConnection(store: Store, channelId: string, platform: Platform, o: { redirectUri: string; handle?: string }, deps: Deps = {}): { url: string; state: string } {
  const e = env(deps), a = account(store, channelId, platform), apps = readSecrets().apps;
  checkReturnAddress(o.redirectUri);
  const state = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url"), handle = o.handle?.trim().replace(/^@/, "").toLowerCase();
  let url: string;
  if (a.route === "youtube_api") {
    if (!apps.google) throw new Error("Save the Google client ID and secret first (docs/ACCOUNTS.md)");
    url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: apps.google.clientId, redirect_uri: o.redirectUri, response_type: "code", scope: GOOGLE_SCOPES.join(" "), state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "consent select_account",
    })}`;
  } else if (a.route === "instagram_api") {
    if (!apps.meta) throw new Error("Save the Meta app ID and secret first (docs/ACCOUNTS.md)");
    if (!handle) throw new Error("Enter the Instagram username of this channel");
    url = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth?${new URLSearchParams({
      client_id: apps.meta.appId, redirect_uri: o.redirectUri, response_type: "code", state, ...(apps.meta.configId ? { config_id: apps.meta.configId } : { scope: META_SCOPES.join(",") }),
    })}`;
  } else throw new Error(`${platform} is posted through ${a.route}, which has no sign-in page`);
  updateSecrets((s) => {
    const t = e.now().getTime();
    for (const [k, p] of Object.entries(s.pending)) if (Date.parse(p.expiresAt) < t || p.accountId === a.id) delete s.pending[k];
    s.pending[state] = { accountId: a.id, channelId, platform, redirectUri: o.redirectUri, expiresAt: new Date(t + 10 * 60_000).toISOString(), ...(a.route === "youtube_api" ? { verifier } : {}), ...(handle ? { handle } : {}) };
  });
  return { url, state };
}

/** Step 2: call with what the platform added to the return address. Each `state` works once and for ten minutes. */
export async function completeConnection(store: Store, q: { state?: string | null; code?: string | null; error?: string | null }, deps: Deps = {}): Promise<Account> {
  const e = env(deps);
  const p = updateSecrets((s) => { const x = q.state && Object.hasOwn(s.pending, q.state) ? s.pending[q.state] : undefined; if (x) delete s.pending[q.state!]; return x; });
  if (!p || Date.parse(p.expiresAt) < e.now().getTime()) throw new Error("This sign-in was not started here, or took longer than ten minutes. Start again.");
  if (q.error || !q.code) throw new Error("The sign-in was cancelled.");
  checkReturnAddress(p.redirectUri);
  const a = account(store, p.channelId, p.platform);
  try {
    if (p.verifier) return await finishYouTube(store, a, q.code, p.redirectUri, p.verifier, deps);
    const app = readSecrets().apps.meta!;
    const short = await graph(e, `${app.appId}|${app.appSecret}`, `oauth/access_token?${new URLSearchParams({ client_id: app.appId, client_secret: app.appSecret, redirect_uri: p.redirectUri, code: q.code })}`);
    const long = await graph(e, `${app.appId}|${app.appSecret}`, `oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: app.appId, client_secret: app.appSecret, fb_exchange_token: String(short.access_token) })}`);
    return await connectInstagramToken(store, p.channelId, { token: String(long.access_token), handle: p.handle! }, deps);
  } catch (x) { throw new Error(say(x)); }
}

async function finishYouTube(store: Store, a: Account, code: string, redirectUri: string, verifier: string, deps: Deps) {
  const e = env(deps), t = await googleTokenRequest(e, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
  const missing = GOOGLE_SCOPES.filter((s) => !t.scope.split(" ").includes(s));
  if (missing.length) throw new Error("Some boxes were left unticked on Google's page. Start again and allow everything it lists.");
  if (!t.refresh) throw new Error("Google did not allow lasting access. Start again.");
  const before = readSecrets().tokens[a.id];
  updateSecrets((s) => { s.tokens[a.id] = { access: t.access, refresh: t.refresh, expiresAt: t.expiresAt }; });
  try {
    const ch = (await googleJson(e, a.id, `${YT}/channels?part=snippet,statistics&mine=true`))?.items?.[0];
    if (!/^UC[\w-]{22}$/.test(String(ch?.id))) throw new Error("That Google login has no YouTube channel. Create the channel first.");
    claimed(store, a, "youtubeChannelId", ch.id);
    return connected(store, a, { handle: ch.snippet?.customUrl ?? ch.snippet?.title ?? null, meta: { youtubeChannelId: ch.id }, followers: numberOrNull(ch.statistics?.subscriberCount) });
  } catch (x) {
    updateSecrets((s) => { if (before) s.tokens[a.id] = before; else delete s.tokens[a.id]; });
    throw x;
  }
}

/** Also accepts a token made by hand in Meta's settings (a "system user" token, which does not end). */
export async function connectInstagramToken(store: Store, channelId: string, o: { token: string; handle: string }, deps: Deps = {}): Promise<Account> {
  const e = env(deps), a = account(store, channelId, "instagram"), handle = o.handle.trim().replace(/^@/, "").toLowerCase(), token = need(o.token, "Token"), app = readSecrets().apps.meta;
  if (a.route !== "instagram_api") throw new Error("This Instagram account is not set to use Instagram's own API");
  try {
    const pages: any[] = (await graph(e, token, "me/accounts?fields=access_token,instagram_business_account{id,username,followers_count}&limit=100"))?.data ?? [];
    const found = pages.filter((p) => p.instagram_business_account), page = found.find((p) => String(p.instagram_business_account.username).toLowerCase() === handle);
    if (!page) throw new Error(found.length ? `@${handle} is not among the accounts you allowed (${found.map((p) => `@${p.instagram_business_account.username}`).join(", ")})` : "No professional Instagram account linked to a Facebook Page was found. See docs/ACCOUNTS.md.");
    const acc = page.instagram_business_account, access = String(page.access_token);
    claimed(store, a, "igUserId", String(acc.id));
    // Meta stops sharing data some time after the last sign-in, even when the token itself does not end.
    let endsAt: string | null = null;
    if (app) try {
      const d = (await graph(e, `${app.appId}|${app.appSecret}`, `debug_token?${new URLSearchParams({ input_token: access })}`))?.data;
      const ends = [d?.expires_at, d?.data_access_expires_at].map(Number).filter((n) => n > 0);
      if (ends.length) endsAt = new Date(Math.min(...ends) * 1000).toISOString();
    } catch { /* only used for the reminder */ }
    updateSecrets((s) => { s.tokens[a.id] = { access }; });
    return connected(store, a, { handle: `@${acc.username}`, meta: { igUserId: String(acc.id), connectionEndsAt: endsAt }, followers: numberOrNull(acc.followers_count) });
  } catch (x) { throw new Error(say(x)); }
}

// ---------------------------------------------------------------- Buffer (TikTok)
export interface BufferChannel { id: string; service: string; name: string }
/** Checks the key, saves it when it works, and lists the social accounts connected inside Buffer. */
export async function saveBufferKey(apiKey: string, deps: Deps = {}): Promise<BufferChannel[]> {
  const e = env(deps), key = need(apiKey, "Buffer key");
  try {
    const orgs: any[] = (await buffer(e, "query { account { organizations { id name } } }", {}, key)).account?.organizations ?? [];
    if (orgs.length !== 1) throw new Error(orgs.length ? "This Buffer login belongs to several organizations. Use a login with only one." : "This Buffer key gives no access to an organization.");
    updateSecrets((s) => { s.apps.buffer = { apiKey: key, organizationId: String(orgs[0].id) }; });
    return await listBufferChannels(deps);
  } catch (x) { throw new Error(say(x).replaceAll(key, "[hidden]")); }
}
export async function listBufferChannels(deps: Deps = {}): Promise<BufferChannel[]> {
  const r = await buffer(env(deps), "query($input: ChannelsInput!) { channels(input: $input) { id name displayName service } }", { input: { organizationId: bufferKey().organizationId } });
  return (r.channels ?? []).map((c: any) => ({ id: String(c.id), service: String(c.service).toLowerCase(), name: String(c.displayName ?? c.name ?? c.id) }));
}
export async function connectBufferChannel(store: Store, channelId: string, platform: Platform, bufferChannelId: string, deps: Deps = {}): Promise<Account> {
  const a = account(store, channelId, platform);
  if (a.route !== "buffer") throw new Error(`${platform} is not set to be posted through Buffer`);
  if (bufferSlotsLeft(store) < 0) throw new Error("More accounts are set to Buffer than its plan allows");
  try {
    const c = (await listBufferChannels(deps)).find((x) => x.id === bufferChannelId);
    if (!c) throw new Error("Buffer does not know that account. Connect it inside Buffer first.");
    if (c.service !== platform) throw new Error(`That Buffer account is on ${c.service}, not ${platform}`);
    claimed(store, a, "bufferChannelId", c.id);
    return connected(store, a, { handle: c.name, meta: { bufferChannelId: c.id } });
  } catch (x) { throw new Error(say(x)); }
}

/** For the dashboard and command line: what is connected and what to do next. No secrets. */
export function connectionStatus(store: Store, channelId?: string) {
  const apps = savedApps();
  return store.list("accounts", channelId ? { channelId } : {}).map((a) => {
    const app: AppName | null = a.route === "youtube_api" ? "google" : a.route === "instagram_api" ? "meta" : a.route === "buffer" ? "buffer" : null;
    const next = a.route === "manual" || a.route === "tiktok_api" ? "Post by hand from the dashboard" : a.status === "connected" ? null : app && !apps[app] ? `Set up ${app === "google" ? "the Google project" : app === "meta" ? "the Meta app" : "Buffer"}` : a.status === "error" ? "Connect again" : "Connect";
    return { channelId: a.channelId, platform: a.platform, route: a.route, status: a.status, handle: a.handle, endsAt: typeof a.meta.connectionEndsAt === "string" ? a.meta.connectionEndsAt : null, error: a.error, next };
  });
}
