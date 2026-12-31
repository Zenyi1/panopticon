import { useState } from "react";
import type { Events, State } from "../../server/data.ts";
import { cap, clock, dayName, useData } from "../lib.ts";
import { Loading, Status } from "../ui.tsx";

const WHO: Record<string, string> = { owner: "You", runner: "Runner", studio: "Studio", brain: "Learning", publisher: "Posting", dashboard: "Dashboard" };
export function Activity({ state }: { state: State }) {
  const [channel, setChannel] = useState(""), [level, setLevel] = useState(""), [limit, setLimit] = useState(60);
  const { data, error } = useData<Events>(`/events?${new URLSearchParams({ limit: String(limit), ...(channel ? { channelId: channel } : {}), ...(level ? { level } : {}) })}`, 8000);
  const groups: { day: string; events: Events["events"] }[] = [];
  for (const e of data?.events ?? []) { const day = cap(dayName(e.at)); if (groups.at(-1)?.day === day) groups.at(-1)!.events.push(e); else groups.push({ day, events: [e] }); }
  return (
    <>
      <div className="pagehead"><h1>Activity</h1><select value={channel} aria-label="Channel" onChange={(e) => setChannel(e.target.value)}><option value="">All channels</option>{state.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <select value={level} aria-label="Kind" onChange={(e) => setLevel(e.target.value)}><option value="">Everything</option><option value="problems">Problems only</option></select></div>
      {!data ? <Loading error={error} /> : !groups.length ? <p className="empty">{channel || level ? "Nothing matches." : "Nothing has happened yet."}</p> : groups.map((g) => (
        <section className="feed" key={g.day}><h2>{g.day}</h2><ul>{g.events.map((e) => <li key={e.id}><span className="time"><b>{clock(e.at)}</b></span><span className="who">{WHO[e.actor] ?? cap(e.actor)}</span>
          <span className="msg">{e.level !== "info" && <Status tone={e.level === "error" ? "bad" : "warn"} icon="warn">{e.level === "error" ? "Error" : "Warning"}</Status>} {e.message}</span>{e.channelId && <a className="quiet" href={`#/channels/${e.channelId}`}>{e.channelName}</a>}</li>)}</ul></section>))}
      {data?.more && limit < 200 && <p><button onClick={() => setLimit(Math.min(200, limit + 70))}>Show older</button></p>}
    </>
  );
}
