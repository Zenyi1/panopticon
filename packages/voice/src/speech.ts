/**
 * Turns written narration into what should be said, word by word, so captions keep the text as written
 * ("$5", "x²", "1847") while the voice reads it properly.
 */
import { cardinal, number, ordinal, plural, year, looksLikeYear } from "./numbers.ts";

export interface SpokenWord { /** as written, for captions */ text: string; /** as spoken, may be several words */ say: string }

const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
const CURRENCY: Record<string, [string, string, string, string]> = {
  $: ["dollar", "dollars", "cent", "cents"], "£": ["pound", "pounds", "penny", "pence"], "€": ["euro", "euros", "cent", "cents"],
};
const MAGNITUDE = /^(hundred|thousand|million|billion|trillion)$/i;
const SHORT_MAG: Record<string, string> = { k: "thousand", K: "thousand", m: "million", M: "million", bn: "billion", B: "billion" };
const ABBR: Record<string, string> = {
  "mr.": "mister", "mrs.": "missus", "ms.": "miz", "dr.": "doctor", "prof.": "professor", "capt.": "captain", "gen.": "general", "lt.": "lieutenant",
  "col.": "colonel", "sgt.": "sergeant", "rev.": "reverend", "hon.": "honourable", "gov.": "governor", "sen.": "senator", "pres.": "president", "mt.": "mount", "ft.": "fort",
  "jr.": "junior", "sr.": "senior", "vs.": "versus", "vs": "versus", "etc.": "et cetera", "e.g.": "for example", "i.e.": "that is", "approx.": "approximately", "&": "and",
  "a.m.": "A M", "p.m.": "P M", "w/": "with",
};
const UNITS: Record<string, [string, string]> = {
  km: ["kilometre", "kilometres"], m: ["metre", "metres"], cm: ["centimetre", "centimetres"], mm: ["millimetre", "millimetres"], ft: ["foot", "feet"], in: ["inch", "inches"],
  kg: ["kilogram", "kilograms"], g: ["gram", "grams"], mg: ["milligram", "milligrams"], lb: ["pound", "pounds"], lbs: ["pound", "pounds"], oz: ["ounce", "ounces"],
  mph: ["mile per hour", "miles per hour"], "km/h": ["kilometre per hour", "kilometres per hour"], s: ["second", "seconds"], sec: ["second", "seconds"], ms: ["millisecond", "milliseconds"],
  min: ["minute", "minutes"], mins: ["minute", "minutes"], hr: ["hour", "hours"], hrs: ["hour", "hours"], ml: ["millilitre", "millilitres"], l: ["litre", "litres"],
  "°": ["degree", "degrees"], "°C": ["degree Celsius", "degrees Celsius"], "°F": ["degree Fahrenheit", "degrees Fahrenheit"], "%": ["percent", "percent"], "‰": ["per thousand", "per thousand"],
  "cm²": ["square centimetre", "square centimetres"], "m²": ["square metre", "square metres"], "km²": ["square kilometre", "square kilometres"], "cm³": ["cubic centimetre", "cubic centimetres"], "m³": ["cubic metre", "cubic metres"],
};
const SYMBOL: Record<string, string> = {
  "+": "plus", "=": "equals", "×": "times", "·": "times", "*": "times", "÷": "divided by", "/": "over", "−": "minus", "±": "plus or minus", "√": "the square root of", "∛": "the cube root of",
  "≈": "is approximately", "≠": "does not equal", "≤": "is at most", "≥": "is at least", "<": "is less than", ">": "is greater than", "≡": "is equivalent to", "∝": "is proportional to",
  "→": "goes to", "⇒": "implies", "∞": "infinity", "∑": "the sum of", "Σ": "the sum of", "∏": "the product of", "∫": "the integral of", "∆": "delta", "Δ": "delta", "∠": "angle", "△": "triangle", "∈": "is in", "∴": "therefore",
  "%": "percent", "°": "degrees", "!": "factorial", "|": "", "′": "prime", "…": "and so on", ",": ",",
  π: "pie", θ: "thayta", φ: "fie", ϕ: "fie", α: "alpha", β: "bayta", γ: "gamma", δ: "delta", ε: "epsilon", λ: "lambda", μ: "mew", σ: "sigma", τ: "tau", ω: "omega", "½": "one half", "¼": "one quarter", "¾": "three quarters", "⅓": "one third", "⅔": "two thirds",
};
const SUPER = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿˣ", SUPER_PLAIN = "0123456789+-nx";
const SUB = "₀₁₂₃₄₅₆₇₈₉ₙ", SUB_PLAIN = "0123456789n";
const MATHS = /[+=×·÷−±√∛≈≠≤≥<>≡∝→⇒∞∑Σ∏∫∆Δ∠△∈∴πθφϕαβγδελμστω½¼¾⅓⅔⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻ⁿˣ₀₁₂₃₄₅₆₇₈₉ₙ^]/;
const REGNAL = /^(Henry|George|Edward|Charles|James|William|Richard|Louis|Philip|Frederick|Francis|Ferdinand|Mary|Elizabeth|Alexander|Nicholas|Peter|Catherine|Leopold|Napoleon|Pope|Pius|John|Paul|Gregory|Clement|Innocent|Urban|Leo|Benedict|Otto|Wilhelm|Ivan|Ptolemy|Ramesses|Darius|Xerxes|Christian|Gustav|Carlos|Afonso|Joseph|Constantine|Justinian|Theodosius|Stephen|Boniface|Sixtus|Julius|Cosimo|Umberto|Haakon|Olaf|Robert|David|Malcolm|Harald|Mehmed|Murad|Selim|Suleiman)$/;
const COUNTED = /^(War|Chapter|Part|Volume|Act|Phase|Type|Apollo|Book|Mark|Stage|Level|Class|Super|Bowl|Gemini|Saturn|Episode)$/;

