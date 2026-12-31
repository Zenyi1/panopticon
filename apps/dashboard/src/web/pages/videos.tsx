import { useEffect, useState } from "react";
import type { VideoStatus } from "../../../../../packages/core/src/types.ts";
import type { State, VideoDetail, VideoList } from "../../server/data.ts";
import { STAGE, act, cap, num, pct, useData, when, words } from "../lib.ts";
import { Dialog, Icon, Loading, Platforms, Reason, Status, Unknown } from "../ui.tsx";

type Row = VideoList["videos"][number];
const STAGES: VideoStatus[] = ["scripting", "voicing", "rendering", "checking", "review", "ready", "scheduled", "published", "failed", "rejected"];
type Look = [Parameters<typeof Status>[0]["tone"], Parameters<typeof Status>[0]["icon"]];
const LOOK: Record<VideoStatus, Look> = {
  scripting: ["auto", "make"], voicing: ["auto", "make"], rendering: ["auto", "make"], checking: ["auto", "make"], review: ["you", "eye"], ready: ["auto", "clock"], scheduled: ["auto", "clock"], published: ["good", "ok"], failed: ["bad", "warn"], rejected: ["quiet", "dash"],
};
/** "Scheduled" covers everything until the last platform is done, so say which part it is in. */
function Stage({ v }: { v: Pick<Row, "status" | "posts" | "progress"> }) {
  const has = (s: string) => v.posts.some((p) => p.status === s);
  if (v.status === "scheduled" && has("publishing")) return <span title="The platforms are processing it. This often takes several minutes."><Status tone="auto" icon="clock">Being posted</Status></span>;
  if (v.status === "scheduled" && !has("pending") && has("manual_needed")) return <Status tone="you" icon="hand">Post by hand</Status>;
  return <Status tone={LOOK[v.status][0]} icon={LOOK[v.status][1]}>{STAGE[v.status]}{v.progress ? ` ${pct(v.progress)}` : ""}</Status>;
}

