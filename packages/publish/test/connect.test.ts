import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { beginConnection, bufferSlotsLeft, completeConnection, connectBufferChannel, connectionStatus, ensureAccounts, saveBufferKey, setRoute } from "../src/index.ts";
import { GOOGLE_SCOPES } from "../src/google.ts";
import { readSecrets, redact, updateSecrets } from "../src/secrets.ts";
import { channel, connect, fakeFetch, json, minutes, setup } from "./helpers.ts";

const CH = `UC${"a".repeat(22)}`, redirectUri = "http://127.0.0.1:5000/callback";
function google(over: Record<string, unknown> = {}) {
  let form = new URLSearchParams();
  const f = fakeFetch((r) => {
    if (r.url.host === "oauth2.googleapis.com") { form = new URLSearchParams(r.body); return json({ access_token: "ya29.aaaaaaaaaa", refresh_token: "1//bbbbbbbbbb", expires_in: 3600, scope: GOOGLE_SCOPES.join(" "), ...over }); }
    if (r.url.pathname.endsWith("/channels")) return json({ items: [{ id: CH, snippet: { customUrl: "@door" }, statistics: { subscriberCount: "3" } }] });
  });
  return { ...f, form: () => form };
}
test("youtube sign-in: state works once, PKCE matches, tokens stay out of the database", async () => {
  const s = setup(["youtube"]), a = connect(s.store, "youtube", {});
  const { url, state } = beginConnection(s.store, "test-channel", "youtube", { redirectUri }), q = new URL(url).searchParams, g = google();
  await assert.rejects(completeConnection(s.store, { state: "wrong", code: "c" }, g), /not started here/);
  await assert.rejects(completeConnection(s.store, { state: "__proto__", code: "c" }, g), /not started here/);
  const done = await completeConnection(s.store, { state, code: "c" }, g);
  assert.equal(createHash("sha256").update(g.form().get("code_verifier")!).digest("base64url"), q.get("code_challenge"));
  assert.deepEqual([done.status, done.handle, done.followers, done.meta.youtubeChannelId], ["connected", "@door", 3, CH]);
  assert.equal(readSecrets().tokens[a.id]!.refresh, "1//bbbbbbbbbb");
  assert.ok(!JSON.stringify([s.store.list("accounts"), s.store.list("events"), connectionStatus(s.store)]).includes("ya29."));
  await assert.rejects(completeConnection(s.store, { state, code: "c" }, g), /not started here/);
});
test("youtube sign-in: late, cancelled, incomplete or already used is refused", async () => {
  const s = setup(["youtube"]); connect(s.store, "youtube", {});
  const begin = () => beginConnection(s.store, "test-channel", "youtube", { redirectUri }).state;
  await assert.rejects(completeConnection(s.store, { state: begin(), code: "c" }, { ...google(), now: () => minutes(11) }), /ten minutes/);
  await assert.rejects(completeConnection(s.store, { state: begin(), error: "access_denied" }, google()), /cancelled/);
  await assert.rejects(completeConnection(s.store, { state: begin(), code: "c" }, google({ scope: GOOGLE_SCOPES[0] })), /unticked/);
  ensureAccounts(s.store, channel(["youtube"], "other-channel"));
  s.store.update("accounts", { channelId: "other-channel" }, { meta: { youtubeChannelId: CH } });
  await assert.rejects(completeConnection(s.store, { state: begin(), code: "c" }, google()), /already used/);
  assert.deepEqual(readSecrets().tokens, {});
  assert.throws(() => beginConnection(s.store, "test-channel", "youtube", { redirectUri: "https://evil.example/cb" }));
});
test("instagram sign-in picks the named account and notes when it ends", async () => {
  const s = setup(["instagram"]); const a = connect(s.store, "instagram", {}), end = Math.floor(minutes(60 * 24 * 90).getTime() / 1000);
  const f = fakeFetch((r) => {
    const p = r.url.pathname;
    if (p.endsWith("/oauth/access_token")) return json({ access_token: r.url.searchParams.has("fb_exchange_token") ? "EAAlong-token" : "EAAshort-token" });
    if (p.endsWith("/me/accounts")) return json({ data: [{ access_token: "EAApage-one", instagram_business_account: { id: "1", username: "maths" } }, { access_token: "EAApage-two", instagram_business_account: { id: "2", username: "Door" } }, { access_token: "x" }] });
    if (p.endsWith("/debug_token")) return json({ data: { expires_at: 0, data_access_expires_at: end } });
  });
  const go = (handle: string) => completeConnection(s.store, { state: beginConnection(s.store, "test-channel", "instagram", { redirectUri: "http://localhost:8766/callback", handle }).state, code: "c" }, f);
  await assert.rejects(go("nobody"), /@maths, @Door/);
  const done = await go("@door");
  assert.equal(done.meta.igUserId, "2"); assert.equal(done.meta.connectionEndsAt, new Date(end * 1000).toISOString());
  assert.equal(readSecrets().tokens[a.id]!.access, "EAApage-two");
});
test("buffer: three free places go to TikTok, the fourth is by hand; service must match", async () => {
  const s = setup(["youtube", "tiktok", "instagram"]);
  for (const id of ["c-two", "c-three", "c-four"]) ensureAccounts(s.store, channel(["tiktok"], id));
  assert.deepEqual(["test-channel", "c-two", "c-three", "c-four"].map((channelId) => s.store.get("accounts", { channelId, platform: "tiktok" })!.route), ["buffer", "buffer", "buffer", "manual"]);
  assert.equal(bufferSlotsLeft(s.store), 0);
  assert.throws(() => setRoute(s.store, "c-four", "tiktok", "buffer"), /taken/);
  assert.throws(() => setRoute(s.store, "c-four", "tiktok", "tiktok_api"));
  const f = fakeFetch((r) => JSON.parse(r.body).query.includes("organizations") ? json({ data: { account: { organizations: [{ id: "o1", name: "n" }] } } }) : json({ data: { channels: [{ id: "b1", service: "tiktok", name: "door" }, { id: "b2", service: "youtube", name: "x" }] } }));
  assert.equal((await saveBufferKey("secret-buffer-key", f)).length, 2);
  await assert.rejects(connectBufferChannel(s.store, "test-channel", "tiktok", "b2", f), /on youtube/);
  assert.equal((await connectBufferChannel(s.store, "test-channel", "tiktok", "b1", f)).status, "connected");
  await assert.rejects(connectBufferChannel(s.store, "c-two", "tiktok", "b1", f), /already used/);
  const bad = fakeFetch(() => json({ message: "key my-new-secret-key is wrong" }, 401));
  await assert.rejects(saveBufferKey("my-new-secret-key", bad), (e: Error) => !e.message.includes("my-new-secret-key"));
});
test("redaction covers stored secrets and token shapes", () => {
  setup([]); updateSecrets((s) => { s.tokens.x = { access: "plainsecret" }; });
  const out = redact("plainsecret Bearer abcdefghijkl {\"refresh_token\":\"zzzzzzzzzz\"} https://x/?upload_id=qqqqqqqq&a=1 EAAbbbbbbbbbb");
  for (const s of ["plainsecret", "abcdefghijkl", "zzzzzzzzzz", "qqqqqqqq", "bbbbbbbbbb"]) assert.ok(!out.includes(s), out);
});
