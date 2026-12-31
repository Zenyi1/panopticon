/** Buffer's GraphQL API. One personal key serves every connected channel. */
import { PanError } from "./errors.ts";
import { call, retryAt, type Env } from "./http.ts";
import { readSecrets } from "./secrets.ts";

export function bufferKey() {
  const b = readSecrets().apps.buffer;
  if (!b) throw new PanError("auth", "Buffer is not connected.");
  return b;
}
const REFUSED = new Set(["GRAPHQL_VALIDATION_FAILED", "GRAPHQL_PARSE_FAILED", "BAD_USER_INPUT", "NOT_FOUND"]);
export async function buffer(e: Env, query: string, variables: Record<string, unknown>, key = bufferKey().apiKey): Promise<any> {
  const r = await call(e, "https://api.buffer.com", { headers: { Authorization: `Bearer ${key}` }, json: { query, variables } });
  const err = Array.isArray(r.body?.errors) ? r.body.errors[0] : undefined, code = String(err?.extensions?.code ?? "");
  const text = `Buffer: ${String(err?.message ?? r.body?.message ?? `answered ${r.status}`)}`;
  if (r.status === 429) throw new PanError("rate", text, retryAt(e, r, 30));
  if (code === "RATE_LIMIT_EXCEEDED") throw new PanError("rate", text, new Date(e.now().getTime() + (Number(err.extensions.retryAfterSeconds) || 1800) * 1000));
  if (r.status === 401 || r.status === 403 || /^(UNAUTH|FORBIDDEN)/.test(code)) throw new PanError("auth", `${text}. Check the Buffer key: keys run out after at most a year.`);
  // Anything else on the server's side could have happened after the work was done.
  if (r.status >= 500) throw new PanError("transient", text);
  if (err) throw new PanError(REFUSED.has(code) || r.status >= 400 ? "permanent" : "transient", text, null, code);
  if (r.status !== 200 || !r.body?.data) throw new PanError(r.status >= 400 ? "permanent" : "transient", text);
  return r.body.data;
}
/** Typed refusals arrive as a normal answer. */
export function mutationResult(e: Env, p: any): any {
  if (p?.__typename === "LimitReachedError") {
    const t = e.now(), midnight = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1));
    throw new PanError("rate", `Buffer: ${p.message ?? "limit reached"}`, midnight);
  }
  if (typeof p?.message === "string") throw new PanError("permanent", `Buffer: ${p.message}`);
  return p;
}
