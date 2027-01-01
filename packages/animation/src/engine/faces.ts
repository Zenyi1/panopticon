import { onScreen, SAFE, type Cam, type Readable } from "./acting.ts";
import { H, W, X, Y } from "./canvas.ts";
import { clamp, lerp } from "./math.ts";

export interface Box { x0: number; x1: number; y0: number; y1: number }
/** A face in the world: its middle and size in pixels before the camera. `i` is the item it belongs to. */
export interface Face extends Readable { i: number }
export const shared = (a: Box, b: Box) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
/** Where a head drawn at (x, y) inside an item standing at `st` ends up, both in pixels. */
export const faceIn = (st: { x: number; y: number; flip: number; rot: number; clip: number; alpha: number }, h: number, head: { x: number; y: number; w: number; h: number }, pivot = 0.1) => {
  const a = (st.rot * Math.PI) / 180, x = head.x * st.flip, y = head.y + h * pivot, c = Math.cos(a), s = Math.sin(a);
  return { x: X(st.x) + x * c - y * s, y: Y(st.y) - h * pivot + st.clip * h * 1.12 + x * s + y * c, w: head.w * Math.abs(c) + head.h * Math.abs(s), h: head.h * Math.abs(c) + head.w * Math.abs(s), alpha: st.alpha * (1 - st.clip) };
};

const zoomFor = (z: number, depth: number) => 1 + (z - 1) / (0.35 + 0.65 * depth);
/** Pans a camera just far enough to bring a box inside the safe area; what it could not bring in is `out`. */
const panTo = (cam: Cam, f: Readable): { cam: Cam; out: number } => {
  const c = { ...cam };
  // start from where the lens really is, as it stops at the edge of the painted set
  const z = Math.max(1, 1 + (c.zoom - 1) * (0.35 + 0.65 * f.depth)), room = (span: number) => (span * 0.14 * z + (span * (z - 1)) / 2) * 0.96, hx = room(W) / (z * f.depth), hy = (room(H) * 0.8) / (z * f.depth);
  c.x = ((W / 2 + clamp(X(c.x) - W / 2, -hx, hx)) / W) * 100; c.y = ((Y(45) + clamp(Y(c.y) - Y(45), -hy, hy)) / H) * 100;
  const gap = () => { const b = onScreen(c, f); return { z: b.z, dx: b.x0 < SAFE.x0 ? SAFE.x0 - b.x0 : b.x1 > SAFE.x1 ? SAFE.x1 - b.x1 : 0, dy: b.y0 < SAFE.y0 ? SAFE.y0 - b.y0 : b.y1 > SAFE.y1 ? SAFE.y1 - b.y1 : 0 }; };
  const g = gap(); c.x -= ((g.dx / (g.z * f.depth)) / W) * 100; c.y -= ((g.dy / (g.z * f.depth)) / H) * 100; const r = gap();
  return { cam: c, out: Math.hypot(r.dx, r.dy) };
};
/** Pans, and if that is not enough pulls back, until a face is whole and clear of the captions. Leaves a camera alone that already shows it. */
export const keepFace = (cam: Cam, f: Readable, /** tallest it may be, as a part of the height: smaller when lettering needs room beside it */ most = 1): Cam => {
  const weight = clamp((f.alpha - 0.2) / 0.3) * clamp((Math.min(f.x, W - f.x) + W * 0.02) / (W * 0.08)); // somebody still outside the set is not looked for
  if (weight <= 0) return cam; const z = onScreen(cam, f).z, fit = Math.min((SAFE.x1 - SAFE.x0) / f.w, (SAFE.y1 - SAFE.y0) / f.h, (most * H) / Math.max(f.h, f.w * 0.8));
  let best = panTo({ ...cam, zoom: z > fit ? Math.max(1, zoomFor(fit, f.depth)) : cam.zoom }, f);
  if (best.out > 1) { let lo = 1, hi = best.cam.zoom; for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2, q = panTo({ ...cam, zoom: m }, f); if (q.out > 1) hi = m; else lo = m; } best = panTo({ ...cam, zoom: lo }, f); }
  return { ...cam, x: lerp(cam.x, best.cam.x, weight), y: lerp(cam.y, best.cam.y, weight), zoom: lerp(cam.zoom, best.cam.zoom, weight) };
};
/** How much of a face is outside the picture or under the captions, 0..1. */
export const faceLost = (cam: Cam, f: Readable) => { const b = onScreen(cam, f); return 1 - shared(b, { x0: 0, x1: W, y0: 0, y1: H * 0.655 }) / Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0)); };

