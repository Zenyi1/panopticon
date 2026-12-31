import { useState } from "react";
import type { ChannelList, State } from "../../server/data.ts";
import { Spark } from "../charts.tsx";
import { PLATFORM, cap, num, useData, when } from "../lib.ts";
import { ChannelPause, Icon, Loading, Status, Unknown } from "../ui.tsx";

type C = ChannelList["channels"][number];
const attention = (c: C) => c.failed > 0 || c.accounts.some((a) => a.status !== "connected");
const change = (c: C) => (c.views7 !== null && c.viewsPrev7 ? c.views7 / c.viewsPrev7 - 1 : null);
const COLS: { key: string; label: string; r?: boolean; by?: (c: C) => number | string | null }[] = [
  { key: "name", label: "Channel", by: (c) => c.name.toLowerCase() }, { key: "next", label: "Next video", by: (c) => c.next },
  { key: "ideas", label: "Ideas", r: true, by: (c) => c.ideas }, { key: "views7", label: "Views, 7 days", r: true, by: (c) => c.views7 }, { key: "change", label: "vs week before", r: true, by: change },
  { key: "views28", label: "Views, 28 days", by: (c) => c.views28 }, { key: "followers", label: "Followers", r: true, by: (c) => c.followers }, { key: "posted", label: "Posted", r: true, by: (c) => c.posted },
  { key: "accounts", label: "Accounts", by: (c) => c.accounts.filter((a) => a.status === "connected").length }, { key: "do", label: "" },
];
const CONN = { connected: { icon: "ok", tone: "good", text: "connected" }, needs_connection: { icon: "dash", tone: "you", text: "needs connecting" }, not_created: { icon: "dash", tone: "quiet", text: "not set up" }, error: { icon: "warn", tone: "bad", text: "has a problem" } } as const;
export const Marks = ({ list }: { list: { platform: C["accounts"][number]["platform"]; status: keyof typeof CONN; route: string | null }[] }) => <span className="platforms">{list.map((a) => {
  const s = a.status === "connected" && a.route === "manual" ? { icon: "hand" as const, tone: "you", text: "you post by hand" } : CONN[a.status], label = `${PLATFORM[a.platform].name}: ${s.text}`;
  return <span key={a.platform} className={`plat ${s.tone}`} title={label} aria-label={label}><Icon name={s.icon} />{PLATFORM[a.platform].short}</span>;
})}</span>;

export function Channels({ state }: { state: State }) {
  const { data, error } = useData<ChannelList>("/channels", 30_000);
  const [q, setQ] = useState(""), [only, setOnly] = useState("all"), [sort, setSort] = useState<{ key: string; desc: boolean }>({ key: "views7", desc: true });
  if (!data) return <Loading error={error} />;
  const by = COLS.find((c) => c.key === sort.key)!.by!;
  const rows = data.channels.filter((c) => `${c.name} ${c.niche}`.toLowerCase().includes(q.trim().toLowerCase()) && (only === "all" ? true : only === "attention" ? attention(c) : only === "paused" ? c.paused : !c.active))
    .sort((a, b) => { const x = by(a), y = by(b); if (x === null || y === null) return Number(x === null) - Number(y === null) || a.name.localeCompare(b.name); return (x < y ? -1 : x > y ? 1 : 0) * (sort.desc ? -1 : 1) || a.name.localeCompare(b.name); });
  return (
    <>
      <div className="pagehead"><h1>Channels <span className="count">{data.channels.length}</span></h1>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or niche" aria-label="Find a channel" />
        <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label="Show"><option value="all">All</option><option value="attention">Needs attention</option><option value="paused">Paused</option><option value="inactive">Closed</option></select>
        <span className="muted push">A new channel is a new file in <code>channels</code></span></div>
      {!data.channels.length ? <p className="empty">No channel files found.</p> : (
        <table className="data list"><thead><tr>{COLS.map((c) => <th key={c.key} className={c.r ? "r" : ""} aria-sort={sort.key === c.key ? (sort.desc ? "descending" : "ascending") : undefined}>
          {c.by ? <button className="sort" onClick={() => setSort({ key: c.key, desc: sort.key === c.key ? !sort.desc : !["name", "next"].includes(c.key) })}>{c.label}{sort.key === c.key ? (sort.desc ? " ↓" : " ↑") : ""}</button> : <span className="sr">Pause</span>}</th>)}</tr></thead>
          <tbody>{rows.map((c) => { const d = change(c); return (
            <tr key={c.id}><td><a className="strong" href={`#/channels/${c.id}`}>{c.name}</a> <span className="muted">{c.niche}</span></td>
              <td className="nowrap">{!c.active ? <span className="muted">Closed</span> : c.paused || state.paused ? <Status tone="quiet" icon="pause">Paused</Status> : c.next ? cap(when(c.next)) : <span className="muted">None in 2 days</span>}</td>
              <td className="r">{c.ideas || <span className="muted">0</span>}</td>
              <td className="r">{c.views7 === null ? <Unknown why="No numbers yet" /> : num(c.views7)}</td>
              <td className="r">{d === null ? <Unknown why="Not enough history" /> : `${d >= 0 ? "+" : "−"}${Math.abs(Math.round(d * 100))}%`}</td>
              <td>{c.daily ? <Spark values={c.daily} /> : <span className="muted">No numbers yet</span>}</td>
              <td className="r">{c.followers === null ? <Unknown /> : num(c.followers)}</td><td className="r">{c.posted}</td><td><Marks list={c.accounts} /></td>
              <td className="r">{c.active && <ChannelPause id={c.id} name={c.name} paused={c.paused} small />}</td></tr>); })}</tbody></table>
      )}
      {data.channels.length > 0 && !rows.length && <p className="empty">No channel matches.</p>}
    </>
  );
}
