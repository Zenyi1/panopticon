/** Arithmetic for function graphs, e.g. "2*sin(k*x) + x^2/4". A small parser; nothing is ever evaluated as code. */
const FN: Record<string, (a: number) => number> = { sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sign: Math.sign, round: Math.round };
type Node = (x: number, k: number) => number;
export type Fn = (x: number, k?: number) => number;
export const parseExpr = (src: string): Fn => {
  const tok = src.replace(/\s+/g, "").match(/\d+\.?\d*|\.\d+|[a-z]+|[-+*/^()]/gi) ?? [];
  if (tok.join("") !== src.replace(/\s+/g, "")) throw new Error("only numbers, x, k, pi, e, + - * / ^ ( ) and sin cos tan exp ln log sqrt abs floor are understood");
  if (tok.length > 80) throw new Error("expression is too long");
  let i = 0;
  const sum = (): Node => { let a = prod(); while (tok[i] === "+" || tok[i] === "-") { const o = tok[i++], l = a, r = prod(); a = o === "+" ? (x, k) => l(x, k) + r(x, k) : (x, k) => l(x, k) - r(x, k); } return a; };
  const prod = (): Node => { let a = unary(); for (;;) { const t = tok[i]; if (t === "*" || t === "/") { i++; const l = a, r = unary(); a = t === "*" ? (x, k) => l(x, k) * r(x, k) : (x, k) => l(x, k) / r(x, k); } else if (t !== undefined && /^[\d.a-z(]/i.test(t)) { const l = a, r = pow(); a = (x, k) => l(x, k) * r(x, k); } else return a; } };
  const unary = (): Node => { if (tok[i] === "-") { i++; const a = unary(); return (x, k) => -a(x, k); } if (tok[i] === "+") i++; return pow(); };
  const pow = (): Node => { const a = atom(); if (tok[i] === "^") { i++; const b = unary(); return (x, k) => a(x, k) ** b(x, k); } return a; };
  const atom = (): Node => {
    const t = tok[i++]; if (t === undefined) throw new Error("expression ends too early");
    if (/^[\d.]/.test(t)) { const v = Number(t); return () => v; }
    if (t === "(") { const a = sum(); if (tok[i++] !== ")") throw new Error("missing )"); return a; }
    const n = t.toLowerCase(); if (n === "x" || n === "t") return (x) => x; if (n === "k") return (_x, k) => k; if (n === "pi") return () => Math.PI; if (n === "e") return () => Math.E;
    if (Object.hasOwn(FN, n)) { if (tok[i++] !== "(") throw new Error(`${n} needs brackets`); const a = sum(); if (tok[i++] !== ")") throw new Error("missing )"); const f = FN[n]!; return (x, k) => f(a(x, k)); }
    throw new Error(`"${t}" is not understood`);
  };
  const f = sum(); if (i < tok.length) throw new Error(`unexpected "${tok[i]}"`);
  return (x, k = 1) => f(x, k);
};
