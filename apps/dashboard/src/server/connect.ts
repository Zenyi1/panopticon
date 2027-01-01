/** Connecting accounts. Secrets only travel inwards: what is saved is never sent back, only whether something is saved. */
import type { Context, Hono } from "hono";
import { z } from "zod";
import { Platform, type Store } from "@pan/core";
import type { PublishPart } from "./deps.ts";
import type { Hosted } from "./security.ts";

export const RETURN_PATH = "/connect/return";
/** Hosted there is one address for both. Locally Google accepts any port on 127.0.0.1, while Meta only accepts localhost. */
export const returnAddress = (hosted: Hosted | null, port: () => number) => (p: Platform) => hosted ? `${hosted.origin}${RETURN_PATH}` : `http://${p === "youtube" ? "127.0.0.1" : "localhost"}:${port()}${RETURN_PATH}`;
interface Tools {
  store: Store; home: () => string; returnTo: (p: Platform) => string; publish: () => Promise<PublishPart>;
  body: <S extends z.ZodType>(c: Context, schema: S) => Promise<z.infer<S>>;
  outside: <T>(f: () => Promise<T> | T) => Promise<T>;
}
const Secret = z.string().trim().min(1, "Fill in every field").max(4000);
const Account = z.object({ channelId: z.string().regex(/^[a-z0-9-]{1,80}$/), platform: Platform });

export function connectRoutes(app: Hono, { store, home, returnTo, publish, body, outside }: Tools) {
  let last: { ok: boolean; message: string } | null = null;

  app.post("/api/connect/app/google", async (c) => {
    const b = await body(c, z.object({ clientId: Secret, clientSecret: Secret })), p = await publish();
    await outside(() => p.saveGoogleApp(b)); store.log("owner", "Saved the Google project details");
    return c.json({ ok: true });
  });
  app.post("/api/connect/app/meta", async (c) => {
    const b = await body(c, z.object({ appId: Secret, appSecret: Secret, configId: z.string().trim().max(100).optional() })), p = await publish();
    await outside(() => p.saveMetaApp(b)); store.log("owner", "Saved the Meta app details");
    return c.json({ ok: true });
  });
  app.post("/api/connect/app/buffer", async (c) => {
    const b = await body(c, z.object({ apiKey: Secret })), p = await publish();
    await outside(() => p.saveBufferKey(b.apiKey)); store.log("owner", "Saved the Buffer key");
    return c.json({ ok: true });
  });
  app.get("/api/connect/buffer", async (c) => { const p = await publish(); return c.json(await outside(() => p.listBufferChannels())); });

  app.post("/api/connect/route", async (c) => {
    const b = await body(c, Account.extend({ route: z.enum(["youtube_api", "instagram_api", "buffer", "manual"]) })), p = await publish();
    await outside(() => p.setRoute(store, b.channelId, b.platform, b.route));
    return c.json({ ok: true });
  });
  app.post("/api/connect/buffer", async (c) => {
    const b = await body(c, Account.extend({ bufferChannelId: z.string().min(1).max(200) })), p = await publish();
    await outside(() => p.connectBufferChannel(store, b.channelId, b.platform, b.bufferChannelId));
    return c.json({ ok: true });
  });
  app.post("/api/connect/instagram-token", async (c) => {
    const b = await body(c, z.object({ channelId: Account.shape.channelId, token: Secret, handle: z.string().trim().min(1, "Enter the username").max(60) })), p = await publish();
    await outside(() => p.connectInstagramToken(store, b.channelId, { token: b.token, handle: b.handle }));
    return c.json({ ok: true });
  });
  app.post("/api/connect/begin", async (c) => {
    const b = await body(c, Account.extend({ handle: z.string().trim().max(60).optional() })), p = await publish();
    const { url } = await outside(() => p.beginConnection(store, b.channelId, b.platform, { redirectUri: returnTo(b.platform), handle: b.handle }));
    last = null;
    return c.json({ url });
  });

  /** Where Google and Meta send the browser back. The one-time `state` proves the sign-in was started here. */
  app.get(RETURN_PATH, async (c) => {
    const q = (k: string) => c.req.query(k)?.slice(0, 4000) ?? null;
    try {
      const a = await (await publish()).completeConnection(store, { state: q("state"), code: q("code"), error: q("error") });
      last = { ok: true, message: `${{ youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram" }[a.platform]} is connected${a.handle ? ` as ${a.handle}` : ""}.` };
    } catch (e) { last = { ok: false, message: (e as Error).message.slice(0, 500) }; }
    return c.redirect(`${home()}/#/accounts/return`, 303);
  });
  app.get("/api/connect/result", (c) => c.json(last));
}
