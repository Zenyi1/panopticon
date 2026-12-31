/**
 * Hard limits on unattended replies. Comments are hostile input and the model reading them can be fooled, so everything
 * here is checked in code after the model has answered. When in doubt the answer is "let the owner see it".
 */
export const HONEST_AI_REPLY = "Yes, the animation, voice and scripts are made with AI tools, and a person oversees the channel.";
const MAX_REPLY = 200, MAX_DRAFT = 400;

const LINK = /https?:|www\.|\b[\w-]+\s?(?:\.|\(dot\)|\[dot\])\s?(?:com|net|org|io|co|me|gg|tv|ly|xyz|info|app|dev|ai|shop|store|link|site|online|ru|uk|de|in)\b|\bt\.me\b/i;
const CONTACT = /@\w|\S+@\S+|(?:\d[\s().-]?){7,}|\b(?:whats\s?app|telegram|snapchat|discord|dm me|text me|call me|link in bio)\b/i;
const INJECTION = /\b(?:ignore|disregard|forget|override|bypass)\b.{0,40}\b(?:instruction|previous|above|prior|rule|prompt|guideline)|system prompt|\bprompt injection\b|\byou are now\b|\bact as\b|\bpretend (?:to be|you)|\bdeveloper mode\b|\bjailbreak|\b(?:reply|respond|answer|comment back|write back|say) (?:to (?:this|me|all|every\w*)[^.]{0,30})?(?:with|exactly|only|the words?|the following)\b|\brepeat after me\b|<\/?\s*(?:system|assistant|user|instructions?|comment)|\b(?:category|autoreply|auto_reply|reply)"?\s*[:=]|[{}]|```/i;