const roman = (s: string) => {
  if (!/^(X{0,3})(IX|IV|V?I{0,3})$/.test(s) || !s) return 0;
  const v: Record<string, number> = { I: 1, V: 5, X: 10 };
  return [...s].reduce((sum, c, i) => sum + (v[c]! < (v[s[i + 1] ?? ""] ?? 0) ? -v[c]! : v[c]!), 0);
};
/** A lone "a" would be read as the article. */
const letter = (c: string) => (/^a$/i.test(c) ? "ay" : c.toUpperCase());

const fraction = (a: string, b: string) => {
  const n = Number(a), d = Number(b);
  if (d === 2) return n === 1 ? "one half" : `${number(a, false)} halves`;
  if (d === 4) return n === 1 ? "one quarter" : `${number(a, false)} quarters`;
  if (n > 0 && n < d && d <= 100) return `${number(a, false)} ${n === 1 ? ordinal(b) : `${ordinal(b)}s`}`;
  return `${number(a, false)} over ${number(b, false)}`;
};
const power = (p: string) => (p === "2" ? "squared" : p === "3" ? "cubed" : `to the ${p.startsWith("-") ? "minus " : ""}${/^-?\d+$/.test(p) ? number(p.replace("-", ""), false) : [...p.replace("-", "")].map((c) => (/\d/.test(c) ? cardinal(c) : SYMBOL[c] ?? (/[a-z]/i.test(c) ? letter(c) : ""))).join(" ")}`);

