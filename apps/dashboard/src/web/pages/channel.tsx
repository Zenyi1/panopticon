import { useState } from "react";
import type { ChannelPage, State } from "../../server/data.ts";
import { DailyViews, ScoreBar } from "../charts.tsx";
import type { IdeaDraft } from "../idea.tsx";
import { act, cap, num, pct, useData, when, words } from "../lib.ts";
import { ChannelPause, Dialog, Icon, Loading, Status, Unknown } from "../ui.tsx";
import { AccountPanel } from "./account.tsx";
import { VideoTable } from "./videos.tsx";

type Playbook = ChannelPage["playbooks"][number];
const TRAIT: Record<string, string> = { format: "Format", hookType: "Opening", topicCluster: "Topic", pacing: "Pace", endingType: "Ending", slot: "Time" };

export function Channel({ id, state, openIdea }: { id: string; state: State; openIdea: (d: IdeaDraft) => void }) {
  const { data: d, error } = useData<ChannelPage>(`/channels/${id}`, 30_000);
  if (!d || d.config.id !== id) return <Loading error={error} />;
  const c = d.config, s = d.stats, delta = s.views28 !== null && s.viewsPrev28 ? s.views28 / s.viewsPrev28 - 1 : null;
  return (
    <>
      <div className="pagehead"><h1>{c.name}</h1><span className="muted">{c.niche}</span>
        {!c.active ? <Status tone="quiet" icon="dash">Closed</Status> : d.paused ? <Status tone="warn" icon="pause">Paused, posting included</Status> : state.paused ? <Status tone="quiet" icon="pause">Everything is paused</Status> : null}
        <span className="push actions"><button onClick={() => void act("POST", `/channels/${id}/suggest`, { count: 3 }, "Asked for 3 ideas. They appear in a few minutes")}>Ask for 3 ideas</button><button onClick={() => openIdea({ channelId: id })}>Add idea</button>{c.active && <ChannelPause id={id} name={c.name} paused={d.paused} />}</span></div>
      <dl className="stats">
        <div><dt>Views, last 28 days</dt><dd>{s.views28 === null ? <Unknown why="No numbers yet" /> : num(s.views28)}</dd><small>{delta === null ? "No earlier period to compare" : `${delta >= 0 ? "Up" : "Down"} ${Math.abs(Math.round(delta * 100))}% on the 28 days before`}</small></div>
        <div><dt>Typical video</dt><dd>{s.median === null ? <Unknown why="No video is 3 days old yet" /> : num(s.median)}</dd><small>{s.medianOf ? `Median views of ${s.medianOf} videos over 3 days old` : "Needs videos over 3 days old"}</small></div>
        <div><dt>Watched on average</dt><dd>{s.retention === null ? <Unknown /> : pct(s.retention)}</dd><small>{s.retentionOf ? `From ${s.retentionOf} posts that report it` : "Not reported yet"}</small></div>
        <div><dt>Ideas waiting</dt><dd>{d.ideas}</dd><small>{d.making ? `${d.making} in production` : "None in production"}</small></div>
      </dl>
      <div className="split">
        <div>
          {d.daily ? <DailyViews days={d.daily.slice(-28)} /> : <section><h2>Views</h2><p className="empty">No numbers yet. They are read from the platforms every 3 hours once something is posted.</p></section>}
          <Traits d={d} />
          <Playbooks id={id} list={d.playbooks} />
          <section><h2>Latest videos</h2>{d.videos.length ? <><VideoTable rows={d.videos} hideChannel /><p><a href={`#/videos/all/${id}`}>All videos of this channel</a></p></> : <p className="empty">None yet.</p>}</section>
        </div>
        <aside>
          <section><h2>Coming up</h2>{d.upcoming.length ? <ul className="plainrows">{d.upcoming.map((e) => <li key={e.at}><span className="nowrap">{cap(when(e.at))}</span><span>{e.title}</span></li>)}</ul> : <p className="empty">Nothing in the next 7 days.</p>}<p><a href="#/schedule">Open the schedule</a></p></section>
          <section><h2>Accounts and earning</h2>{d.accounts.map((a) => <AccountPanel key={a.platform} a={a} apps={d.apps} />)}</section>
          <section className="config"><h2>Settings</h2><p className="hint">Read from <code>{d.file}</code>. Edit that file to change them.</p>
            <dl><dt>Brief</dt><dd>{c.brief}</dd>{c.guardrails.length > 0 && <><dt>Never</dt><dd><ul>{c.guardrails.map((g) => <li key={g}>{g}</li>)}</ul></dd></>}
              <dt>Style</dt><dd>{d.style ? `${d.style.name}: ${d.style.description}` : c.style}</dd><dt>Voice</dt><dd>{c.voice.id}, speed {c.voice.speed}</dd>
              <dt>Formats</dt><dd><ul>{c.formats.map((f) => <li key={f.id}><b>{words(f.id)}</b> {f.description}</li>)}</ul></dd>
              <dt>Posts at</dt><dd>{c.schedule.slots.join(", ")} ({c.schedule.timezone}), {c.schedule.days.length === 7 ? "every day" : c.schedule.days.map((n) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][n]).join(", ")}</dd>
              <dt>Length</dt><dd>{c.targetSeconds.min} to {c.targetSeconds.max} seconds</dd>
              <dt>Without you</dt><dd>Ideas are approved after {c.autonomy.autoApproveIdeasAfterHours} hours. {c.autonomy.reviewFinishedVideo ? "Finished videos wait for your review." : "Finished videos post without review."} {c.autonomy.autoReplySimpleComments ? "Simple comments are answered." : "No automatic replies."}</dd>
              {c.hashtags.length > 0 && <><dt>Hashtags</dt><dd>{c.hashtags.map((h) => `#${h}`).join(" ")}</dd></>}</dl></section>
        </aside>
      </div>
    </>
  );
}