/** One way of setting a piece of lettering: its size on screen, and how much we would rather not use it. */
export interface Setting { w: number; h: number; cost: number }
export interface Spot { x: number; y: number; k: number; /** part of the lettering that still covers something, 0..1 */ hit: number }
const AREA = { x0: W * 0.05, x1: W * 0.9, y0: H * 0.05, y1: H * 0.63 };
/** Finds lettering a place where it covers none of `avoid`: where it was asked for if that is free, else the nearest free spot, else smaller. */
export const freePlace = (x: number, y: number, settings: Setting[], avoid: Box[], o: { /** lettering that belongs to its place shrinks before it moves */ stay?: boolean; pad?: number; area?: Box; /** things whose edge should not run through the lettering: it goes wholly on them or clear of them */ edges?: Box[] } = {}): Spot => {
  const pad = o.pad ?? 14, area = o.area ?? AREA, hits = (q: Setting, cx: number, cy: number) => { const b = { x0: cx - q.w / 2 - pad, x1: cx + q.w / 2 + pad, y0: cy - q.h / 2 - pad, y1: cy + q.h / 2 + pad }; let m = 0; for (const a of avoid) m = Math.max(m, shared(a, b) / Math.max(1, Math.min((b.x1 - b.x0) * (b.y1 - b.y0), (a.x1 - a.x0) * (a.y1 - a.y0)))); return m; };
  const crossed = (q: Setting, cx: number, cy: number) => { const b = { x0: cx - q.w / 2 - 22, x1: cx + q.w / 2 + 22, y0: cy - q.h / 2 - 10, y1: cy + q.h / 2 + 10 }, size = Math.max(1, (q.w + 44) * (q.h + 20)); let n = 0; for (const e of o.edges ?? []) { const k = shared(e, b) / size; if (k > 0.01 && k < 0.99) n++; } return o.edges?.length ? (n / o.edges.length) * 900 : 0; };
  const first = hits(settings[0]!, x, y); if (first === 0 && !crossed(settings[0]!, x, y)) return { x, y, k: 0, hit: 0 };
  let best: Spot = { x, y, k: 0, hit: first }, score = Infinity;
  settings.forEach((q, k) => {
    const lo = [area.x0 + q.w / 2, area.y0 + q.h / 2], hi = [area.x1 - q.w / 2, area.y1 - q.h / 2], hx = clamp(x, Math.min(lo[0]!, hi[0]!), Math.max(lo[0]!, hi[0]!)), hy = clamp(y, Math.min(lo[1]!, hi[1]!), Math.max(lo[1]!, hi[1]!));
    const xs = [hx], ys = [hy]; for (let u = lo[0]!; u <= hi[0]!; u += W * 0.035) xs.push(u); for (let v = lo[1]!; v <= hi[1]!; v += H * 0.014) ys.push(v);
    for (const u of xs) for (const v of ys) { const hit = hits(q, u, v), s = (hit ? 1e5 + hit * 1e5 : 0) + q.cost * (first ? 1 : 3) + crossed(q, u, v) + Math.hypot(u - x, v - y) * (o.stay ? 4 : 1); if (s < score) { score = s; best = { x: u, y: v, k, hit }; } }
  });
  return best;
};
/** How tall a face may be in a picture with this much lettering and speech in it. */
export const roomFor = (pieces: number) => (pieces > 1 ? 0.2 : pieces ? 0.27 : 1);
/** The most pieces of lettering and speech up at the same time in a picture. */
export const upTogether = (c: { dur: number; cue(a: any): number }, words: { at: any; until?: any }[], items: { actions: any[] }[]) => {
  const all = [...words.map((w) => [c.cue(w.at), w.until === undefined ? c.dur + 9 : c.cue(w.until)]), ...items.flatMap((i) => i.actions).filter((a) => a.do === "say").map((a) => [c.cue(a.at), c.cue(a.at) + a.dur])].map(([a, b]) => [Math.max(0, a!), Math.min(c.dur, b!)] as const).filter(([a, b]) => b - a > 0.05);
  return Math.max(0, ...all.map(([a]) => all.filter(([x, y]) => x <= a + 0.05 && y > a + 0.05).length));
};
/** Lettering that would still cover this much of something is left out of the picture, and reported. */
export const TOO_MUCH = 0.03;
/** Moments to look at between two times, close enough together that nothing passes unseen. */
export const moments = (a: number, b: number, gap = 0.08): number[] => { const n = Math.max(1, Math.min(60, Math.ceil((b - a) / gap))); return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n); };