export function Videos({ state, channelId }: { state: State; channelId?: string }) {
  const [stage, setStage] = useState<VideoStatus | "">(""), [q, setQ] = useState(""), [limit, setLimit] = useState(50), [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  const { data, error, stale } = useData<VideoList>(`/videos?${new URLSearchParams({ limit: String(limit), ...(stage ? { status: stage } : {}), ...(channelId ? { channelId } : {}), ...(search ? { search } : {}) })}`);
  return (
    <>
      <div className="pagehead"><h1>Videos</h1><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Title" aria-label="Find a video" />
        <select value={channelId ?? ""} aria-label="Channel" onChange={(e) => { location.hash = e.target.value ? `#/videos/all/${e.target.value}` : "#/videos"; }}><option value="">All channels</option>{state.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
      <div className="stages" role="group" aria-label="Filter by stage">{STAGES.map((s) => <button key={s} aria-pressed={stage === s} onClick={() => setStage(stage === s ? "" : s)}><b>{data?.counts[s] ?? 0}</b>{STAGE[s]}</button>)}</div>
      {!data ? <Loading error={error} /> : data.videos.length ? <div className={stale ? "stale" : ""}><VideoTable rows={data.videos} />{data.more && limit < 450 && <p><button onClick={() => setLimit(limit + 100)}>Show more</button></p>}</div>
        : <p className="empty">{stage || q || channelId ? "No video matches." : "No videos yet. The first one is made about 30 hours before its slot."}</p>}
    </>
  );
}

export function VideoTable({ rows, hideChannel }: { rows: Row[]; hideChannel?: boolean }) {
  return (
    <table className="data list"><thead><tr><th>Video</th>{!hideChannel && <th>Channel</th>}<th>Stage</th><th>Slot</th><th>Platforms</th><th className="r">Views</th></tr></thead>
      <tbody>{rows.map((v) => <tr key={v.id}><td><a className="strong" href={`#/videos/${v.id}`}>{v.title}</a></td>{!hideChannel && <td><a className="quiet" href={`#/channels/${v.channelId}`}>{v.channelName}</a></td>}<td><Stage v={v} /></td>
        <td className="nowrap">{v.scheduledFor ? cap(when(v.scheduledFor)) : <span className="muted">Not yet</span>}</td><td>{v.posts.length ? <Platforms list={v.posts} /> : <span className="muted">Not yet</span>}</td><td className="r">{v.views === null ? <Unknown why="No numbers yet" /> : num(v.views)}</td></tr>)}</tbody></table>
  );
}

export function VideoPage({ id, state }: { id: string; state: State }) {
  const { data: v, error } = useData<VideoDetail>(`/videos/${id}`);
  const [rejecting, setRejecting] = useState(false), [stop, setStop] = useState(false);
  if (!v || v.id !== id) return <Loading error={error} />;
  const paused = state.paused || state.channels.find((c) => c.id === v.channelId)?.paused, pending = v.posts.some((p) => p.status === "pending"), posting = v.posts.some((p) => p.status === "publishing"), hand = v.posts.some((p) => p.status === "manual_needed");
  const line: Record<VideoStatus, string> = {
    scripting: "Being made now.", voicing: "Being made now.", rendering: "Being made now.", checking: "Being made now.", published: "",
    review: "Waits for you. It does not post until you approve it.", ready: "Finished. It gets the next free slot by itself.",
    scheduled: posting ? "The platforms are processing it. This often takes several minutes." : pending ? `Goes out ${when(v.scheduledFor!)}. Platforms without a connection are handed to you then.` : hand ? "Waits for you to post it by hand. The steps are on Today." : "",
    failed: v.error ?? "It failed.", rejected: "Stopped. It will not be posted.",
  };
  const M = ({ x }: { x: number | null | undefined }) => <td className="r">{x === null || x === undefined ? <Unknown /> : num(x)}</td>;
  return (
    <>
      <div className="pagehead"><h1>{v.title}</h1><a className="quiet muted" href={`#/channels/${v.channelId}`}>{v.channelName}</a><Stage v={v} /></div>
      <div className="videopage">
        <div className="player">{v.hasFile ? <video controls playsInline preload="metadata" src={`/api/videos/${id}/file`} poster={v.hasThumb ? `/api/videos/${id}/thumb` : undefined} /> : <div className="novideo">No video file{["failed", "rejected"].includes(v.status) ? "" : " yet"}</div>}
          {v.hasFile && <a className="button" href={`/api/videos/${id}/file?download`}>Download</a>}</div>
        <div>
          {(line[v.status] || rejecting) && <section className="decision"><p>{paused && (v.status === "ready" || pending) ? "Paused: it does not post until you resume." : line[v.status]}</p>
            {rejecting ? <Reason label="Reject video" onClose={() => setRejecting(false)} onSubmit={(reason) => { setRejecting(false); void act("POST", `/videos/${id}/decide`, { decision: "reject", reason }, "Rejected. It will not be posted"); }} /> :
              <div className="actions left">
                {v.status === "review" && <><button onClick={() => setRejecting(true)}>Reject</button><button className="primary" onClick={() => void act("POST", `/videos/${id}/decide`, { decision: "approve" }, "Approved. It takes the next free slot")}>Approve for posting</button></>}
                {v.status === "failed" && <button className="primary" onClick={() => void act("POST", `/videos/${id}/retry`, {}, "Trying again")}>Try again</button>}
                {(v.status === "ready" || v.status === "failed" || (v.status === "scheduled" && pending)) && <button onClick={() => setStop(true)}>Do not post</button>}
              </div>}</section>}
          {v.postDetails.length > 0 && <section><h2>Posts</h2><table className="data"><thead><tr><th>Platform</th><th>When</th><th className="r">Views</th><th className="r">Likes</th><th className="r">Comments</th><th className="r">Shares</th><th className="r">Watched</th></tr></thead>
            <tbody>{v.postDetails.map((p) => <tr key={p.id}><td><Platforms list={[{ platform: p.platform, status: p.status, url: p.url }]} /> {p.url ? <a href={p.url} target="_blank" rel="noreferrer">Open post</a> : p.status === "publishing" ? <span className="muted">Being processed</span> : p.error ? <span>{p.error}</span> : null}</td><td className="nowrap">{cap(when(p.publishedAt ?? p.scheduledFor))}</td><M x={p.metrics?.views} /><M x={p.metrics?.likes} /><M x={p.metrics?.comments} /><M x={p.metrics?.shares} /><td className="r">{p.metrics?.retention == null ? <Unknown /> : pct(p.metrics.retention > 2 ? p.metrics.retention / 100 : p.metrics.retention)}</td></tr>)}</tbody></table>
            <p className="hint">A dash means the platform has not reported it.</p></section>}
          <section><h2>Quality checks</h2>{v.quality ? <ul className="checks">{v.quality.checks.map((c) => <li key={c.name}><Status tone={c.passed ? "good" : "bad"} icon={c.passed ? "ok" : "warn"}>{c.name}</Status><span>{c.detail}</span></li>)}</ul> : <p className="empty">Not checked yet.</p>}</section>
          <section><h2>Script</h2>{v.script ? <><p>{v.script.description}</p><ol className="script">{v.script.beats.map((b) => <li key={b.id}><p>{b.narration}</p><small className="muted">{words(b.scene.template)}</small></li>)}</ol></> : <p className="empty">Not written yet.</p>}</section>
          <section><h2>Where it came from</h2><p>{v.idea?.premise ?? "No idea recorded."}</p><p className="meta">{v.idea && <span>{v.idea.source === "user" ? "Your idea" : v.idea.decidedBy === "timeout" ? "Approved because nobody answered" : "Approved by you"}</span>}<span>{words(v.traits.format)}</span><span>{words(v.traits.hookType)}</span><span>{cap(v.traits.pacing)} pace</span><span>Playbook version {v.playbookVersion}</span></p>{v.idea?.feedback && <p>Your feedback: {v.idea.feedback}</p>}</section>
          {v.comments.length > 0 && <section><h2>Comments</h2><ul className="plainrows">{v.comments.map((c) => <li key={c.id}><b>{c.author}</b><span>{c.text}{c.reply && <small className="muted"> Replied: {c.reply}</small>}</span></li>)}</ul></section>}
        </div>
      </div>
      {stop && <Dialog title="Do not post this video?" onClose={() => setStop(false)}><p>It is removed from the schedule. A platform where posting has already started is not affected. This cannot be undone here.</p><div className="actions"><button autoFocus onClick={() => setStop(false)}>Keep it</button><button className="danger" onClick={() => { setStop(false); void act<{ left: number }>("POST", `/videos/${id}/cancel`, {}, "Stopped"); }}><Icon name="no" />Do not post</button></div></Dialog>}
    </>
  );
}
