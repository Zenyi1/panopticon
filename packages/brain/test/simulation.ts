/** Prints how the selection policy does at realistic volumes. Run: npx tsx packages/brain/test/simulation.ts [runs] [world] */
import { mean, simulate, type World } from "./helpers.ts";

const RUNS = Number(process.argv[2] ?? 60);
const worlds: Record<string, World["effects"]> = {
  "one strong hook (x2 views)": { "hookType=confession": 0.7 },
  "one modest hook (x1.35)": { "hookType=confession": 0.3 },
  "nothing matters": {},
};
const only = process.argv[3]; // part of a world's name, to run one at a time
const last = <T>(xs: T[]) => xs.slice(-Math.ceil(xs.length / 3));
for (const [name, effects] of Object.entries(worlds).filter(([n]) => !only || n.includes(only))) for (const perWeek of [3, 5, 7]) for (const days of [45, 90, 180]) {
  const rs = await Promise.all(Array.from({ length: RUNS }, (_, seed) => simulate({ perWeek, days, effects, seed, policy: "learned" })));
  const share = rs.map((r) => mean(last(r.made).map((m) => Number(m.t.hookType === "confession"))));
  const combos = mean(rs.map((r) => new Set(last(r.made).map((m) => JSON.stringify(m.t))).size / last(r.made).length));
  console.log(`${name}, ${perWeek}/wk, ${days}d: best hook in last third ${(mean(share) * 100).toFixed(0)}% (random 25%), runs beating 25%: ${Math.round(share.filter((s) => s > 0.25).length / RUNS * 100)}%, distinct combos ${(combos * 100).toFixed(0)}%, versions ${mean(rs.map((r) => r.versions)).toFixed(1)}, rollbacks/run ${mean(rs.map((r) => r.rollbacks)).toFixed(2)}, runs ever claiming "supported" ${Math.round(rs.filter((r) => r.supported).length / RUNS * 100)}%`);
}
if (!only || only === "bad") for (const by of [0.7, 1.5]) {
  const rs = await Promise.all(Array.from({ length: RUNS }, (_, seed) => simulate({ perWeek: 5, days: 120, effects: {}, seed, policy: "learned", bad: { version: 4, by } })));
  console.log(`playbook v4 costs ${Math.round((1 - Math.exp(-by)) * 100)}% of views, 5/wk for 120 days: runs with a rollback ${Math.round(rs.filter((r) => r.rollbacks).length / RUNS * 100)}%`);
}
