import type { Today } from "../server/data.ts";
import { clock, many } from "./lib.ts";

const DAY = 86_400_000;
interface Tick { at: number; title: string; channel: string; held: boolean; yours: boolean }

/** The next 24 hours of things that happen by themselves. Neighbours that would overlap share one mark with a count. */
export function Horizon({ data, now }: { data: Today; now: number }) {
  const pos = (t: number) => ((t - now) / DAY) * 100;
  const group = (ticks: Tick[]) => {
    const out: Tick[][] = [];
    for (const t of ticks.sort((a, b) => a.at - b.at)) { const g = out.at(-1); if (g && pos(t.at) - pos(g[0]!.at) < 2.4) g.push(t); else out.push([t]); }
    return out;
  };
  const ideas = group(data.ideas.filter((i) => i.deadline).map((i) => ({ at: Math.max(now, Date.parse(i.deadline!)), title: i.title, channel: i.channelName, held: i.held, yours: false })).filter((t) => t.at < now + DAY));
  const posts = group(data.upcoming.filter((e) => e.kind !== "posted").map((e) => ({ at: Date.parse(e.at), title: e.title ?? "", channel: e.channelName, held: e.held, yours: e.kind === "review" || !e.platforms.some((p) => p.status === "auto" || p.status === "pending") })));
  const first = new Date(now); first.setMinutes(0, 0, 0); first.setHours(first.getHours() + (3 - (first.getHours() % 3)));
  const hours = Array.from({ length: 8 }, (_, i) => first.getTime() + i * 3 * 3_600_000).filter((t) => pos(t) < 98.5 && pos(t) > 3);
  const lane = (name: string, groups: Tick[][], none: string) => (
    <div className="lane"><span className="lane-name">{name}</span>
      <div className="lane-track">
        {!groups.length && <span className="muted lane-none">{none}</span>}
        {groups.map((g) => {
          const label = `${clock(g[0]!.at)}${g.length > 1 ? ` to ${clock(g.at(-1)!.at)}, ${many(g.length, "item")}` : ""}: ${g.map((t) => t.title).slice(0, 5).join("; ")}`, x = pos(g[0]!.at);
          return (
            <span key={`${g[0]!.at}${g[0]!.title}`} tabIndex={0} role="img" aria-label={label} className={`pip ${g.length > 1 ? "many" : ""} ${g.every((t) => t.held) ? "held" : g.every((t) => t.yours) ? "yours" : ""} ${x > 60 ? "left" : ""}`} style={{ left: `${x}%` }}>
              {g.length > 1 ? g.length : ""}
              <span className="tip">{g.slice(0, 6).map((t, k) => <span key={k}><b>{clock(t.at)}</b> {t.title} <span className="muted">{t.channel}{t.held ? ", held" : t.yours ? ", needs you" : ""}</span></span>)}{g.length > 6 && <span className="muted">and {g.length - 6} more</span>}</span>
            </span>
          );
        })}
      </div>
    </div>
  );
  return (
    <div className="horizon" role="group" aria-label="The next 24 hours">
      {lane("Ideas approved", ideas, "None")}
      {lane("Videos post", posts, "None")}
      <div className="lane hours"><span className="lane-name" /><div className="lane-track"><span style={{ left: 0 }}>now</span>{hours.map((t) => <span key={t} className="mid" style={{ left: `${pos(t)}%` }}>{clock(t)}</span>)}</div></div>
    </div>
  );
}
