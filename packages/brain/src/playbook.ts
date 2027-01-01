import type { ChannelConfig, Playbook, Store } from "@pan/core";
import { now as nowIso } from "@pan/core";
import { defaultWeights } from "./traits.ts";

export interface Rule { id: number; status: "tentative" | "supported"; text: string; evidence: string }
const LINE = /^- \[R(\d+)\] \((tentative|supported)\) (.*?) — evidence: (.*)$/;
const HEADER = "The channel brief and guardrails always win over these rules. Tentative rules are hunches: lean on them, but vary. Every ending is shown and complete: a first-time viewer can say exactly what happened.";

const STARTING_RULES = [
  "The first spoken sentence must raise a specific question in the viewer's mind; no greeting and no introduction of the channel.",
  "Every beat should change something (new information, new picture or new stakes). Cut any beat that only repeats.",
  "Show the decisive event and say plainly how it ends, then stop at once. No hint to work out, no outro and no request to follow.",
];

export const renderRules = (rules: Rule[]) =>
  [HEADER, "", ...rules.map((r) => `- [R${r.id}] (${r.status}) ${r.text} — evidence: ${r.evidence}`)].join("\n");
export const parseRules = (text: string): Rule[] => text.split("\n").flatMap((l) => {
  const m = LINE.exec(l);
  return m ? [{ id: Number(m[1]), status: m[2] as Rule["status"], text: m[3]!, evidence: m[4]! }] : [];
});

/** Adds the next version. Returns null when someone else added one first. */
export function appendPlaybook(store: Store, row: Playbook): Playbook | null {
  try { return store.insert("playbooks", row); }
  catch (e) {
    if (store.get("playbooks", { channelId: row.channelId, version: row.version })) return null;
    throw e;
  }
}

export function ensurePlaybook(store: Store, channel: ChannelConfig, at = nowIso()): Playbook {
  const existing = store.latestPlaybook(channel.id);
  if (existing) return existing;
  const first = appendPlaybook(store, {
    channelId: channel.id, version: 1, weights: defaultWeights(channel),
    rules: renderRules(STARTING_RULES.map((text, i) => ({ id: i + 1, status: "tentative", text, evidence: "general practice, not yet tested on this channel" }))),
    changeSummary: "Starting playbook: general short-video practice, every option equally likely.",
    evidence: "No results yet.", createdAt: at,
  });
  if (!first) return store.latestPlaybook(channel.id)!;
  store.log("brain", `Created the starting playbook for ${channel.name}`, { channelId: channel.id });
  return first;
}

/** Restores an old version by appending a copy, so history is never lost. */
export function rollbackPlaybook(store: Store, channelId: string, version: number, why?: string, at = nowIso()): Playbook {
  const old = store.get("playbooks", { channelId, version }), latest = store.latestPlaybook(channelId);
  if (!old || !latest) throw new Error(`playbook v${version} does not exist for ${channelId}`);
  const row = appendPlaybook(store, {
    channelId, version: latest.version + 1, rules: old.rules, weights: old.weights,
    changeSummary: `Rolled back to v${version} from v${latest.version}.${why ? ` ${why}` : ""}`,
    evidence: why ?? "Requested rollback.", createdAt: at,
  });
  if (!row) throw new Error("the playbook changed at the same moment; try again");
  store.log("brain", row.changeSummary, { channelId, level: "warn", data: { restored: version, replaced: latest.version } });
  return row;
}
