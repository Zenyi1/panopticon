import { randomUUID } from "node:crypto";
import type { Store } from "@pan/core";

/** Who is working on a video, kept in settings: { pid, token, until } while held, { retryAt, outages } while waiting. */
interface Row { pid?: number; token?: string; until?: number; retryAt?: number; outages?: number }
const key = (videoId: string) => `studio:work:${videoId}`;
const HOLD_MS = 180_000;
const read = (s: Store, id: string): Row => { try { return JSON.parse(s.setting(key(id)) ?? "{}") as Row; } catch { return {}; } };
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };
const held = (r: Row, t: number) => r.token !== undefined && (r.until ?? 0) > t && (r.pid === process.pid || alive(r.pid ?? -1));

/** False while someone is working on the video or it is waiting to try again after a problem. */
export function canProduce(store: Store, videoId: string, now = Date.now()): boolean {
  const r = read(store, videoId);
  return !held(r, now) && (r.retryAt ?? 0) <= now;
}

export interface Lease { stillMine(): boolean; outages: number; release(next?: { retryAt: number; outages: number }): void }
/** Takes the video, or returns null. A crashed owner's hold ends at once if its process is gone, otherwise after three minutes. */
export function takeLease(store: Store, videoId: string, now = Date.now()): Lease | null {
  const token = randomUUID();
  store.sql.exec("BEGIN IMMEDIATE");
  let before: Row;
  try {
    before = read(store, videoId);
    if (held(before, now) || (before.retryAt ?? 0) > now) { store.sql.exec("ROLLBACK"); return null; }
    store.setSetting(key(videoId), JSON.stringify({ pid: process.pid, token, until: now + HOLD_MS, outages: before.outages }));
    store.sql.exec("COMMIT");
  } catch (e) { store.sql.exec("ROLLBACK"); throw e; }
  const mine = () => read(store, videoId).token === token;
  const beat = setInterval(() => { try { if (mine()) store.setSetting(key(videoId), JSON.stringify({ pid: process.pid, token, until: Date.now() + HOLD_MS, outages: before.outages })); } catch { /* the next beat tries again */ } }, HOLD_MS / 6);
  beat.unref();
  return {
    stillMine: mine, outages: before.outages ?? 0,
    release(next) {
      clearInterval(beat);
      if (!mine()) return;
      if (next) store.setSetting(key(videoId), JSON.stringify(next));
      else store.sql.prepare("DELETE FROM settings WHERE key = ?").run(key(videoId));
    },
  };
}
