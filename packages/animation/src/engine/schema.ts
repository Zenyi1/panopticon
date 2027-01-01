import { z } from "zod";
import { clamp, EASES } from "./math.ts";
import { parseSvgPath } from "./paths.ts";

/** How a parameter is written in the guide the script writer reads. */
const SIG = new WeakMap<object, string>();
const NAMED = new WeakMap<object, string>();
export const sig = <T extends z.ZodType>(s: T, text: string): T => { SIG.set(s, text); return s; };
/** Give a shape a name so guides print it once. */
export const named = <T extends z.ZodType>(name: string, s: T): T => { NAMED.set(s, name); return s; };

const plain = (s: any): any => (s.def.type === "default" ? plain(s.def.innerType) : s);
export const FRAMES = ["wide", "medium", "close", "extreme", "low", "high"] as const;
/** Several pictures inside one beat. Each entry changes only what it names; everything else carries on. */
export const shotList = (shape: z.ZodRawShape, transitions: readonly [string, ...string[]]) => list(named("Cut", sig(z.strictObject({
  at: AtSchema, transition: one(transitions, "cut"), scene: z.strictObject({ template: z.string(), params: z.record(z.string(), z.unknown()).default({}) }).optional(),
  ...Object.fromEntries(Object.entries(shape).map(([k, s]) => [k, plain(s).def.type === "optional" ? s : plain(s).optional()])),
} as { at: typeof AtSchema; transition: ReturnType<typeof one>; scene: z.ZodOptional<z.ZodObject<{ template: z.ZodString; params: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodUnknown>> }>> }),
  `{ at: At, transition: ${transitions.join("|")}=cut, scene?: { template, params } (another template for this picture), and any of ${Object.keys(shape).join(", ")} to change; what is left out carries on. Numbers used as At in here are fractions of this picture }`)), 5);
const fmt = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
/** A number that is clamped into range instead of rejected. */
export const num = (min: number, max: number, def: number) =>
  sig(z.number().transform((v) => clamp(v, min, max)).default(def), `${min}..${max}=${def}`);
