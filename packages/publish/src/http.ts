import { PanError } from "./errors.ts";

export interface Deps {
  fetch?: typeof fetch;
  /** Clock used for deadlines and token expiry. */
  now?: () => Date;
}
export interface Env { fetch: typeof fetch; now: () => Date }
export const env = (d: Deps = {}): Env => ({ fetch: d.fetch ?? globalThis.fetch, now: d.now ?? (() => new Date()) });

export interface Reply { status: number; headers: Headers; body: any }
export interface Call { method?: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, string>; bytes?: Uint8Array; timeoutMs?: number }

/** One request. Any HTTP answer is returned; only a missing answer throws. Addresses never go into error text: some carry secrets. */
export async function call(e: Env, url: string, c: Call = {}): Promise<Reply> {
  const headers = { ...c.headers };
  let body: BodyInit | undefined;
  if (c.json !== undefined) { headers["Content-Type"] ??= "application/json; charset=UTF-8"; body = JSON.stringify(c.json); }
  else if (c.form) body = new URLSearchParams(c.form);
  else if (c.bytes) body = c.bytes as BodyInit;
  try {
    const r = await e.fetch(url, { method: c.method ?? (body === undefined ? "GET" : "POST"), headers, body, redirect: "manual", signal: AbortSignal.timeout(c.timeoutMs ?? 60_000) });
    const text = await r.text();
    let parsed: unknown = text;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* keep the text */ }
    return { status: r.status, headers: r.headers, body: parsed };
  } catch (x) {
    throw new PanError("network", `No answer from ${new URL(url).host} (${(x as Error).name === "TimeoutError" ? "timed out" : "connection problem"})`);
  }
}
/** Retry-After in seconds or as a date; `fallbackMin` when it is missing. */
export function retryAt(e: Env, r: Reply, fallbackMin: number): Date {
  const h = r.headers.get("retry-after"), secs = Number(h), t = e.now().getTime();
  if (h && Number.isFinite(secs)) return new Date(t + Math.max(secs, 1) * 1000);
  const at = h ? Date.parse(h) : NaN;
  return new Date(Number.isFinite(at) && at > t ? at : t + fallbackMin * 60_000);
}
