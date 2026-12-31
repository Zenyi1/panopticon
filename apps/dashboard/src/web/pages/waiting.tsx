import { useState, type ReactNode } from "react";
import type { Today } from "../../server/data.ts";
import { PLATFORM, act, ago, call, copy, toast, when } from "../lib.ts";
import { Icon } from "../ui.tsx";

/** Everything that does not happen by itself. */
export function Waiting({ data }: { data: Today }) {
  const f = data.failures, problems = f.videos.length + f.posts.length + f.accounts.length;
  const none = !problems && !data.reviews.length && !data.handoffs.length && !data.comments.length && !data.proposals.length;
  return (
    <aside className="waiting" aria-label="Waits for you">
      <div className="sechead"><h2>Waits for you</h2><span className="muted">These do not happen by themselves</span></div>
      {none && <p className="empty">Nothing here.</p>}
      <Group title="Problems" items={[
        ...f.accounts.map((a) => <li key={a.id}><p><b>{PLATFORM[a.platform].name} is disconnected</b> <span className="muted">{a.channelName}</span></p><p>{a.error}</p><div className="line"><a className="button small" href={`#/channels/${a.channelId}`}>Open channel</a></div></li>),
        ...f.videos.map((v) => <li key={v.id}><p><b>{v.title}</b> <span className="muted">{v.channelName}, making the video failed</span></p><p>{v.error}</p><div className="line"><button className="small" onClick={() => void act("POST", `/videos/${v.id}/retry`, {}, "Trying again")}>Try again</button><button className="small" onClick={() => void act("POST", `/videos/${v.id}/cancel`, {}, "Dropped")}>Drop it</button><a href={`#/videos/${v.id}`}>Details</a></div></li>),
        ...f.posts.map((p) => <FailedPost key={p.id} p={p} />),
      ]} />
      <Group title="Videos to review" items={data.reviews.map((v) => <li key={v.id}><p><b>{v.title}</b> <span className="muted">{v.channelName}</span></p>{v.failedChecks.length > 0 && <p><Icon name="warn" /> Check did not pass: {v.failedChecks.join(", ")}</p>}<div className="line"><a className="button small primary" href={`#/videos/${v.id}`}>Watch and decide</a></div></li>)} />
      <Group title="Post by hand" items={data.handoffs.map((p) => <Handoff key={p.id} p={p} />)} />
      <Group title="Replies to check" items={data.comments.map((c) => <Reply key={c.id} c={c} />)} />
      <Group title="Proposals" items={data.proposals.map((p) => <li key={p.id}><p><b>{p.title}</b> <span className="muted">{p.channelName ?? "New channel"}</span></p><p>{p.rationale}</p>
        <p className="hint">{p.kind === "close_channel" ? `Approving pauses the channel now, posting included. To close it for good, set active: false in channels/${p.channelId}.yaml. The accounts stay.` : "Approving records your decision. Channel files are changed by you."}</p>
        <div className="line"><button className="small" onClick={() => void act("POST", `/proposals/${p.id}/decide`, { decision: "reject" }, "Proposal rejected")}>Reject</button><button className="small yes" onClick={() => void act("POST", `/proposals/${p.id}/decide`, { decision: "approve" }, p.kind === "close_channel" ? "Approved. The channel is paused" : "Proposal approved")}>{p.kind === "close_channel" ? "Approve and pause" : "Approve"}</button></div></li>)} />
    </aside>
  );
}

function Group({ title, items }: { title: string; items: ReactNode[] }) {
  const [all, set] = useState(false);
  if (!items.length) return null;
  return <section><h3>{title} <span className="count">{items.length}</span></h3><ul>{all ? items : items.slice(0, 4)}</ul>{items.length > 4 && <button className="link" onClick={() => set(!all)}>{all ? "Show fewer" : `Show all ${items.length}`}</button>}</section>;
}

/** Trying again. When the upload broke off half-way the video may be live, so the owner looks first. */
function Again({ p }: { p: { id: string; platform: Today["handoffs"][number]["platform"]; mayBeLive: boolean } }) {
  const [asking, set] = useState(false), name = PLATFORM[p.platform].name;
  const go = () => void act("POST", `/posts/${p.id}/retry`, p.mayBeLive ? { confirmedNotLive: true } : {}, "Back in the queue. It posts by itself, unless paused");
  if (!asking) return <button className="small" onClick={() => (p.mayBeLive ? set(true) : go())}>Try again</button>;
  return <span className="ask"><span>Open {name} and look for this video. If it is there and you post again, it appears twice.</span><span className="line"><button className="small" onClick={() => set(false)}>Cancel</button><button className="small yes" onClick={go}>I looked: it is not there</button></span></span>;
}

