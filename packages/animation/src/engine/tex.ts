import { font, saved, type G } from "./canvas.ts";
import { clamp } from "./math.ts";

/** A small typesetter for the LaTeX subset that short explainers need. */
const SYM: Record<string, string> = { cdot: "⋅", times: "×", div: "÷", pm: "±", mp: "∓", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", infty: "∞", to: "→", rightarrow: "→", Rightarrow: "⇒", implies: "⇒", iff: "⇔", in: "∈", notin: "∉", subset: "⊂", cup: "∪", cap: "∩", forall: "∀", exists: "∃", ldots: "…", dots: "…", cdots: "⋯", circ: "∘", degree: "°", angle: "∠", triangle: "△", square: "□", perp: "⊥", parallel: "∥", mid: "|", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", quad: "  ", ",": " ", ";": " ", " ": " ", "%": "%", "{": "{", "}": "}", "$": "$", "#": "#",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", eta: "η", zeta: "ζ", kappa: "κ", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω" };
const WORDS = new Set(["sin", "cos", "tan", "log", "ln", "exp", "lim", "max", "min", "gcd", "mod"]);
const COLORS = ["chalk", "yellow", "coral", "blue", "green", "pink", "dim"];
type N = { k: "ch"; s: string; f: string; sp?: number; big?: boolean } | { k: "row"; c: N[] } | { k: "frac"; a: N; b: N; bar: boolean } | { k: "sqrt"; a: N } | { k: "over"; a: N } | { k: "sup"; b: N; up?: N; lo?: N } | { k: "col"; a: N; c: string };
export const parseTex = (src: string): N => {
  const t = src.match(/\\[a-zA-Z]+|\\.|[^\\]/gsu) ?? []; let i = 0;
  if (t.length > 240) throw new Error("too long");
  const arg = (): N => { while (t[i] === " ") i++; if (t[i] === "{") { i++; const r = row("}"); return r; } if (i >= t.length) throw new Error("something is missing at the end"); return atom(); };
  const raw = () => { while (t[i] === " ") i++; if (t[i++] !== "{") throw new Error("expected {"); let s = "", d = 1; while (i < t.length) { const c = t[i++]!; if (c === "{") d++; if (c === "}" && --d === 0) return s; s += c; } throw new Error("missing }"); };
  const row = (end?: string): N => { const c: N[] = []; for (;;) { if (i >= t.length) { if (end) throw new Error(`missing ${end}`); break; } if (t[i] === end) { i++; break; } if (t[i] === "}") throw new Error("unexpected }"); if (t[i] === " ") { i++; continue; } if (t[i] === "^" || t[i] === "_") { const up = t[i++] === "^", a = arg(), l = c.pop() ?? { k: "row", c: [] }; const s: Extract<N, { k: "sup" }> = l.k === "sup" ? l : { k: "sup", b: l }; if (up) s.up = a; else s.lo = a; c.push(s); continue; } c.push(atom()); } return { k: "row", c }; };
  const atom = (): N => {
    const c = t[i++]!;
    if (c === "{") return row("}");
    if (c.startsWith("\\")) {
      const n = c.slice(1);
      if (n === "frac" || n === "dfrac" || n === "tfrac") return { k: "frac", a: arg(), b: arg(), bar: true };
      if (n === "binom") { const r: N = { k: "frac", a: arg(), b: arg(), bar: false }; return { k: "row", c: [{ k: "ch", s: "(", f: "KSize" }, r, { k: "ch", s: ")", f: "KSize" }] }; }
      if (n === "sqrt") return { k: "sqrt", a: arg() };
      if (n === "overline" || n === "bar") return { k: "over", a: arg() };
      if (n === "text" || n === "mathrm" || n === "textbf") return { k: "ch", s: raw(), f: "Bric" };
      if (n === "color") { const col = raw(); if (!COLORS.includes(col)) throw new Error(`colour "${col}" is not one of ${COLORS.join(", ")}`); return { k: "col", c: col, a: arg() }; }
      if (n === "left" || n === "right") { const b = t[i++]; if (!b) throw new Error("bracket missing"); return b === "." ? { k: "row", c: [] } : { k: "ch", s: b.replace("\\", ""), f: "KSize" }; }
      if (WORDS.has(n)) return { k: "ch", s: n, f: "KMain", sp: 0.12 };
      const s = SYM[n]; if (s === undefined) throw new Error(`\\${n} is not supported`);
      if ("∑∏∫".includes(s)) return { k: "ch", s, f: "KSize", big: true };
      return { k: "ch", s, f: /[α-ωϕϵ]/u.test(s) ? "KMath" : "KMain", sp: "⋅×÷±≤≥≠≈≡→⇒⇔∈∉∪∩⊂".includes(s) ? 0.2 : 0 };
    }
    if (/[a-zA-Z]/.test(c)) return { k: "ch", s: c, f: "KMath" };
    if ("+=<>".includes(c)) return { k: "ch", s: c, f: "KMain", sp: 0.22 };
    if (c === "-") return { k: "ch", s: "−", f: "KMain", sp: 0.18 };
    if (c === "*") return { k: "ch", s: "⋅", f: "KMain", sp: 0.18 };
    if (c === "," ) return { k: "ch", s: ",", f: "KMain", sp: 0.06 };
    return { k: "ch", s: c, f: "KMain" };
  };
  return row();
};
/** A positioned glyph or rule; coordinates relative to the left baseline. */
export interface Glyph { s: string; f: string; x: number; y: number; size: number; w: number; color: string; rule?: { w: number; h: number } | { pts: [number, number][] } }
export interface Laid { glyphs: Glyph[]; w: number; up: number; down: number }
export const layTex = (g: G, src: string | N, size: number, color = "chalk"): Laid => {
  const n = typeof src === "string" ? parseTex(src) : src;
  const shift = (l: Laid, x: number, y: number) => l.glyphs.map((q) => ({ ...q, x: q.x + x, y: q.y + y }));
  switch (n.k) {
    case "ch": { const z = n.big ? size * 1.1 : size; g.font = font(n.f, z); const w = g.measureText(n.s).width, sp = (n.sp ?? 0) * size, big = n.f === "KSize"; return { glyphs: n.s.trim() ? [{ s: n.s, f: n.f, x: sp, y: big ? size * 0.05 : 0, size: z, w, color }] : [], w: w + sp * 2, up: size * (big ? 1.15 : 0.74), down: size * (big ? 0.62 : 0.22) }; }
    case "row": { const o: Laid = { glyphs: [], w: 0, up: size * 0.6, down: size * 0.1 }; n.c.forEach((c, i) => { let l = layTex(g, c, size, color); if (i === 0 && c.k === "ch" && c.s === "−") l = { ...l, w: l.w - size * 0.2, glyphs: l.glyphs.map((q) => ({ ...q, x: q.x - size * 0.1 })) }; o.glyphs.push(...shift(l, o.w, 0)); o.w += l.w; o.up = Math.max(o.up, l.up); o.down = Math.max(o.down, l.down); }); return o; }
    case "col": return layTex(g, n.a, size, n.c);
    case "sup": { const b = layTex(g, n.b, size, color), lim = n.b.k === "ch" && n.b.big && n.b.s !== "∫" || n.b.k === "ch" && n.b.s === "lim", z = size * 0.64, u = n.up && layTex(g, n.up, z, color), d = n.lo && layTex(g, n.lo, z, color);
      if (lim) { const w = Math.max(b.w, u?.w ?? 0, d?.w ?? 0), G2 = [...shift(b, (w - b.w) / 2, 0)]; let up = b.up, down = b.down; if (u) { G2.push(...shift(u, (w - u.w) / 2, -b.up - u.down - size * 0.08)); up += u.up + u.down + size * 0.1; } if (d) { G2.push(...shift(d, (w - d.w) / 2, b.down + d.up + size * 0.06)); down += d.up + d.down + size * 0.1; } return { glyphs: G2, w: w + size * 0.1, up, down }; }
      const rise = Math.max(size * 0.38, b.up - z * 0.42), drop = Math.max(size * 0.2, b.down - size * 0.02); return { glyphs: [...b.glyphs, ...(u ? shift(u, b.w + size * (n.b.k === "ch" && n.b.s === "∫" ? 0.16 : 0.03), -rise) : []), ...(d ? shift(d, b.w, drop) : [])], w: b.w + Math.max(u ? u.w + size * 0.05 : 0, d?.w ?? 0), up: Math.max(b.up, u ? rise + u.up : 0), down: Math.max(b.down, d ? drop + d.down : 0) }; }
    case "frac": { const z = size * 0.82, a = layTex(g, n.a, z, color), b = layTex(g, n.b, z, color), w = Math.max(a.w, b.w) + size * 0.24, ax = -size * 0.26; return { glyphs: [...shift(a, (w - a.w) / 2, ax - a.down - size * 0.13), ...(n.bar ? [{ s: "", f: "", x: size * 0.04, y: ax, size, w: w - size * 0.08, color, rule: { w: w - size * 0.08, h: size * 0.055 } }] : []), ...shift(b, (w - b.w) / 2, ax + b.up + size * 0.13)], w, up: -ax + a.up + a.down + size * 0.15, down: ax + b.up + b.down + size * 0.15 }; }
    case "sqrt": { const a = layTex(g, n.a, size, color), x = size * 0.58, top = -a.up - size * 0.12, bot = a.down * 0.8; return { glyphs: [{ s: "", f: "", x: 0, y: 0, size, w: x + a.w, color, rule: { pts: [[size * 0.04, -size * 0.2], [size * 0.16, -size * 0.28], [size * 0.32, bot], [size * 0.5, top], [x + a.w + size * 0.06, top]] } }, ...shift(a, x, 0)], w: x + a.w + size * 0.12, up: -top + size * 0.06, down: Math.max(a.down, bot) }; }
    case "over": { const a = layTex(g, n.a, size, color); return { glyphs: [...a.glyphs, { s: "", f: "", x: 0, y: -a.up - size * 0.02, size, w: a.w, color, rule: { w: a.w, h: size * 0.05 } }], w: a.w, up: a.up + size * 0.12, down: a.down }; }
  }
};
/** Draw one glyph as if written: outline first, then filled. q = 0..1 */
export const drawGlyph = (g: G, q: Glyph, x: number, y: number, color: string, p: number) => {
  if (p <= 0) return;
  saved(g, () => {
    if (q.rule) { g.strokeStyle = g.fillStyle = color; if ("pts" in q.rule) { g.lineWidth = q.size * 0.07; g.lineJoin = "round"; const L = q.rule.pts.slice(1).reduce((s, v, i) => s + Math.hypot(v[0] - (q.rule as any).pts[i][0], v[1] - (q.rule as any).pts[i][1]), 0); if (p < 1) g.setLineDash([L * p, L]); g.beginPath(); q.rule.pts.forEach(([a, b], i) => (i ? g.lineTo(x + a, y + b) : g.moveTo(x + a, y + b))); g.stroke(); } else g.fillRect(x, y - q.rule.h / 2, q.rule.w * p, q.rule.h); return; }
    g.font = font(q.f, q.size);
    if (p < 1) { const L = q.size * 3.2; g.strokeStyle = color; g.lineWidth = Math.max(1.6, q.size * 0.03); g.setLineDash([L * clamp(p * 1.3), L * 2]); g.strokeText(q.s, x, y); g.globalAlpha *= clamp(p * 2 - 1); }
    g.fillStyle = color; g.fillText(q.s, x, y);
    if (p >= 1) { g.strokeStyle = color; g.lineJoin = "round"; g.lineWidth = q.size * 0.022; g.strokeText(q.s, x, y); } // thin maths faces need weight on a phone
  });
};
