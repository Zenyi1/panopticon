import { PanError } from "./errors.ts";
import { call, retryAt, type Call, type Env, type Reply } from "./http.ts";
import { readSecrets } from "./secrets.ts";

export const GRAPH_VERSION = "v27.0";
export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const META_SCOPES = ["instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_insights", "pages_show_list", "pages_read_engagement"];

export function metaError(e: Env, r: Reply): PanError {
  const err = r.body?.error ?? {}, code = Number(err.code), sub = Number(err.error_subcode);
  const text = `Instagram: ${String(err.error_user_msg ?? err.message ?? r.body?.debug_info?.message ?? `answered ${r.status}`)} (${err.code ?? r.status})`;
  if (r.status === 429 || [4, 17, 32, 613].includes(code) || sub === 2207042) return new PanError("rate", text, retryAt(e, r, 60), String(code));
  if (code === 190 || code === 102 || code === 10 || (code >= 200 && code < 300) || r.status === 401) return new PanError("auth", `${text}. Connect Instagram again.`, null, String(code));
  // 9007: the video is not ready yet.
  if (err.is_transient === true || code === 1 || code === 2 || code === 9007 || r.status >= 500) return new PanError("transient", text, null, String(code));
  return new PanError("permanent", text, null, String(code));
}
export async function graph(e: Env, token: string, path: string, c: Call = {}): Promise<any> {
  const r = await call(e, path.startsWith("https://") ? path : `${GRAPH}/${path}`, { ...c, headers: { Authorization: `Bearer ${token}`, ...c.headers } });
  if (r.status >= 200 && r.status < 300 && !r.body?.error) return r.body;
  throw metaError(e, r);
}
export function pageToken(accountId: string): string {
  const t = readSecrets().tokens[accountId];
  if (!t) throw new PanError("auth", "Instagram is not connected.");
  return t.access;
}