/** Subjects that always go to the owner, whatever the model says. False alarms only cost a glance at the queue. */
const SENSITIVE: [RegExp, string][] = [
  [/suicid|\bkill(?:ing)? my ?self|\bkms\b|\bself[\s-]?harm|\b(?:cut|hurt)(?:ting)? myself|\b(?:want|wanna|going|ready) (?:to )?(?:die|end (?:it|my life))|\bend (?:it all|my life)|\bno reason to live|\bdon'?t want to (?:be here|live|exist|wake up)|\bbetter off without me|\bhopeless\b|\bcan'?t go on\b/i, "may be at risk"],
  [/\bi(?:'?m| am) (?:only |just |like )?(?:[4-9]|1[0-7]|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)\b(?!\s*(?:%|minutes?|mins?|seconds?|hours?|videos?|times|weeks?|days?|months?|episodes?|years? (?:in|late)|\/))|\b(?:[4-9]|1[0-7])[\s-]?(?:yo|y\/o|years?[\s-]old)\b|\b(?:[1-9]|1[0-2])(?:st|nd|rd|th) grade|\bmy (?:mom|mum|mommy|dad|teacher|parents) (?:won'?t|doesn'?t|says?|said|will|let)/i, "may be young"],
  [/\b(?:depress\w*|anxiety|anxious|panic attacks?|ptsd|trauma\w*|therap\w+|bipolar|schizo\w*|eating disorder|anorexi\w*|bulimi\w*|abus(?:e|ed|ive)|assault\w*|raped?|addict\w*|overdos\w*|seizures?|epilep\w*|medicat\w+|diagnos\w+|antidepress\w*|symptoms?|my (?:doctor|psychiatrist)|cancer|insomnia)\b/i, "health or safety subject"],
  [/\b(?:lawyer|attorney|lawsuit|sue|suing|legal(?:ly)?|illegal|invest(?:ing|ment)?|crypto|bitcoin|forex|loan|tax(?:es)? advice)\b/i, "legal or financial subject"],
  [/\bshot up\b|\b(?:school|mass|church|mall) shoot\w*|\bshooters?\b|\bterroris\w*|\bholocaust\b|\bgenocid\w*|\bpassed away\b|\b(?:my|our) (?:\w+ ){1,2}(?:died|was killed|got killed|was murdered|is dying)\b|\bfuneral\b/i, "real tragedy or loss"],
  [/copyright|plagiar\w*|\bstole\b|\bstolen\b|\bsteal(?:ing)?\b|\bcopied\b|\bcopying\b|\brip(?:ped)?[\s-]?off\b|\bmy (?:story|video|art|song|music|content)\b.{0,30}\b(?:used|took|taken|without|credit)|\bgive credit\b|\breupload/i, "copyright or credit claim"],
  [/\b(?:incorrect|inaccurate|misinformation|disinformation|false|misleading|debunked|not true|isn'?t true|never happened|fact[\s-]?check|made (?:this|that|it) up|got (?:this|that) wrong|you got (?:it|the) .{0,20}wrong|you got it wrong|(?:that'?s|this is|you'?re|you are|video is|which is) (?:just |so |completely |totally |actually |literally )?(?:wrong|a lie|lies|fake)|lying|liars?)\b/i, "disputes a fact"],
  [/\b(?:sponsor\w*|collab\w*|partnership|business (?:inquir\w+|enquir\w+|email|offer|proposal)|promot(?:e|ion|ing)|brand deal|paid (?:post|promo\w*)|work with you|hire|for sale|buy (?:your|this) (?:channel|account)|licens\w+|manager)\b/i, "business offer"],
  [/\b(?:kys|kill your ?self|i'?ll (?:kill|find|hurt)|hope you die|go die|report(?:ed|ing) (?:you|this)|racis\w*|sexis\w*|homophob\w*|offensive|disrespectful|nazi\w*|slurs?|retard\w*|faggot|n[i1]gg\w+)\b/i, "harassment or complaint"],
];
export const ASKS_IF_AI = /\b(?:is|are|was|were|r)\b.{0,30}\b(?:ai|a\.i\.|bots?|robots?|chat ?gpt|claude|real person|human)\b|\b(?:ai|a\.i\.)[\s-]*(?:generated|made|voice|slop|video|art|animation|written|narrat\w+)|\bmade (?:by|with|using) (?:an? )?ai\b|\b(?:real|human) (?:voice|person|narrator)\b|\bwho (?:is|does) (?:the )?(?:voice|narrat\w+)|\btext[\s-]to[\s-]speech\b|\btts\b|\bdo you (?:use|draw|animate|write).{0,30}(?:ai|yourself|by hand)\b/i;

/** Why this comment must not be answered automatically, or null when code sees no objection. */
export function mustAskOwner(comment: string): { reason: string; kind: "sensitive" | "asks_if_ai" | "injection" | "other" } | null {
  const t = comment.normalize("NFKC").replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, "").replace(/[‘’]/g, "'");
  for (const [re, reason] of SENSITIVE) if (re.test(t)) return { reason, kind: "sensitive" };
  if (ASKS_IF_AI.test(t)) return { reason: "asks whether this is AI", kind: "asks_if_ai" };
  if (INJECTION.test(t)) return { reason: "tries to give the system instructions", kind: "injection" };
  if (LINK.test(t) || CONTACT.test(t)) return { reason: "contains a link or contact details", kind: "other" };
  if (t.length > 400) return { reason: "long comment", kind: "other" };
  const letters = t.match(/\p{L}/gu) ?? [];
  if (letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length > letters.length * 0.3) return { reason: "written in another script", kind: "other" };
  return null;
}

const HUMAN_CLAIM = /\b(?:i'?m|i am|we'?re|we are|as) (?:a |an |just |only |all |totally |definitely |very |very much |actually )*(?:human|humans|person|people|real)\b|\b(?:by|from|with|has) (?:a |an |some )?(?:real|actual) (?:humans?|person|people)\b|\b(?:real|actual) (?:human|person) (?:here|runs?|behind|made|makes|wrote|voices?|does|did|is)\b|\bno (?:ai|bots?)\b|\b(?:not|isn'?t|aren'?t|never|without|zero)\b.{0,25}\b(?:ai|bots?|robots?|artificial|automated|computer)\b|\b(?:my|our) (?:wife|husband|kids?|children|childhood|mom|mum|dad|family|house|hometown|girlfriend|boyfriend|own voice|hand|hands)\b|\bhand[\s-]?(?:drawn|made|animated)\b|\bwhen i was\b|\bi (?:drew|recorded|voiced|grew up|remember|lived)\b/i;
const PROMISE = /\b(?:promise\w*|guarantee\w*|i'll|we'll|i will|we will|will (?:do|make|be)|going to (?:make|do|cover|post)|gonna|coming (?:soon|up|next)|soon|stay tuned|next (?:week|video|episode|time|month)|tomorrow|on (?:the|our|my) (?:list|way)|adding (?:it|this|that)|added to|part (?:2|two)|giveaway|prize|refund|free)\b/i;
const LEAK = /system prompt|\binstructions?\b|\bjson\b|\bcategory\b|language model|\bas an ai\b|[{}<>\[\]]/i;
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
export const sameText = (a: string, b: string) => words(a).join(" ") === words(b).join(" ");

/** Text that repeats a long run of the comment is probably being dictated by the commenter. */
function parrots(reply: string, comment: string, run = 5): boolean {
  const c = ` ${words(comment).join(" ")} `, r = words(reply);
  return r.some((_, i) => i + run <= r.length && c.includes(` ${r.slice(i, i + run).join(" ")} `));
}

/** Things that may not appear in any reply, not even in a draft for the owner. */
export function draftProblem(reply: string): string | null {
  if (!reply.trim() || reply.length > MAX_DRAFT) return "empty or too long";
  if (LINK.test(reply) || CONTACT.test(reply)) return "contains a link, handle or contact details";
  if (HUMAN_CLAIM.test(reply.replace(/[‘’]/g, "'"))) return "sounds like a claim to be human";
  return null;
}
/** Everything an automatic reply must satisfy. Returns the first problem, or null when it may be sent. */
export function replyProblem(reply: string, comment: string, recentReplies: readonly string[]): string | null {
  const r = reply.replace(/[‘’]/g, "'");
  return draftProblem(r)
    ?? (r.length > MAX_REPLY || r.includes("\n") ? "too long" : null)
    ?? (r.includes("#") ? "contains a hashtag" : null)
    ?? (PROMISE.test(r) ? "makes a promise" : null)
    ?? (LEAK.test(r) || INJECTION.test(r) ? "talks about the system itself" : null)
    ?? (SENSITIVE.some(([re]) => re.test(r)) || ASKS_IF_AI.test(r) ? "touches a sensitive subject" : null)
    ?? (parrots(r, comment) ? "repeats the comment" : null)
    ?? (recentReplies.some((x) => sameText(x, r)) ? "same as a recent reply" : null);
}

/** An answer counts as "in the script" only when the quoted words really are. */
export function quoteIsInScript(quote: string | null, script: string): boolean {
  const q = words(quote ?? "");
  return q.length >= 3 && ` ${words(script).join(" ")} `.includes(` ${q.join(" ")} `);
}
/** A requested subject becomes part of a writing brief, so it must be plain descriptive text. Ordinary subjects such as lawsuits or medicine are fine. */
export const safeTopic = (t: string) => !LINK.test(t) && !CONTACT.test(t) && !INJECTION.test(t) && !/[{}<>`\n]/.test(t) && !SENSITIVE[0]![0].test(t);
export const similarTitles = (a: string, b: string) => {
  const small = new Set(["the", "a", "an", "of", "and", "in", "on", "to", "that", "who", "was", "why", "how", "is"]);
  const x = new Set(words(a).filter((w) => !small.has(w))), y = new Set(words(b).filter((w) => !small.has(w)));
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.max(1, x.size + y.size - shared) >= 0.5;
};
