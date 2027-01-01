import type { MiddlewareHandler } from "hono";

const SAFE = new Set(["GET", "HEAD"]);
/** The one fixed style block Astryx adds while running (the slide of its menus). After an Astryx upgrade the browser console names the new hash. */
const ASTRYX_SLIDE_RULES = "'sha256-MnwGIBrRXVQHgpLhAt8k0XQB8sY3iNsE7GsoIbc1iaw='";

/**
 * The server only listens on this computer, but any website open in the browser can still send requests to it.
 * - Host must be ours: stops DNS rebinding.
 * - A change needs our own Origin and a JSON body: stops cross-site requests.
 * - Reads marked cross-site by the browser are refused, except opening the page itself.
 */
export function guard(port: () => number): MiddlewareHandler {
  return async (c, next) => {
    const hosts = [`127.0.0.1:${port()}`, `localhost:${port()}`];
    const host = (c.req.header("host") ?? "").toLowerCase();
    if (!hosts.includes(host)) return c.json({ error: "Unexpected host" }, 403);
    if (!SAFE.has(c.req.method)) {
      if (c.req.header("origin") !== `http://${host}`) return c.json({ error: "Cross-origin request refused" }, 403);
      if (!/^application\/json\b/i.test(c.req.header("content-type") ?? "")) return c.json({ error: "Send JSON" }, 415);
    } else if (c.req.path.startsWith("/api/")) {
      const site = c.req.header("sec-fetch-site");
      if (site === "cross-site" || site === "same-site") return c.json({ error: "Cross-origin request refused" }, 403);
    }
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("Cross-Origin-Opener-Policy", "same-origin");
    c.header("Content-Security-Policy", `default-src 'self'; style-src 'self' ${ASTRYX_SLIDE_RULES}; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`);
    if (c.req.path.startsWith("/api/") && !c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store");
  };
}