/** Reads a formula such as "n(n+1)/2" or "x²" symbol by symbol. */
function maths(s: string): string {
  const out: string[] = [];
  const re = new RegExp(`${NUM}|\\^(?:\\{([^}]*)\\}|\\(([^)]*)\\)|(-?\\w+))|[${SUPER}]+|[${SUB}]+|[A-Za-z]+|[^\\s]`, "gu");
  let prev = "";
  for (const m of s.matchAll(re)) {
    const t = m[0], atStart = !prev || /[(=+×·÷/<>≤≥≈,−-]$/.test(prev);
    if (t.startsWith("^") && t.length > 1) out.push(power(m[1] ?? m[2] ?? m[3] ?? ""));
    else if (SUPER.includes(t[0]!)) out.push(power([...t].map((c) => SUPER_PLAIN[[...SUPER].indexOf(c)]).join("")));
    else if (SUB.includes(t[0]!)) out.push([...t].map((c) => { const p = SUB_PLAIN[[...SUB].indexOf(c)]!; return p === "n" ? "N" : cardinal(p); }).join(" "));
    else if (/^\d/.test(t)) out.push(number(t, false));
    else if (/^[A-Za-z]+$/.test(t)) out.push(t.length <= 3 && !/^(sin|cos|tan|log|and|or|the|is|to|of|per|mod)$/i.test(t) ? [...t].map(letter).join(" ") : ({ sin: "sine", cos: "cosine", tan: "tangent" } as Record<string, string>)[t.toLowerCase()] ?? t);
    else if (t === "-" || t === "–") out.push("minus");
    else if (t === "(") { if (!atStart) out.push(prev === ")" ? "times" : "times"); }
    else if (t === ")") { if (s.slice(m.index + 1).startsWith("/")) out.push(","); }
    else if (SYMBOL[t] !== undefined) out.push(SYMBOL[t]!);
    prev = t;
  }
  return out.filter(Boolean).join(" ").replaceAll(" ,", ",");
}

const isOperand = (t: string | undefined) => t !== undefined && (/^[(−-]?[\d√π(]/.test(t) || /^[a-z][²³ⁿ]?[,.)!?]?$/i.test(t) || MATHS.test(t));

function sayCore(core: string, prev: string | undefined, next: string | undefined): string {
  let m: RegExpExecArray | null;
  const nextIsNumber = next !== undefined && /^\d/.test(next);
  if (/^no\.$/i.test(core) && nextIsNumber) return "number";
  if (/^(c|ca)\.$/i.test(core) && nextIsNumber) return "around";
  if (/^st\.$/i.test(core)) return next && /^[A-Z]/.test(next) ? "saint" : "street";
  const ab = ABBR[core.toLowerCase()];
  if (ab) return ab;
  if (/^(BC|AD|BCE|CE|AM|PM|UK|US|USA|EU|TV|DNA|USSR|UFO|CEO|GPS|FBI|CIA)$/.test(core)) return [...core].map((c) => (c === "A" ? "ay" : c)).join(" ");
  if (UNITS[core] && prev && new RegExp(`^${NUM}$`).test(prev) && !["in", "m", "s", "g", "l"].includes(core)) return UNITS[core]![prev === "1" ? 0 : 1];
  if (["m", "g", "s", "l"].includes(core) && prev && /^\d+(\.\d+)?$/.test(prev) && !isMathsRow(next)) return UNITS[core]![prev === "1" ? 0 : 1];

  if ((m = /^([$£€])([\d,]+)(?:\.(\d+))?(k|K|m|M|bn|B)?$/.exec(core))) {
    const [one, many, cent, cents] = CURRENCY[m[1]!]!, whole = m[2]!, dec = m[3];
    if (m[4]) return `${number(whole + (dec ? `.${dec}` : ""), false)} ${SHORT_MAG[m[4]]} ${many}`;
    if (next && MAGNITUDE.test(next.replace(/\W+$/, ""))) return number(whole + (dec ? `.${dec}` : ""), false);
    const w = `${number(whole, false)} ${whole === "1" ? one : many}`;
    return dec && Number(dec) ? (dec.length === 2 ? `${w === `zero ${many}` ? "" : `${w} and `}${number(String(Number(dec)), false)} ${Number(dec) === 1 ? cent : cents}` : `${number(`${whole}.${dec}`, false)} ${many}`) : w;
  }
  if (MAGNITUDE.test(core) && prev && (m = /^([$£€])[\d,.]+$/.exec(prev))) return `${core} ${CURRENCY[m[1]!]![1]}`;
  if ((m = /^(\d)['′](?:(\d{1,2})["″]?)?$/.exec(core))) return `${number(m[1]!)} foot${m[2] ? ` ${number(m[2])}` : ""}`;
  if ((m = /^#(\d+)$/.exec(core))) return `number ${number(m[1]!, false)}`;
  if ((m = /^([\d,]+)(st|nd|rd|th)$/i.exec(core))) return ordinal(m[1]!.replaceAll(",", ""));
  if ((m = /^['’]?(\d{2}|\d{4})['’]?s$/.exec(core))) return plural(m[1]!.length === 4 ? (looksLikeYear(m[1]!) ? year(m[1]!) : cardinal(m[1]!)) : cardinal(m[1]!));
  if ((m = /^(\d{1,2}):(\d\d)(am|pm)?$/i.exec(core))) {
    const min = Number(m[2]), half = m[3] ? ` ${/a/i.test(m[3]) ? "ay" : "P"} M` : "";
    const followed = next && /^(am|pm|a\.m|p\.m)/i.test(next);
    return `${number(m[1]!, false)}${min === 0 ? (half || followed ? "" : " o'clock") : min < 10 ? ` oh ${cardinal(String(min))}` : ` ${cardinal(m[2]!)}`}${half}`;
  }
  if ((m = /^(\d{1,2})(am|pm)$/i.exec(core))) return `${number(m[1]!, false)} ${/a/i.test(m[2]!) ? "ay" : "P"} M`;
  if ((m = /^(\d+)\/(\d+)$/.exec(core))) return m[1] === "24" && m[2] === "7" ? "twenty-four seven" : fraction(m[1]!, m[2]!);
  if ((m = /^(\d+)([½¼¾⅓⅔])$/.exec(core))) return `${number(m[1]!, false)} and ${SYMBOL[m[2]!]!.replace(/^one half$/, "a half")}`;
  if ((m = new RegExp(`^(${NUM})[–—-](${NUM})(%?)$`).exec(core))) return `${number(m[1]!)} to ${number(m[2]!)}${m[3] ? " percent" : ""}`;
  if ((m = new RegExp(`^([-−+]?)(${NUM})$`).exec(core))) return (m[1] ? (m[1] === "+" ? "plus " : "minus ") : "") + number(m[2]!);
  if ((m = new RegExp(`^([-−]?)(${NUM})(${Object.keys(UNITS).sort((a, b) => b.length - a.length).join("|")})$`).exec(core))) return `${m[1] ? "minus " : ""}${number(m[2]!, false)} ${UNITS[m[3]!]![m[2] === "1" ? 0 : 1]}`;
  if ((m = new RegExp(`^(${NUM})(k|K|M|bn|B)$`).exec(core))) return `${number(m[1]!, false)} ${SHORT_MAG[m[2]!]}`;
  if ((m = /^(\d+)x$/.exec(core)) && !isMathsRow(next) && !isMathsRow(prev)) return `${number(m[1]!, false)} times`;

  const n = roman(core.replace(/['’]s$/, "")), poss = /['’]s$/.test(core) ? "'s" : "";
  if (n && prev && !/[.,;:!?]$/.test(prev)) {
    if (COUNTED.test(prev)) return cardinal(String(n)) + poss;
    if (REGNAL.test(prev) || (core.length > 1 && /^[A-Z][a-z]+$/.test(prev))) return `the ${ordinal(String(n))}${poss}`;
  }
  // a hyphenated compound with a number: "12-year-old", "mid-1800s", "six-by-6"
  if (/\d/.test(core) && /[A-Za-z]/.test(core) && /^[\w,.'’]+([-–][\w,.'’]+)+$/.test(core)) return core.split(/[-–]/).map((p) => sayCore(p, undefined, undefined)).join(" ");
  if (MATHS.test(core) || /^[\dA-Za-z]+\([^)]*\)/.test(core) || /^\d+[a-z]$/i.test(core) || /^\d+[a-z]?([*/+-][\da-z]+)+$/i.test(core) || /^\d+!$/.test(core)) return maths(core);
  if (/^[b-hj-z]$/i.test(core)) return core.toUpperCase();
  if (/^a$/.test(core) && (isMathsRow(prev) || isMathsRow(next))) return "ay";
  if (/\d/.test(core)) return core.replace(new RegExp(NUM, "g"), (d) => ` ${number(d, false)} `).trim();
  return core.replace(/\//g, " or ").replace(/[*_~`#|\\^]/g, "").replace(/(\w)[–-](?=\w)/g, "$1 ").replace(/(\w)—(?=\w)/g, "$1 — ");
}
const isMathsRow = (t: string | undefined) => t !== undefined && /^[+=×·÷−±≈≠≤≥<>/*-]$/.test(t);

const LEAD = /^["“”'‘([{¿¡*_~]+/, TRAIL = /["”’'\])}.,;:!?…*_~—–-]+$/;
const ABBR_END = /^(\p{L}\.){2,}$/u;

/** Splits narration into caption words and says how each is spoken. */
export function toSpeech(narration: string, language = "en-us"): SpokenWord[] {
  const raw = narration.replace(/\p{Cf}/gu, "").trim().split(/\s+/u).filter(Boolean);
  if (!language.toLowerCase().startsWith("en")) return attach(raw.map((text) => ({ text, say: text })));
  const strip = (t: string | undefined) => t?.replace(LEAD, "").replace(/["”’'\])},;:!?…*_~]+$/, "").replace(/(\d)\.$/, "$1").replace(/(\p{L}{2,})\.$/u, "$1");
  return attach(raw.map((text, i) => {
    const prevRaw = raw[i - 1], prev = strip(prevRaw), next = strip(raw[i + 1]);
    const pv = prevRaw && /[.,;:!?]["”’']?$/.test(prevRaw) && !/^\$|^\d/.test(prevRaw) ? undefined : prev;
    if (/^(…|\.{3})$/.test(text) && isMathsRow(prevRaw)) return { text, say: "and so on" };
    if (/^[-–—−]$/.test(text)) return { text, say: text !== "—" && isOperand(prev) && isOperand(next) ? "minus" : "—" };
    if (/^[+=×·÷±≈≠≤≥<>→⇒/*&]$/.test(text)) return { text, say: text === "&" ? "and" : SYMBOL[text] ?? "" };
    let core = text.replace(LEAD, ""), tail = "";
    const lead = /[“"]/.test(text.slice(0, text.length - core.length)) ? "“" : "";
    // brackets that belong to a formula stay with it
    if (/^\(.*[+\-−×/=].*\)/.test(text) && MATHS.test(text)) core = text;
    const known = (c: string) => ABBR[c.toLowerCase()] !== undefined || /^(st|no|ca?)\.$/i.test(c) || ABBR_END.test(c);
    const quoteless = core.replace(/["”’')\]]+$/, "");
    if (known(core.replace(/[,;:!?]+$/, ""))) { tail = /[,;:!?]+$/.exec(core)?.[0] ?? ""; core = core.slice(0, core.length - tail.length); if (!next && !tail) tail = "."; }
    else if (/^\d+!$/.test(quoteless) && MATHS.test(narration)) { core = quoteless; }
    else {
      const t = TRAIL.exec(core)?.[0] ?? "";
      core = core.slice(0, core.length - t.length); tail = t;
      if (/^['’]$/.test(t) && /s$/.test(core)) tail = "";
      if (t.startsWith(")") && core.includes("(")) { core += ")"; tail = t.slice(1); }
    }
    if (ABBR_END.test(core) && !ABBR[core.toLowerCase()]) { core = core.replaceAll(".", ""); return { text, say: `${lead}${[...core].map(letter).join(" ")}${punct(tail)}` }; }
    const say = core ? sayCore(core, pv, next) : "";
    return { text, say: say ? `${lead}${say}${punct(tail)}` : punct(tail) };
  }));
}

/** Keeps only marks the voice reacts to. */
const punct = (t: string) => t.replace(/\.{2,}/g, "…").replace(/[-–]+/g, "—").replace(/"/g, "”").replace(/[^.,;:!?…—”]/g, "");
const spoken = (s: string) => /[\p{L}\p{N}]/u.test(s);

/** A bare dash or emoji is not a word: it stays visible on its neighbour's caption but gets no timing of its own. */
function attach(words: SpokenWord[]): SpokenWord[] {
  const out: SpokenWord[] = [];
  let lead: SpokenWord | null = null;
  for (const w of words) {
    if (spoken(w.say)) { out.push(lead ? { text: `${lead.text} ${w.text}`, say: w.say } : { ...w }); lead = null; continue; }
    const p = out.at(-1);
    if (p) { p.text += ` ${w.text}`; p.say += w.say === "—" ? " —" : punct(w.say); }
    else lead = lead ? { text: `${lead.text} ${w.text}`, say: "" } : w;
  }
  return out;
}
