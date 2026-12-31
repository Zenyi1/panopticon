/** Results and comments coming back from the platforms. Unknown values stay null; they are never written as 0. */
import { isPaused, newId, now as isoNow, type Account, type Post, type Store } from "@pan/core";
import type { Adapter } from "./adapter.ts";
import { ADAPTERS, NAMES } from "./engine.ts";
import { PanError } from "./errors.ts";
import { env, type Deps, type Env } from "./http.ts";
import { say } from "./secrets.ts";

const DAY = 86_400_000;
/** Runs `f` for every connected account that has recent posts. One broken account never stops the others. */
async function eachAccount(store: Store, e: Env, what: "metrics" | "comments", days: number, f: (a: Account, ad: Adapter, posts: Post[]) => Promise<void>) {
  for (const a of store.list("accounts", { status: "connected" })) {
    const ad = ADAPTERS[a.route];
    if (!ad[what]) continue;
    const key = `publish.sync.${what}.${a.id}`, t = e.now().getTime();
    if (ad.minMinutes && t - (Date.parse(store.setting(key) ?? "") || 0) < ad.minMinutes[what] * 60_000) continue;
    let posts = store.list("posts", { channelId: a.channelId, platform: a.platform, status: "published" }).filter((p) => t - Date.parse(p.publishedAt ?? p.scheduledFor) < days * DAY);
    if (!posts.length) continue;
    store.setSetting(key, new Date(t).toISOString());
    try {
      const unknown = posts.filter((p) => !p.externalId && p.url);
      if (unknown.length && ad.resolve) for (const [postId, externalId] of await ad.resolve(e, a, unknown)) store.update("posts", { id: postId, externalId: null }, { externalId });
      posts = store.list("posts", { id: posts.map((p) => p.id) }).filter((p) => p.externalId && ad.owns?.(p.externalId));
      if (posts.length) await f(a, ad, posts);
    } catch (x) {
      if (x instanceof PanError && x.kind === "auth") store.update("accounts", { id: a.id }, { status: "error", error: say(x), updatedAt: isoNow() });
      store.log("publisher", `Could not read ${NAMES[a.platform]} ${what}: ${say(x)}`, { channelId: a.channelId, level: "warn" });
    }
  }
}

export async function syncMetrics(store: Store, deps: Deps = {}): Promise<void> {
  const e = env(deps);
  warnBeforeExpiry(store, e);
  await eachAccount(store, e, "metrics", 90, async (a, ad, posts) => {
    // Older videos change slowly: once a day is enough.
    const t = e.now().getTime(), due = posts.filter((p) => {
      const last = store.latestMetrics(p.id);
      return !last || t - Date.parse(p.publishedAt ?? p.scheduledFor) < 7 * DAY || t - Date.parse(last.capturedAt) > 0.9 * DAY;
    });
    const { rows, followers } = await ad.metrics!(e, a, due);
    for (const { hidden, capturedAt, ...m } of rows) {
      const at = capturedAt ?? e.now().toISOString(), p = posts.find((x) => x.id === m.postId)!;
      if (!store.get("metrics", { postId: m.postId, capturedAt: at })) store.insert("metrics", { ...m, capturedAt: at });
      const note = "The platform now shows this video as private.";
      if (hidden && p.error !== note) {
        store.update("posts", { id: p.id }, { error: note });
        store.log("publisher", `${NAMES[p.platform]} shows a published video as private. Check it in YouTube Studio.`, { channelId: p.channelId, level: "warn", data: { postId: p.id } });
      } else if (!hidden && p.error === note) store.update("posts", { id: p.id }, { error: null });
    }
    if (typeof followers === "number") store.update("accounts", { id: a.id }, { followers, updatedAt: isoNow() });
  });
}

/** Some connections end on a known date. Tell the owner a week ahead, once a day. */
function warnBeforeExpiry(store: Store, e: Env) {
  for (const a of store.list("accounts", { status: "connected" })) {
    const until = Date.parse(String(a.meta.connectionEndsAt ?? "")), left = until - e.now().getTime(), key = `publish.expiry.${a.id}`, today = e.now().toISOString().slice(0, 10);
    if (!Number.isFinite(left) || left > 7 * DAY || store.setting(key) === today) continue;
    store.setSetting(key, today);
    store.log("publisher", `The ${NAMES[a.platform]} connection ends on ${new Date(until).toISOString().slice(0, 10)}. Connect it again before then.`, { channelId: a.channelId, level: "warn" });
  }
}

export async function syncComments(store: Store, deps: Deps = {}): Promise<void> {
  const e = env(deps);
  await eachAccount(store, e, "comments", 14, async (a, ad, posts) => {
    for (const c of await ad.comments!(e, a, posts)) {
      const at = Date.parse(c.createdAt);
      store.sql.prepare(`INSERT INTO comments (id, postId, channelId, platform, externalId, author, text, status, createdAt) VALUES (?,?,?,?,?,?,?,'new',?) ON CONFLICT(platform, externalId) DO NOTHING`)
        .run(newId("com"), c.postId, a.channelId, a.platform, c.externalId, c.author.slice(0, 100), c.text.slice(0, 5000), Number.isFinite(at) ? new Date(at).toISOString() : e.now().toISOString());
    }
  });
}

/** Sends at most once: the comment is claimed first, and an unclear answer goes to the owner instead of being sent again. */
export async function sendReply(store: Store, commentId: string, text: string, auto: boolean, deps: Deps = {}): Promise<void> {
  const c = store.get("comments", { id: commentId });
  if (!c) throw new Error("Unknown comment");
  if (auto && isPaused(store, c.channelId)) throw new Error("Automatic replies are paused");
  const reply = text.trim();
  if (!reply) throw new Error("The reply is empty");
  const a = store.get("accounts", { channelId: c.channelId, platform: c.platform }), ad = a && ADAPTERS[a.route];
  if (!a || a.status !== "connected" || !ad?.reply) throw new Error(`${NAMES[c.platform]} is not connected for replies. Answer in the app.`);
  if (c.externalId.startsWith("buffer:") !== (a.route === "buffer")) throw new Error("This comment came through an earlier connection. Answer in the app.");
  // An automatic reply may only answer a fresh comment; the owner may also answer one that was queued or ignored.
  const claimed = store.update("comments", { id: commentId, status: auto ? ["new"] : ["new", "queued", "ignored"] }, { status: auto ? "auto_replied" : "replied", reply, reason: null });
  if (!claimed) throw new Error("This comment was already answered");
  try { await ad.reply(env(deps), a, c.externalId, reply); }
  catch (x) {
    const refused = x instanceof PanError && x.refused;
    if (x instanceof PanError && x.kind === "auth") store.update("accounts", { id: a.id }, { status: "error", error: say(x), updatedAt: isoNow() });
    const reason = refused ? `The reply was not sent: ${say(x)}` : `The reply may or may not have been sent, so check before answering again: ${say(x)}`;
    store.update("comments", { id: commentId }, { status: "queued", reply: null, suggestedReply: reply, reason });
    throw new Error(reason);
  }
  store.log(auto ? "publisher" : "owner", `Replied to ${c.author} on ${NAMES[c.platform]}`, { channelId: c.channelId, data: { commentId } });
}