export const optNum = (min: number, max: number) => sig(z.number().transform((v) => clamp(v, min, max)).optional(), `${min}..${max}?`);
export const reqNum = (min: number, max: number) => sig(z.number().transform((v) => clamp(v, min, max)), `${min}..${max}`);
export const text = (max: number) => sig(z.string().trim().min(1, "must not be empty").max(max, `is too long: at most ${max} characters fit on screen`), `text(${max})`);
export const optText = (max: number) => sig(text(max).optional(), `text(${max})?`);
const tidy = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase().replace(/[\s_]+/g, "-") : v);
export const one = <const T extends readonly [string, ...string[]]>(vals: T, def?: T[number]) => {
  const e = z.preprocess(tidy, z.enum(vals));
  return sig(def === undefined ? e : (e.default(def as never) as unknown as typeof e), vals.join("|") + (def === undefined ? "" : `=${def}`));
};
export const optOne = <const T extends readonly [string, ...string[]]>(vals: T) => sig(z.preprocess(tidy, z.enum(vals)).optional(), vals.join("|") + "?");
export const flag = (def: boolean) => sig(z.boolean().default(def), `bool=${def}`);
export const list = <T extends z.ZodType>(s: T, max: number, min = 0) => {
  const a = z.array(s).max(max, `has too many entries: at most ${max}`).min(min, `needs at least ${min}`);
  const out = min ? a : a.default([] as never);
  return sig(out as unknown as typeof a, "\0list");
};
export const AtSchema = named("At", z.union([z.number().transform((v) => clamp(v)), z.string().min(1).max(80)]));
export const at = AtSchema;
export const optAt = sig(AtSchema.optional(), "At?");
export const easeOf = (def: (typeof EASES)[number]) => one(EASES, def);
export const svgPath = sig(z.string().min(3).max(1500, "is too long: at most 1500 characters").superRefine((d, c) => {
  try { parseSvgPath(d); } catch (e) { c.addIssue({ code: "custom", message: `is not usable SVG path data: ${(e as Error).message}` }); }
}), "svgPathData");
export const hex = sig(z.string().regex(/^#[0-9a-fA-F]{6}$/, "must be a colour like #aa3322").optional(), "#rrggbb?");

// ---------------------------------------------------------------- schema -> guide text
type Any = z.ZodType & { def: any };
const unwrap = (s: Any): Any => {
  for (;;) {
    const t = s.def.type;
    if (t === "optional" || t === "default" || t === "nullable" || t === "prefault") s = s.def.innerType;
    else if (t === "pipe") s = s.def.in.def.type === "transform" ? s.def.out : s.def.in;
    else if (t === "lazy") s = s.def.getter();
    else return s;
  }
};
export const describe = (s0: z.ZodType, shapes: Map<string, string>): string => {
  const s = s0 as Any;
  const nm = NAMED.get(s);
  if (nm) { if (!shapes.has(nm)) { shapes.set(nm, ""); shapes.set(nm, body(s, shapes)); } return nm; }
  return body(s, shapes);
};
const body = (s: Any, shapes: Map<string, string>): string => {
  const g = SIG.get(s);
  if (g && g !== "\0list") return g;
  switch (s.def.type) {
    case "optional": return describe(s.def.innerType, shapes) + "?";
    case "default": { const d = s.def.defaultValue; const i = describe(s.def.innerType, shapes); return Array.isArray(d) || (d && typeof d === "object") ? i + "?" : `${i}=${fmt(d)}`; }
    case "pipe": return describe(s.def.in.def.type === "transform" ? s.def.out : s.def.in, shapes);
    case "tuple": return `[${s.def.items.map((i: z.ZodType) => describe(i, shapes)).join(", ")}]`;
    case "record": return `{ [id]: ${describe(s.def.valueType, shapes)} }`;
    case "array": return `[${describe(s.def.element, shapes)}]`;
    case "object": return `{ ${Object.entries(s.def.shape as Record<string, z.ZodType>).map(([k, v]) => { const d = describe(v, shapes); return d.endsWith("?") ? `${k}?: ${d.slice(0, -1)}` : `${k}: ${d}`; }).join(", ")} }`;
    case "union": return (s.def.options as z.ZodType[]).map((o) => describe(o, shapes)).join("\n    | ");
    case "enum": return Object.values(s.def.entries).join("|");
    case "literal": return s.def.values.map((v: unknown) => JSON.stringify(v)).join("|");
    case "string": return "text"; case "number": return "number"; case "boolean": return "bool";
    default: return s.def.type;
  }
};

// ---------------------------------------------------------------- readable errors
const near = (a: string, opts: string[]) => {
  const d = (x: string, y: string) => {
    let row = Array.from({ length: y.length + 1 }, (_, i) => i);
    for (let i = 1; i <= x.length; i++) { const nx = [i]; for (let j = 1; j <= y.length; j++) nx[j] = Math.min(nx[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (x[i - 1] === y[j - 1] ? 0 : 1)); row = nx; }
    return row[y.length]!;
  };
  const best = opts.map((o) => [d(a, o), o] as const).sort((x, y) => x[0] - y[0])[0];
  return best && best[0] <= Math.max(2, a.length / 3) ? best[1] : null;
};
const at_ = (v: any, path: PropertyKey[]) => path.reduce((o: any, k) => (o == null ? undefined : o[k]), v);
const step = (s: Any, input: any, k: PropertyKey): Any | null => {
  s = unwrap(s);
  if (s.def.type === "array") return s.def.element;
  if (s.def.type === "object") return s.def.shape[k] ?? null;
  if (s.def.type === "union") {
    const disc = s.def.discriminator;
    for (const o of s.def.options as Any[]) { const u = unwrap(o); if (u.def.type === "object" && u.def.shape[k] && (!disc || (unwrap(u.def.shape[disc]).def.values ?? []).includes(input?.[disc]))) return u.def.shape[k]; }
  }
  return null;
};
export const pathStr = (p: PropertyKey[]) => p.map((k) => (typeof k === "number" ? `[${k}]` : `.${String(k)}`)).join("").replace(/^\./, "");
const allowedKeys = (schema: z.ZodType, input: unknown, path: PropertyKey[]): string[] => {
  let s: Any | null = schema as Any, v: any = input;
  for (const k of path) { s = s && step(s, v, k); v = v?.[k]; }
  if (!s) return [];
  s = unwrap(s);
  if (s.def.type === "union" && s.def.discriminator) s = (s.def.options as Any[]).map(unwrap).find((o) => unwrap(o.def.shape[s!.def.discriminator]).def.values?.includes(v?.[s!.def.discriminator])) ?? s;
  return s.def.type === "object" ? Object.keys(s.def.shape) : [];
};
export const explain = (schema: z.ZodType, input: unknown, issues: readonly z.core.$ZodIssue[]): string[] =>
  issues.flatMap((is): string[] => {
    const p = pathStr(is.path) || "params", got = at_(input, is.path), show = JSON.stringify(got)?.slice(0, 60);
    if (is.code === "unrecognized_keys") {
      const ok = allowedKeys(schema, input, is.path);
      return is.keys.map((k) => { const n = near(k, ok); return `${is.path.length ? p + "." : ""}${k} is not a parameter here${n ? `; did you mean "${n}"?` : ok.length ? `; allowed: ${ok.join(", ")}` : ""}`; });
    }
    if (is.code === "invalid_value") {
      const v = is.values.map(String), n = typeof got === "string" ? near(got, v) : null;
      return [got === undefined ? `${p} is required: one of ${v.join(", ")}` : `${p}: ${show} is not one of ${v.join(", ")}${n ? `; did you mean "${n}"?` : ""}`];
    }
    if (is.code === "invalid_union") {
      const last = String(is.path[is.path.length - 1]);
      if (last === "at" || last.endsWith("At")) return [`${p} must be a number 0..1 (fraction of the shot) or words quoted from this beat's narration`];
      let s: Any | null = schema as Any, v: any = input;
      for (const k of is.path) { s = s && step(s, v, k); v = v?.[k]; }
      const u = s && unwrap(s), disc = (is as any).discriminator ?? u?.def.discriminator;
      if (!disc && u?.def.type !== "union") { // zod reports the discriminator key itself in the path
        let q: Any | null = schema as Any, w: any = input;
        for (const k of is.path.slice(0, -1)) { q = q && step(q, w, k); w = w?.[k]; }
        const uq = q && unwrap(q);
        if (uq?.def.discriminator) { const vals = (uq.def.options as Any[]).flatMap((o) => unwrap(unwrap(o).def.shape[uq.def.discriminator]).def.values ?? []).map(String); const n = typeof got === "string" ? near(got, vals) : null; return [`${p}: ${show ?? "missing"} is not one of ${vals.join(", ")}${n ? `; did you mean "${n}"?` : ""}`]; }
      }
      return [`${p}: ${show ?? "missing"} does not fit any allowed form`];
    }
    if (is.code === "invalid_type") return [got === undefined ? `${p} is required (${is.expected})` : `${p} must be ${is.expected === "array" ? "a list" : `a ${is.expected}`}, got ${show}`];
    return [`${p} ${is.message}`];
  });
