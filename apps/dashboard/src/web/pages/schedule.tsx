import { useMemo, useState } from "react";
import type { Entry, Schedule as ScheduleData, State } from "../../server/data.ts";
import type { IdeaDraft } from "../idea.tsx";
import { act, clock, many, useData, when } from "../lib.ts";
import { Dialog, Icon, Loading, Platforms, Status } from "../ui.tsx";

type Row = ScheduleData["rows"][number];
const KIND = {
  posted: { text: "Posted", icon: "ok", tone: "good" }, scheduled: { text: "Scheduled", icon: "clock", tone: "auto" }, ready: { text: "Video ready", icon: "clock", tone: "auto" },
  making: { text: "Being made", icon: "make", tone: "auto" }, review: { text: "Needs review", icon: "eye", tone: "you" }, approved: { text: "Approved", icon: "clock", tone: "auto" },
  proposed: { text: "Unanswered", icon: "clock", tone: "auto" }, open: { text: "Open", icon: "plus", tone: "quiet" },
} as const;
const kindOf = (e: Entry) => {
  if (e.kind === "scheduled" && e.platforms.some((p) => p.status === "publishing")) return { text: "Being posted", icon: "clock", tone: "auto" } as const;
  if (e.kind === "scheduled" && !e.platforms.some((p) => p.status === "auto" || p.status === "published")) return { text: "Post by hand", icon: "hand", tone: "you" } as const;
  return KIND[e.kind];
};

/** Monday 00:00 of the week `offset` weeks from now, in this computer's time. */
function monday(offset: number) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + offset * 7); return d; }

