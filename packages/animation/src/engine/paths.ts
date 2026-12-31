import { TAU, lerp, clamp, type P } from "./math.ts";

export const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lengthOf = (p: P[]) => { let l = 0; for (let i = 1; i < p.length; i++) l += dist(p[i - 1]!, p[i]!); return l; };
export const ellipse = (cx: number, cy: number, rx: number, ry = rx, n = 40, from = 0, to = TAU): P[] =>
  Array.from({ length: n + 1 }, (_, i) => { const a = lerp(from, to, i / n); return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });
export const rect = (x: number, y: number, w: number, h: number): P[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
export const regular = (cx: number, cy: number, r: number, n: number, rot = -Math.PI / 2): P[] =>
  Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos(rot + (i / n) * TAU) * r, cy + Math.sin(rot + (i / n) * TAU) * r]);

/** Evenly spaced points along a polyline (keeps both ends). */
export const resample = (p: P[], step: number, max = 600): P[] => {
  const L = lengthOf(p);
  if (p.length < 2 || L === 0) return p;
  return sampleN(p, clamp(Math.ceil(L / step), 1, max) + 1);
};
export const sampleN = (p: P[], n: number): P[] => {
  const L = lengthOf(p), out: P[] = [];
  if (p.length === 0) return out;
  let i = 1, acc = 0;
  for (let k = 0; k < n; k++) {
    const d = (L * k) / Math.max(1, n - 1);
    while (i < p.length - 1 && acc + dist(p[i - 1]!, p[i]!) < d) { acc += dist(p[i - 1]!, p[i]!); i++; }
    const a = p[Math.min(i, p.length) - 1]!, b = p[Math.min(i, p.length - 1)]!, s = dist(a, b) || 1;
    const u = clamp((d - acc) / s);
    out.push([lerp(a[0], b[0], u), lerp(a[1], b[1], u)]);
  }
  return out;
};
/** The first `f` (0..1) of a polyline by length. */
export const partial = (p: P[], f: number): P[] => {
  if (f >= 1) return p;
  if (f <= 0 || p.length < 2) return [];
  const want = lengthOf(p) * f, out: P[] = [p[0]!];
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    const d = dist(p[i - 1]!, p[i]!);
    if (acc + d >= want) { const u = (want - acc) / (d || 1); out.push([lerp(p[i - 1]![0], p[i]![0], u), lerp(p[i - 1]![1], p[i]![1], u)]); return out; }
    acc += d; out.push(p[i]!);
  }
  return out;
};
/** Smooth curve through points (Catmull-Rom). */
export const spline = (pts: P[], closed = false, seg = 8): P[] => {
  const n = pts.length;
  if (n < 3) return pts;
  const at = (i: number) => (closed ? pts[((i % n) + n) % n]! : pts[clamp(i, 0, n - 1)]!);
  const out: P[] = [];
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    for (let k = 0; k < seg; k++) {
      const t = k / seg, t2 = t * t, t3 = t2 * t;
      const f = (j: 0 | 1) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3);
      out.push([f(0), f(1)]);
    }
  }
  out.push(closed ? out[0]! : pts[n - 1]!);
  return out;
};
/** Morph between two outlines of any vertex count. Closed shapes are aligned to minimise travel. */
export const morph = (a: P[], b: P[], t: number, n = 160): P[] => {
  const A = sampleN(a, n); let B = sampleN(b, n);
  const closed = (q: P[]) => q.length > 2 && dist(q[0]!, q[q.length - 1]!) < 1;
  if (closed(a) && closed(b)) {
    const area = (q: P[]) => q.reduce((s, p, i) => { const r = q[(i + 1) % q.length]!; return s + p[0] * r[1] - r[0] * p[1]; }, 0);
    if (area(A) * area(B) < 0) B = [...B].reverse();
    const c = (q: P[]): P => [q.reduce((s, p) => s + p[0], 0) / n, q.reduce((s, p) => s + p[1], 0) / n];
    const ca = c(A), cb = c(B);
    let best = 0, bs = Infinity;
    for (let o = 0; o < n - 1; o += 2) {
      let s = 0;
      for (let i = 0; i < n; i += 8) { const p = A[i]!, q = B[(i + o) % (n - 1)]!; s += (p[0] - ca[0] - q[0] + cb[0]) ** 2 + (p[1] - ca[1] - q[1] + cb[1]) ** 2; }
      if (s < bs) { bs = s; best = o; }
    }
    B = Array.from({ length: n }, (_, i) => B[(i + best) % (n - 1)]!);
  }
  return A.map((p, i) => [lerp(p[0], B[i]![0], t), lerp(p[1], B[i]![1], t)]);
};
export const bounds = (ps: P[][]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ps) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
};

