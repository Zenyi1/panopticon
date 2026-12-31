import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChannelConfig, Store, newId, now, type Platform, type Video } from "@pan/core";
import { ensureAccounts, scheduleVideo } from "../src/index.ts";
import { updateSecrets } from "../src/secrets.ts";

export interface Req { method: string; url: URL; headers: Headers; body: string; size: number }
export type Handler = (r: Req) => Response | Promise<Response> | "drop" | undefined;
export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

/** Answers from `handler`; "drop" acts like a connection that dies after the request arrived. Anything unexpected fails the test. */
export function fakeFetch(handler: Handler) {
  const calls: Req[] = [], surprises: string[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const b = init.body, bytes = b instanceof Uint8Array ? b.length : 0;
    const r: Req = { method: init.method ?? "GET", url: new URL(String(input)), headers: new Headers(init.headers), body: b instanceof Uint8Array ? "" : String(b ?? ""), size: bytes };
    calls.push(r);
    const a = await handler(r);
    if (a === "drop") throw new TypeError("fetch failed");
    if (!a) { surprises.push(`${r.method} ${r.url}`); return json({ error: { message: "unexpected request" } }, 400); }
    return a;
  }) as typeof fetch;
  return { fetch: f, calls, surprises };
}

export const channel = (platforms: Platform[], id = "test-channel") => ChannelConfig.parse({
  id, name: "Test", niche: "n", brief: "b", style: "s", voice: { id: "v" }, formats: [{ id: "f", description: "d" }], schedule: { slots: ["12:00"] }, platforms,
});
export function setup(platforms: Platform[]) {
  const dir = mkdtempSync(join(tmpdir(), "pan-publish-"));
  process.env.PAN_DATA_DIR = dir; process.env.PAN_CHANNELS_DIR = join(dir, "no-channels");
  const store = new Store(), c = channel(platforms), file = join(dir, "video.mp4");
  writeFileSync(file, Buffer.alloc(1000, 7));
  ensureAccounts(store, c);
  return { store, channel: c, file, dir };
}
export function connect(store: Store, platform: Platform, meta: Record<string, unknown>, token?: { access: string; refresh?: string; expiresAt?: string }) {
  const a = store.get("accounts", { platform })!;
  store.update("accounts", { id: a.id }, { status: "connected", meta, handle: "@me" });
  updateSecrets((s) => {
    s.apps = { google: { clientId: "id.apps.googleusercontent.com", clientSecret: "google-secret-value" }, meta: { appId: "111", appSecret: "meta-secret-value" }, buffer: { apiKey: "buffer-key-value", organizationId: "org1" } };
    if (token) s.tokens[a.id] = token;
  });
  return store.get("accounts", { id: a.id })!;
}
export function addVideo(store: Store, file: string, status: Video["status"] = "ready") {
  return store.insert("videos", {
    id: newId("vid"), channelId: "test-channel", ideaId: null, status, title: "The Door", playbookVersion: 1, filePath: file, thumbnailPath: null, durationSec: 90, quality: null, error: null, attempts: 0,
    script: { title: "The Door", description: "A story.", hashtags: ["horror"], beats: [{ id: "b", narration: "n", scene: { template: "t", params: {} }, holdSeconds: 0 }] },
    traits: { format: "f", hookType: "h", topicCluster: "t", pacing: "slow", endingType: "e" }, scheduledFor: null, createdAt: now(), updatedAt: now(),
  });
}
/** A scheduled post that is due now. */
export function due(s: ReturnType<typeof setup>, platform: Platform) {
  const v = addVideo(s.store, s.file);
  return scheduleVideo(s.store, s.channel, v.id, new Date(Date.now() - 1000)).find((p) => p.platform === platform)!;
}
export const minutes = (n: number) => new Date(Date.now() + n * 60_000);