function Traits({ d }: { d: ChannelPage }) {
  const measured = d.traits.some((t) => t.rows.some((r) => r.videos));
  return (
    <section><h2>What works</h2>
      <p className="hint">Each bar compares videos that used a choice with a normal video of this channel, the line in the middle. Right is better. With few videos it can be luck. "Leaning" is the share the playbook now gives each choice; a quarter of picks ignore it to keep testing.</p>
      {!measured && <p className="empty">No video is 3 days old yet, so nothing can be compared.</p>}
      {d.traits.length > 0 && <table className="data traits"><thead><tr><th>Choice</th><th className="r">Videos</th><th>Against a normal video</th><th className="r">Median views</th><th className="r">Leaning</th></tr></thead>
        {d.traits.map((t) => <tbody key={t.trait}><tr className="grouprow"><th colSpan={5} scope="rowgroup">{TRAIT[t.trait]}</th></tr>{t.rows.map((r) => <tr key={r.value}><td title={r.note ?? undefined}>{words(r.value)}</td><td className="r">{r.videos}</td><td><ScoreBar row={r} /></td><td className="r">{r.median === null ? <Unknown why="No video yet" /> : num(r.median)}</td><td className="r">{r.share === null ? <Unknown why="Not steered by the playbook" /> : pct(r.share)}</td></tr>)}</tbody>)}
      </table>}
    </section>
  );
}

const RULE = /^- \[R\d+\] \((tentative|supported)\) (.*?) — evidence: (.*)$/;
const lines = (p?: Playbook) => (p?.rules ?? "").split("\n").map((l) => l.trim()).filter((l) => /^[-*] /.test(l));
function Rule({ line }: { line: string }) {
  const m = RULE.exec(line);
  return m ? <span>{m[2]} <small className="muted">{m[1] === "supported" ? "Supported" : "Still a hunch"}: {m[3]}</small></span> : <span>{line.replace(/^[-*] /, "")}</span>;
}
/** Leanings that moved by at least 3 points of share. */
function shifts(now: Playbook, before?: Playbook) {
  if (!before) return [];
  const share = (w: Record<string, number> | undefined, k: string) => { const t = Object.values(w ?? {}).reduce((a, b) => a + b, 0); return t ? (w![k] ?? 0) / t : 0; };
  return Object.keys(now.weights).flatMap((t) => [...new Set([...Object.keys(now.weights[t]!), ...Object.keys(before.weights[t] ?? {})])].map((v) => ({ t, v, a: share(before.weights[t], v), b: share(now.weights[t], v) })))
    .filter((x) => Math.abs(x.b - x.a) >= 0.03).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a));
}

function Playbooks({ id, list }: { id: string; list: Playbook[] }) {
  const [open, setOpen] = useState<number | null>(null), [back, setBack] = useState<Playbook | null>(null), latest = list[0];
  return (
    <section><h2>Playbook</h2>
      {!latest ? <p className="empty">Not written yet. It appears when the system first runs.</p> : <>
        <p className="hint">The rules the writer follows now (version {latest.version}).</p>
        <ul className="rules">{lines(latest).map((l) => <li key={l}><Rule line={l} /></li>)}{!lines(latest).length && <li className="pre">{latest.rules}</li>}</ul>
        <h3>What changed and why</h3>
        <ol className="history">{list.map((p, i) => {
          const prev = list[i + 1], added = lines(p).filter((l) => prev && !lines(prev).includes(l)), removed = lines(prev).filter((l) => !lines(p).includes(l)), moved = shifts(p, prev);
          return (
            <li key={p.version}><div className="line"><b>Version {p.version}</b><span className="muted">{cap(when(p.createdAt))}</span>{i === 0 ? <Status tone="good" icon="ok">In use</Status> : <button className="small" onClick={() => setBack(p)}>Go back to this</button>}
              {added.length + removed.length + moved.length > 0 && <button className="link" aria-expanded={open === p.version} onClick={() => setOpen(open === p.version ? null : p.version)}>{open === p.version ? "Hide details" : "Details"}</button>}</div>
              <p>{p.changeSummary}</p><p className="muted">Why: {p.evidence}</p>
              {open === p.version && <div className="diff">
                {added.map((l) => <p key={l}><Icon name="plus" /><Rule line={l} /></p>)}{removed.map((l) => <p key={l} className="gone"><Icon name="dash" /><Rule line={l} /></p>)}
                {moved.length > 0 && <table className="data"><tbody>{moved.slice(0, 10).map((m) => <tr key={m.t + m.v}><td>{TRAIT[m.t] ?? m.t}: {words(m.v)}</td><td className="r">{pct(m.a)} to <b>{pct(m.b)}</b></td></tr>)}</tbody></table>}</div>}
            </li>);
        })}</ol></>}
      {back && <Dialog title={`Go back to version ${back.version}?`} onClose={() => setBack(null)}><p>New ideas and scripts follow the rules and leanings of version {back.version} again. It is added as a new version, so nothing is lost. Videos already written stay as they are.</p>
        <div className="actions"><button onClick={() => setBack(null)}>Cancel</button><button className="primary" autoFocus onClick={() => { setBack(null); void act("POST", `/channels/${id}/rollback`, { version: back.version }, `Back to the rules of version ${back.version}`); }}>Go back</button></div></Dialog>}
    </section>
  );
}
