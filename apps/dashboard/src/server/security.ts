import { isIP } from "node:net";
import type { MiddlewareHandler } from "hono";

const SAFE = new Set(["GET", "HEAD"]);
/** Pages another site may open on a hosted copy: a plain link to it, and Google or Meta sending the browser back. */
const DOORS = new Set(["/", "/login", "/connect/return"]);
/** The one fixed style block Astryx adds while running (the slide of its menus). After an Astryx upgrade the browser console names the new hash. */
const ASTRYX_SLIDE_RULES = "'sha256-MnwGIBrRXVQHgpLhAt8k0XQB8sY3iNsE7GsoIbc1iaw='";

/** Set when this copy runs on a server behind a proxy that does TLS. Null means local: this computer only, no login. */
export interface Hosted { origin: string; host: string; bind: string }
export function hostedFrom(env: NodeJS.ProcessEnv = process.env): Hosted | null {
  const raw = env.PAN_PUBLIC_URL?.trim();
  if (!raw) return null;
  const u = URL.canParse(raw) ? new URL(raw) : null;
  if (!u || u.protocol !== "https:" || u.username || u.password || u.pathname !== "/" || /[?#]/.test(raw)) throw new Error("PAN_PUBLIC_URL must be an https address without a path, such as https://pan.example.com");
  const bind = env.PAN_BIND?.trim() || "127.0.0.1";
  if (!isIP(bind)) throw new Error("PAN_BIND must be an IP address, such as 127.0.0.1 or 0.0.0.0");
  return { origin: u.origin, host: u.host, bind };
}

/**
 * Locally the server only listens on this computer, but any website open in the browser can still send requests to it.
 * - Host must be ours: stops DNS rebinding.
 * - A change needs our own Origin and a JSON body: stops cross-site requests.
 * - Reads marked cross-site by the browser are refused, except opening the page itself.
 * Hosted, the same holds for the public address, and another site may only open the few pages in DOORS.
 */
export function guard(port: () => number, hosted: Hosted | null = null): MiddlewareHandler {
  return async (c, next) => {
    const hosts = hosted ? [hosted.host] : [`127.0.0.1:${port()}`, `localhost:${port()}`];
    const host = (c.req.header("host") ?? "").toLowerCase();
    if (!hosts.includes(host)) return c.json({ error: "Unexpected host" }, 403);
    if (!SAFE.has(c.req.method)) {
      if (c.req.header("origin") !== (hosted ? hosted.origin : `http://${host}`)) return c.json({ error: "Cross-origin request refused" }, 403);
      if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return c.json({ error: "Send JSON" }, 415);
    } else {
      const site = c.req.header("sec-fetch-site"), other = site === "cross-site" || site === "same-site";
      const page = hosted ? DOORS.has(c.req.path) && c.req.header("sec-fetch-mode") === "navigate" && c.req.header("sec-fetch-dest") === "document" : !c.req.path.startsWith("/api/");
      if (other && !page) return c.json({ error: "Cross-origin request refused" }, 403);
    }
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    c.header("Content-Security-Policy", `default-src 'self'; style-src 'self' ${ASTRYX_SLIDE_RULES}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    if (hosted) c.header("Strict-Transport-Security", "max-age=31536000");
    if (c.req.path.startsWith("/api/") && !c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  };
}