export const MAX_PATH_POINTS = 4000;
/** Parse SVG path data into polylines. Pure number crunching: nothing in the string is ever executed. Throws a readable error. */
export const parseSvgPath = (d: string): P[][] => {
  const tok = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: P[][] = [];
  let cur: P[] = [], x = 0, y = 0, sx = 0, sy = 0, cmd = "", px = 0, py = 0, prev = "", i = 0, count = 0;
  const N = () => { const v = Number(tok[i++]); if (!Number.isFinite(v)) throw new Error(`expected a number after "${cmd}"`); return clamp(v, -1e4, 1e4); };
  const add = (a: number, b: number) => { if (++count > MAX_PATH_POINTS) throw new Error("path is too complicated"); cur.push([a, b]); x = a; y = b; };
  const cubic = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    const x0 = x, y0 = y, n = 14;
    for (let k = 1; k <= n; k++) { const t = k / n, u = 1 - t; add(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3); }
  };
  while (i < tok.length) {
    if (/[a-zA-Z]/.test(tok[i]!)) cmd = tok[i++]!;
    else if (!cmd) throw new Error("must start with M");
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C !== "M" && !cur.length && C !== "Z") { cur = [[x, y]]; }
    if (C === "M") { if (cur.length > 1) out.push(cur); cur = []; const a = N() + ox, b = N() + oy; add(a, b); sx = x; sy = y; cmd = rel ? "l" : "L"; }
    else if (C === "L") { const a = N() + ox, b = N() + oy; add(a, b); }
    else if (C === "H") add(N() + ox, y);
    else if (C === "V") add(x, N() + oy);
    else if (C === "C" || C === "S") {
      let x1: number, y1: number;
      if (C === "C") { x1 = N() + ox; y1 = N() + oy; } else if ("CS".includes(prev)) { x1 = 2 * x - px; y1 = 2 * y - py; } else { x1 = x; y1 = y; }
      const x2 = N() + ox, y2 = N() + oy, x3 = N() + ox, y3 = N() + oy;
      px = x2; py = y2; cubic(x1, y1, x2, y2, x3, y3);
    } else if (C === "Q" || C === "T") {
      let qx: number, qy: number;
      if (C === "Q") { qx = N() + ox; qy = N() + oy; } else if ("QT".includes(prev)) { qx = 2 * x - px; qy = 2 * y - py; } else { qx = x; qy = y; }
      const ex = N() + ox, ey = N() + oy; px = qx; py = qy;
      cubic(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), ex + (2 / 3) * (qx - ex), ey + (2 / 3) * (qy - ey), ex, ey);
    } else if (C === "A") {
      let rx = Math.abs(N()), ry = Math.abs(N()); const phi = (N() * Math.PI) / 180, la = N(), sw = N(), ex = N() + ox, ey = N() + oy;
      if (rx && ry && (ex !== x || ey !== y)) {
        const c = Math.cos(phi), s = Math.sin(phi), dx = (x - ex) / 2, dy = (y - ey) / 2, a = c * dx + s * dy, b = -s * dx + c * dy;
        const L = (a * a) / (rx * rx) + (b * b) / (ry * ry); if (L > 1) { rx *= Math.sqrt(L); ry *= Math.sqrt(L); }
        const k = (la !== 0) === (sw !== 0) ? -1 : 1;
        const m = k * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * b * b - ry * ry * a * a) / (rx * rx * b * b + ry * ry * a * a)));
        const cxp = (m * rx * b) / ry, cyp = (-m * ry * a) / rx, cx = c * cxp - s * cyp + (x + ex) / 2, cy = s * cxp + c * cyp + (y + ey) / 2;
        const t1 = Math.atan2((b - cyp) / ry, (a - cxp) / rx), t2 = Math.atan2((-b - cyp) / ry, (-a - cxp) / rx);
        let dt = t2 - t1; if (sw && dt < 0) dt += TAU; if (!sw && dt > 0) dt -= TAU;
        const n = Math.max(4, Math.ceil(Math.abs(dt) / 0.18));
        for (let q = 1; q <= n; q++) { const t = t1 + (dt * q) / n; add(cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c); }
      } else add(ex, ey);
    } else if (C === "Z") { if (cur.length) { add(sx, sy); out.push(cur); cur = []; } x = sx; y = sy; if (i < tok.length && !/[a-zA-Z]/.test(tok[i]!)) throw new Error("numbers after Z"); }
    else throw new Error(`unknown path command "${cmd}"`);
    prev = C;
  }
  if (cur.length > 1) out.push(cur);
  if (!out.length) throw new Error("path draws nothing");
  return out;
};
