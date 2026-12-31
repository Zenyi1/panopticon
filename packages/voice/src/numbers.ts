/** English number reading. */
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion", "quadrillion", "quintillion"];

export const digits = (s: string) => [...s].map((c) => ONES[Number(c)]).join(" ");

function under1000(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) return TENS[Math.floor(n / 10)]! + (n % 10 ? `-${ONES[n % 10]}` : "");
  return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` and ${under1000(n % 100)}` : ""}`;
}

/** "1234" -> "one thousand two hundred and thirty-four". Works on strings so big numbers stay exact. */
export function cardinal(raw: string): string {
  const s = raw.replace(/^0+(?=\d)/, "");
  if (s.length > SCALES.length * 3) return digits(raw);
  if (s === "0") return "zero";
  const parts: string[] = [];
  for (let i = s.length, scale = 0; i > 0; i -= 3, scale++) {
    const n = Number(s.slice(Math.max(0, i - 3), i));
    if (n) parts.unshift((scale === 0 && n < 100 && s.length > 3 ? "and " : "") + under1000(n) + (scale ? ` ${SCALES[scale]}` : ""));
  }
  return parts.join(" ");
}

const ORD: Record<string, string> = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
export function ordinal(raw: string): string {
  const w = cardinal(raw), m = /[a-z]+$/.exec(w)!, last = m[0];
  return w.slice(0, m.index) + (ORD[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

/** 1847 -> "eighteen forty-seven". Only for plain four-digit numbers in a plausible year range. */
export const looksLikeYear = (s: string) => /^(1[1-9]|20)\d\d$/.test(s);
export function year(s: string): string {
  const hi = Number(s.slice(0, 2)), lo = Number(s.slice(2));
  if (lo === 0) return hi === 20 ? "two thousand" : `${under1000(hi)} hundred`;
  if (hi === 20 && lo < 10) return `two thousand and ${ONES[lo]}`;
  return `${under1000(hi)} ${lo < 10 ? `oh ${ONES[lo]}` : under1000(lo)}`;
}
/** Plural of the last word: "eighteen forty" -> "eighteen forties". */
export const plural = (w: string) => (w.endsWith("y") ? `${w.slice(0, -1)}ies` : /(x|s)$/.test(w) ? `${w}es` : `${w}s`);

/** Any plain number: "1,234", "3.14", "007". */
export function number(s: string, asYear = true): string {
  const [int = "", dec] = s.replaceAll(",", "").split(".");
  if (dec !== undefined && dec !== "") return `${int ? cardinal(int) : "zero"} point ${digits(dec)}`;
  if (asYear && !s.includes(",") && looksLikeYear(int)) return year(int);
  if (/^0\d/.test(int)) return digits(int);
  return cardinal(int);
}
