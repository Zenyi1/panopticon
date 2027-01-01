import { useCallback, useEffect, useRef, useState } from "react";
import type { Platform, VideoStatus } from "../../../../packages/core/src/types.ts";

// ------------------------------------------------------------- server
export async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, method === "GET" ? undefined : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  } catch { throw new Error("The dashboard server is not answering. Is Panopticon still running?"); }
  // Only a hosted copy answers 401. The place inside the app stays behind the #.
  if (res.status === 401) { location.replace(`/login${location.hash}`); throw new Error("You are logged out"); }
  const json = await res.json().catch(() => null) as (T & { error?: string }) | null;
  if (!res.ok) throw new Error(json?.error ?? `The server answered ${res.status}`);
  return json as T;
}

const listeners = new Set<() => void>();
/** Call after a change: everything on screen reads again. */
export const refresh = () => listeners.forEach((f) => f());

/** Reads now, every `ms` while the page is visible, and after every change. Keeps showing the last answer meanwhile. */
export function useData<T>(path: string | null, ms = 15_000) {
  const [state, set] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  const latest = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const n = ++latest.current;
    try { const data = await call<T>("GET", path); if (n === latest.current) set({ path, data, error: null }); }
    catch (e) { if (n === latest.current) set((s) => ({ path, data: s.path === path ? s.data : null, error: (e as Error).message })); }
  }, [path]);
  useEffect(() => {
    void load();
    const onShow = () => { if (!document.hidden) void load(); };
    const t = setInterval(onShow, ms);
    listeners.add(load); document.addEventListener("visibilitychange", onShow);
    return () => { latest.current++; clearInterval(t); listeners.delete(load); document.removeEventListener("visibilitychange", onShow); };
  }, [load, ms]);
  return { data: state.data, error: state.error, stale: state.path !== path };
}

// ------------------------------------------------------------- toasts
export interface ToastOptions { bad?: boolean; undo?: () => void }
type Show = (text: string, o: ToastOptions) => void;
let show: Show = () => {};
/** The page hands over Astryx's toast function, so that code outside components can report too. */
export const bindToast = (f: Show) => { show = f; };
export const toast = (text: string, o: ToastOptions = {}) => show(text, o);

/** Runs a change, reports failure, refreshes the screen. Returns undefined when it failed. */
export async function act<T = unknown>(method: string, path: string, body?: unknown, done?: string): Promise<T | undefined> {
  try { const r = await call<T>(method, path, body); if (done) toast(done); refresh(); return r ?? ({} as T); }
  catch (e) { toast((e as Error).message, { bad: true }); refresh(); return undefined; }
}
export async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`); }
  catch { toast("The browser did not allow copying", { bad: true }); }
}

// ------------------------------------------------------------- theme
export type Mode = "system" | "light" | "dark";
export const readMode = (): Mode => { try { const t = localStorage.getItem("theme"); return t === "light" || t === "dark" ? t : "system"; } catch { return "system"; } };

// ------------------------------------------------------------- routes
export function useRoute() {
  const read = () => location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
  const [r, set] = useState(read);
  useEffect(() => { const f = () => { set(read()); }; addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  return r;
}

// ------------------------------------------------------------- words
const pad = (n: number) => String(n).padStart(2, "0");
export const clock = (iso: string | number) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const dayStart = (t: number | string) => new Date(t).setHours(0, 0, 0, 0);
export const dayDiff = (iso: string | number, from = Date.now()) => Math.round((dayStart(iso) - dayStart(from)) / 86_400_000);
export function dayName(iso: string | number) {
  const n = dayDiff(iso), d = new Date(iso);
  if (n === 0) return "today";
  if (n === 1) return "tomorrow";
  if (n === -1) return "yesterday";
  return n > 1 && n < 7 ? d.toLocaleDateString("en-GB", { weekday: "short" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}
export const when = (iso: string | number) => `${dayName(iso)} ${clock(iso)}`;
/** The name of this computer's time zone. Every time on screen is in it. */
export const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function until(iso: string, from = Date.now()) {
  const m = Math.round((Date.parse(iso) - from) / 60_000);
  if (m <= 0) return "now";
  if (m < 60) return `in ${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `in ${h} h${h < 10 && m % 60 ? ` ${m % 60}` : ""}` : `in ${Math.round(h / 24)} d`;
}
export function ago(iso: string) {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
}
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export function num(n: number) {
  if (Math.abs(n) < 10_000) return Math.round(n).toLocaleString("en-US");
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const words = (slug: string) => cap(slug.replaceAll("-", " "));
export const PLATFORM: Record<Platform, { name: string; short: string }> = {
  youtube: { name: "YouTube", short: "YT" }, tiktok: { name: "TikTok", short: "TT" }, instagram: { name: "Instagram", short: "IG" },
};
export const STAGE: Record<VideoStatus, string> = {
  scripting: "Writing script", voicing: "Recording voice", rendering: "Animating", checking: "Checking", review: "Needs your review", ready: "Ready",
  scheduled: "Scheduled", published: "Posted", failed: "Failed", rejected: "Stopped",
};