interface Signed { cam: Cam; readable: Readable[]; main?: Face }
const plans = new WeakMap<object, { dur: number; keep: number[]; hidden: Set<number> }>();
const PICTURE = { x0: 0, x1: W, y0: 0, y1: H * 0.655 };
const showing = (cam: Cam, r: Readable) => { const b = onScreen(cam, r); return shared(b, PICTURE) / Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0)); };
const bringIn = (cam: Cam, r: Readable): Cam => keepFace(cam, { ...r, alpha: Math.min(1, r.alpha * 2) });
/** Lettering on things in the set (signs, doors) is whole in every picture that shows it: the camera pans and pulls back for it, or, where that would lose the face the picture is about, the thing is shown without its lettering. Decided once per picture, so nothing blinks. */
export const holdSigns = <V extends Signed>(params: object, dur: number, raw: (t: number) => V, t: number): V & { hidden: Set<number> } => {
  const v = raw(t); if (!v.readable.length) return { ...v, hidden: new Set() };
  let plan = plans.get(params); if (plan?.dur !== dur) {
    const all = moments(0, dur, 0.1).map(raw), keep: number[] = [], hidden = new Set<number>(), shown = v.readable.map((_, k) => all.map((q) => ({ q, s: q.readable[k]!.alpha > 0.15 ? showing(q.cam, q.readable[k]!) : 0 })));
    const order = shown.map((l, k) => ({ k, sum: l.reduce((a, x) => a + x.s, 0) / l.length, cut: l.some((x) => x.s > 0.02 && x.s < 0.995) })).sort((a, b) => b.sum - a.sum);
    for (const { k, sum, cut } of order) {
      const held = (q: V, ks: number[]) => ks.reduce((cam, j) => bringIn(cam, q.readable[j]!), q.cam), cutNow = (ks: number[]) => all.some((q) => { const cam = held(q, ks), s = q.readable[k]!.alpha > 0.15 ? showing(cam, q.readable[k]!) : 0; return s > 0.02 && s < 0.995; });
      if (!cut && !keep.length) continue; if (!cutNow(keep)) { if (cut) continue; }
      const next = [...keep, k], fine = sum > 0.4 && all.every((q) => { const cam = held(q, next); return next.every((j) => q.readable[j]!.alpha < 0.3 || showing(cam, q.readable[j]!) > 0.98) && (!q.main || q.main.alpha < 0.5 || faceLost(cam, q.main) < Math.max(0.05, faceLost(q.cam, q.main) + 0.02)); });
      if (fine) keep.push(k); else if (cutNow(keep)) hidden.add(k);
    }
    plan = { dur, keep, hidden }; plans.set(params, plan);
  }
  return { ...v, cam: plan.keep.reduce((cam, k) => bringIn(cam, v.readable[k]!), v.cam), hidden: plan.hidden };
};