export function Schedule({ state, openIdea }: { state: State; openIdea: (d: IdeaDraft) => void }) {
  const [week, setWeek] = useState(0), [q, setQ] = useState(""), [open, setOpen] = useState<{ row: Row; entry: Entry } | null>(null);
  const days = useMemo(() => Array.from({ length: 8 }, (_, i) => { const d = monday(week); d.setDate(d.getDate() + i); return d; }), [week]);
  const { data, error, stale } = useData<ScheduleData>(`/schedule?from=${days[0]!.toISOString()}&to=${days[7]!.toISOString()}`);
  const rows = (data?.rows ?? []).filter((r) => r.active && r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const today = new Date().setHours(0, 0, 0, 0), free = rows.reduce((n, r) => n + r.entries.filter((e) => e.kind === "open").length, 0);
  return (
    <>
      <div className="pagehead">
        <h1>Schedule</h1>
        <div className="seg"><button onClick={() => setWeek(week - 1)} aria-label="Week before">‹</button><button onClick={() => setWeek(0)} disabled={week === 0}>This week</button><button onClick={() => setWeek(week + 1)} disabled={week >= 7} aria-label="Week after">›</button></div>
        <b>{days[0]!.toLocaleDateString("en-GB", { day: "numeric", month: "long" })} to {days[6]!.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}</b>
        {state.channels.length > 8 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a channel" aria-label="Find a channel" />}
        <span className="muted push">{data && `${many(free, "open slot")}, ${many(data.loose.length, "idea")} not pinned. Times are this computer's.`}</span>
      </div>
      {state.paused && <p className="notice"><Icon name="pause" />Paused: nothing here is made or posted until you resume.</p>}
      <p className="legendline"><Status tone="auto" icon="clock">Goes ahead by itself</Status><Status tone="you" icon="eye">Needs you</Status><Status tone="quiet" icon="pin">Fixed to its slot</Status><span className="muted">Anything not fixed is where the queue lands today, and can shift.</span></p>
      {!data ? <Loading error={error} /> : (
        <div className={stale ? "stale" : ""}><table className="cal">
          <thead><tr><th>Channel</th>{days.slice(0, 7).map((d) => <th key={+d} className={+d === today ? "today-col" : ""} scope="col">{d.toLocaleDateString("en-GB", { weekday: "short" })} <b>{d.getDate()}</b></th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id}>
              <th scope="row"><a href={`#/channels/${r.id}`}>{r.name}</a>{r.paused && !state.paused && <Status tone="quiet" icon="pause">Paused</Status>}{r.review && <small className="muted">You review each video</small>}</th>
              {days.slice(0, 7).map((d, i) => (
                <td key={+d} className={+d === today ? "today-col" : ""}>{r.entries.filter((e) => Date.parse(e.at) >= +d && Date.parse(e.at) < +days[i + 1]!).map((e) => <Slot key={e.at + (e.videoId ?? e.ideaId ?? "")} e={e} name={r.name}
                  onClick={() => (e.kind === "open" ? openIdea({ channelId: r.id, plannedFor: e.at, loose: data.loose }) : setOpen({ row: r, entry: e }))} />)}</td>
              ))}
            </tr>))}
          </tbody>
        </table>{!rows.length && <p className="empty">{q ? "No channel matches." : "No active channels."}</p>}</div>
      )}
      {open && <EntryDialog {...open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Slot({ e, name, onClick }: { e: Entry; name: string; onClick: () => void }) {
  const k = kindOf(e);
  if (e.kind === "open") return <button className="slot open" onClick={onClick} aria-label={`Open slot for ${name}, ${when(e.at)}. Add an idea`}><b>{clock(e.at)}</b><span><Icon name="plus" />Add idea</span></button>;
  return <button className={`slot ${k.tone} ${e.kind}`} onClick={onClick}><span className="top"><b>{clock(e.at)}</b><span className="kind"><Icon name={k.icon} />{k.text}</span>{e.fixed && e.kind !== "posted" && <span className="pinmark" title="Fixed to this slot"><Icon name="pin" /></span>}</span><span className="t">{e.title}</span></button>;
}

function EntryDialog({ row, entry: e, onClose }: { row: Row; entry: Entry; onClose: () => void }) {
  const idea = e.videoId ? null : e.ideaId, k = kindOf(e), done = async (p: Promise<unknown>) => { if (await p) onClose(); };
  const outcome = {
    posted: "It has gone out.", scheduled: k.text === "Being posted" ? "The platforms are processing it. This often takes several minutes." : k.tone === "you" ? "You post this one by hand. The steps are on Today once it is due." : "It posts at this time.",
    ready: "It is finished and gets this slot within a minute.", making: row.review ? "It is being made. Then it waits for your review." : "It is being made, then posts at this time.",
    review: "It waits for you. It does not post until you approve it.", approved: `The video is made about 30 hours before, then ${row.review ? "waits for your review" : "posts at this time"}.`,
    proposed: "If you do not answer, it is approved when its time is up and made for this slot.", open: "",
  }[e.kind];
  return (
    <Dialog title={e.title ?? "Slot"} onClose={onClose}>
      <p><Status tone={k.tone} icon={k.icon}>{k.text}</Status> {row.name}, {when(e.at)}{e.fixed ? "" : " (expected)"}</p>
      <p>{row.paused && e.kind !== "posted" ? "Paused: nothing happens until you resume." : outcome}</p>
      <p><Platforms list={e.platforms} /></p>
      <div className="actions">
        {idea && <><button onClick={() => void done(act("POST", "/ideas/decide", { ids: [idea], decision: "reject" }, "Rejected"))}>Reject</button>
          {e.fixed ? <button onClick={() => void done(act("PATCH", `/ideas/${idea}`, { plannedFor: null }, "Unpinned. It takes the next free slot"))}>Unpin</button>
            : <button onClick={() => void done(act("PATCH", `/ideas/${idea}`, { plannedFor: e.at }, `Pinned to ${when(e.at)}`))}>Pin to this slot</button>}
          {e.kind === "proposed" && <button className="primary" onClick={() => void done(act("POST", "/ideas/decide", { ids: [idea], decision: "approve" }, "Approved"))}>Approve</button>}</>}
        {e.videoId && <a className="button primary" href={`#/videos/${e.videoId}`}>Open video</a>}
      </div>
    </Dialog>
  );
}
