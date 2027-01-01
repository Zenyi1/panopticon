import { createReadStream, realpathSync, statSync } from "node:fs";
import { extname, sep } from "node:path";
import { Readable } from "node:stream";
import { dataDir } from "@pan/core";

const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".webm": "video/webm", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2",
};
export const MEDIA = [".mp4", ".webm", ".png", ".jpg", ".jpeg", ".webp"];

/** The real path when the file is inside `root` and has an allowed type, otherwise null. Follows links before checking. */
export function inside(root: string, path: string | null | undefined, exts: string[]): string | null {
  if (!path) return null;
  try {
    const real = realpathSync(path), base = realpathSync(root);
    return real.startsWith(base + sep) && exts.includes(extname(real).toLowerCase()) && statSync(real).isFile() ? real : null;
  } catch { return null; }
}
export const mediaFile = (path: string | null | undefined) => inside(dataDir(), path, MEDIA);

export function sendFile(req: Request, path: string, headers: Record<string, string> = {}): Response {
  const size = statSync(path).size;
  const h: Record<string, string> = { "Content-Type": TYPES[extname(path).toLowerCase()] ?? "application/octet-stream", "Accept-Ranges": "bytes", ...headers };
  const range = req.headers.get("range");
  let start = 0, end = size - 1, status = 200;
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    else start = Math.max(0, size - Number(m[2]));
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    status = 206; h["Content-Range"] = `bytes ${start}-${end}/${size}`;
  }
  h["Content-Length"] = String(size ? end - start + 1 : 0);
  if (req.method === "HEAD" || !size) return new Response(null, { status, headers: h });
  return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, { status, headers: h });
}