function FailedPost({ p }: { p: Today["failures"]["posts"][number] }) {
  return <li><p><b>{p.title}</b> <span className="muted">{p.channelName}, not posted to {PLATFORM[p.platform].name}</span></p><p>{p.error}</p><div className="line"><Again p={p} /></div><Posted id={p.id} platform={p.platform} /></li>;
}

interface Bundle { title: string; caption: string; steps: string[]; warning: string | null }
function Handoff({ p }: { p: Today["handoffs"][number] }) {
  const [bundle, set] = useState<Bundle | null>(null);
  const open = async () => { try { set(await call<Bundle>("GET", `/posts/${p.id}/bundle`)); } catch (e) { toast((e as Error).message, { bad: true }); } };
  return (
    <li><p><b>{p.title}</b> <span className="muted">{p.channelName}</span></p>
      <p>{PLATFORM[p.platform].name}{p.handle ? ` ${p.handle}` : ""}, due {when(p.scheduledFor)}</p>
      {p.mayBeLive && <p className="caution"><Icon name="warn" /> Look on {PLATFORM[p.platform].name} first: this video may already be there.</p>}
      {p.error && <p className="hint">{p.error}</p>}
      {!bundle ? <div className="line"><button className="small yes" onClick={() => void open()}>Post it by hand</button>{p.canRetry && <Again p={p} />}</div> : <>
        {bundle.warning && !p.mayBeLive && <p className="caution"><Icon name="warn" /> {bundle.warning}</p>}
        <div className="line">{p.hasFile && <a className="button small" href={`/api/videos/${p.videoId}/file?download`}>Download video</a>}<button className="small" onClick={() => void copy(bundle.caption, "Caption")}>Copy caption</button>{p.platform === "youtube" && <button className="small" onClick={() => void copy(bundle.title, "Title")}>Copy title</button>}</div>
        <ol className="todo">{bundle.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <Posted id={p.id} platform={p.platform} /></>}
    </li>
  );
}

function Posted({ id, platform }: { id: string; platform: Today["handoffs"][number]["platform"] }) {
  const [url, set] = useState("");
  return <form className="line" onSubmit={(e) => { e.preventDefault(); void act("POST", `/posts/${id}/posted`, { url }, "Marked as posted"); }}><input type="url" required value={url} onChange={(e) => set(e.target.value)} placeholder={`Link to the ${PLATFORM[platform].name} post`} aria-label={`Link to the ${PLATFORM[platform].name} post`} /><button className="small" disabled={!url}>Mark as posted</button></form>;
}

function Reply({ c }: { c: Today["comments"][number] }) {
  const [text, set] = useState(c.suggestedReply ?? ""), [busy, setBusy] = useState(false);
  const save = () => { if (text !== (c.suggestedReply ?? "")) void call("PATCH", `/comments/${c.id}`, { suggestedReply: text }).catch(() => {}); };
  return (
    <li className="comment"><p><b>{c.author}</b> <span className="muted">{PLATFORM[c.platform].name}, {ago(c.createdAt)}, on {c.postUrl ? <a href={c.postUrl} target="_blank" rel="noreferrer">{c.videoTitle ?? "a video"}</a> : c.videoTitle ?? "a video"}</span></p>
      <blockquote>{c.text}</blockquote>
      {c.reason && <p className="hint">Not answered automatically: {c.reason}</p>}
      <textarea rows={2} value={text} maxLength={2000} onChange={(e) => set(e.target.value)} onBlur={save} aria-label={`Reply to ${c.author}`} placeholder="Write a reply" />
      <div className="line"><button className="small" onClick={() => void act("POST", "/comments/ignore", { ids: [c.id] }, "Left without a reply")}>No reply</button>
        <button className="small yes" disabled={busy || !text.trim()} onClick={async () => { setBusy(true); await act("POST", `/comments/${c.id}/reply`, { text }, "Reply sent"); setBusy(false); }}>{busy ? "Sending…" : "Send reply"}</button></div></li>
  );
}
