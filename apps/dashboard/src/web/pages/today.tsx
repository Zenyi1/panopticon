import { useEffect, useMemo, useRef, useState } from "react";
import type { State, Today as TodayData } from "../../server/data.ts";
import { Horizon } from "../horizon.tsx";
import type { IdeaDraft } from "../idea.tsx";
import { act, many, toast, until, useData, when, words, cap } from "../lib.ts";
import { Consequences, Icon, Loading, Reason, Status, Time, anyConsequence } from "../ui.tsx";
import { Waiting } from "./waiting.tsx";

type IdeaRow = TodayData["ideas"][number];

export function Today({ state, openIdea, resume }: { state: State; openIdea: (d: IdeaDraft) => void; resume: () => void }) {
  const { data, error } = useData<TodayData>("/today", 10_000);
  if (!data) return <Loading error={error} />;
  return (
    <>
      <Headline state={state} data={data} resume={resume} />
      <div className="today">
        <Ideas data={data} state={state} openIdea={openIdea} />
        <Waiting data={data} />
      </div>
    </>
  );
}

const selfPosting = (e: TodayData["upcoming"][number]) => !e.held && e.kind !== "review" && e.kind !== "posted" && e.platforms.some((p) => p.status === "auto" || p.status === "pending");
const byHand = (e: TodayData["upcoming"][number]) => e.kind !== "review" && e.kind !== "posted" && e.platforms.some((p) => p.status === "by_hand" || p.status === "manual_needed");

function Headline({ state, data, resume }: { state: State; data: TodayData; resume: () => void }) {
  const now = Date.now(), soon = data.ideas.filter((i) => !i.held && i.deadline && Date.parse(i.deadline) < now + 86_400_000), posts = data.upcoming.filter(selfPosting), hands = data.upcoming.filter(byHand);
  const yours = state.counts.yours;
  if (!state.channels.length) return <section className="headline"><h1>{state.configError ? "The channel files could not be read." : "No channels yet."}</h1><p>Each channel is one file in the <code>channels</code> folder.</p></section>;
  if (state.neverStarted && state.paused) return (
    <section className="headline first">
      <div>
        <h1>Nothing runs until you press Resume.</h1>
        <p>From then on it works by itself. This is what happens for {state.channels.length === 1 ? state.channels[0]!.name : `your ${state.channels.length} channels`}:</p>
        <ol className="steps">
          <li><b>Within minutes</b> Claude writes ideas for the next few days. They appear here.</li>
          <li><b>You answer, or not</b> An idea nobody answers is approved when its time is up. Each one shows that time.</li>
          <li><b>About 30 hours before a slot</b> the video is written, voiced and animated on this computer.</li>
          <li><b>At the slot</b> it posts to the accounts you connected. For the others you get the video and caption to post by hand.</li>
        </ol>
        <div className="actions left"><button className="primary big" onClick={resume}><Icon name="play" />Resume and start</button><a className="button" href="#/accounts">Set up accounts first</a></div>
      </div>
    </section>
  );
  if (state.paused) return (
    <section className="headline held">
      <h1>Paused. Nothing is made, approved, posted or answered.</h1>
      {anyConsequence(state) ? <><p>When you resume:</p><Consequences r={state.onResume} /></> : <p>When you resume, everything carries on from here. Nothing has become overdue.</p>}
      <div className="actions left"><button className="primary" onClick={resume}><Icon name="play" />Resume</button></div>
    </section>
  );
  if (!state.runner) return (
    <section className="headline held"><h1>Nothing happens by itself right now.</h1><p>Only the dashboard is open. Your decisions are saved, and take effect once Panopticon runs: <code>npm start</code></p></section>
  );
  const parts = [soon.length ? `${many(soon.length, "idea")} ${soon.length === 1 ? "is" : "are"} approved` : "", posts.length ? `${many(posts.length, "video")} ${posts.length === 1 ? "posts" : "post"}` : ""].filter(Boolean);
  return (
    <section className="headline">
      <h1>{parts.length ? <>If you do nothing, {parts.join(" and ")} in the next 24 hours.</> : "Nothing goes out by itself in the next 24 hours."}</h1>
      <p>
        {soon[0] && <>First approval {when(soon[0].deadline!)}. </>}
        {posts[0] && <>First post {when(posts[0].at)}, {posts[0].channelName}. </>}
        {hands.length > 0 && <>{many(hands.length, "video")} also {hands.length === 1 ? "needs" : "need"} you to post by hand on some platforms. </>}
        {yours > 0 ? `${many(yours, "thing")} on the right ${yours === 1 ? "waits" : "wait"} until you act.` : "Nothing else waits for you."}
      </p>
      <Horizon data={data} now={now} />
    </section>
  );
}

function Ideas({ data, state, openIdea }: { data: TodayData; state: State; openIdea: (d: IdeaDraft) => void }) {
  const [channel, setChannel] = useState(""), [selected, setSelected] = useState<Set<string>>(new Set()), [cursor, setCursor] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null), [gone, setGone] = useState<Set<string>>(new Set());
  const lastDone = useRef<string[]>([]);
  // Decided rows leave at once; the next read confirms it.
  const ideas = useMemo(() => data.ideas.filter((i) => !gone.has(i.id) && (!channel || i.channelId === channel)), [data, gone, channel]);
  const picked = ideas.filter((i) => selected.has(i.id)).map((i) => i.id);
  const at = Math.max(0, ideas.findIndex((i) => i.id === cursor)), current = ideas[at];
  const channels = [...new Map(data.ideas.map((i) => [i.channelId, i.channelName]))].sort((a, b) => a[1].localeCompare(b[1]));

  const undo = async (ids: string[]) => {
    const r = await act<{ changed: string[]; goesNow: boolean }>("POST", "/ideas/undo", { ids });
    if (!r) return;
    setGone((g) => new Set([...g].filter((i) => !ids.includes(i))));
    if (!r.changed.length) toast("Too late to undo: production has started", { bad: true });
    else if (r.goesNow) toast("Back on the list. Its time is up, so answer now or it is approved within a minute");
  };
  const decide = async (ids: string[], decision: "approve" | "reject", reason?: string) => {
    if (!ids.length) return;
    const next = ideas.slice(at + 1).find((i) => !ids.includes(i.id)) ?? ideas.findLast((i) => !ids.includes(i.id));
    setGone((g) => new Set([...g, ...ids])); setSelected(new Set()); setRejecting(null);
    if (current && ids.includes(current.id)) setCursor(next?.id ?? null);
    const r = await act<{ changed: string[]; missed: { id: string; why: string }[] }>("POST", "/ideas/decide", { ids, decision, reason });
    if (!r) return setGone((g) => new Set([...g].filter((i) => !ids.includes(i))));
    const verb = decision === "approve" ? "Approved" : "Rejected";
    if (r.changed.length) { lastDone.current = r.changed; toast(`${verb} ${many(r.changed.length, "idea")}`, { undo: () => void undo(r.changed) }); }
    if (r.missed.length) toast(`${many(r.missed.length, "idea")} not changed: ${r.missed[0]!.why}`, { bad: true });
  };
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest("input:not([type=checkbox]), textarea, select, dialog") || document.querySelector("dialog[open]")) return;
      const move = (d: number) => { const n = ideas[Math.min(ideas.length - 1, Math.max(0, at + d))]; if (n) { setCursor(n.id); document.getElementById(n.id)?.scrollIntoView({ block: "nearest" }); } };
      const ids = picked.length ? picked : current ? [current.id] : [];
      const keys: Record<string, () => void> = {
        j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
        a: () => void decide(ids, "approve"), r: () => setRejecting(picked.length ? "bulk" : current?.id ?? null), x: () => current && toggle(current.id),
        e: () => current && openIdea({ edit: current }), u: () => { if (lastDone.current.length) { void undo(lastDone.current); lastDone.current = []; } }, Escape: () => { setSelected(new Set()); setRejecting(null); },
      };
      const f = keys[e.key]; if (f) { e.preventDefault(); f(); }
    };
    document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <section className="ideas" aria-label="Ideas waiting for an answer">
      <div className="sechead">
        <h2>Ideas <span className="count">{ideas.length}</span></h2>
        {channels.length > 1 && <select aria-label="Show ideas for" value={channel} onChange={(e) => { setChannel(e.target.value); setSelected(new Set()); }}><option value="">All channels</option>{channels.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
        {picked.length ? (
          rejecting === "bulk" ? <Reason label={`Reject ${picked.length}`} onSubmit={(r) => void decide(picked, "reject", r)} onClose={() => setRejecting(null)} />
            : <span className="bulk"><b>{picked.length} selected</b><button className="small" onClick={() => setRejecting("bulk")}>Reject</button><button className="small primary" onClick={() => void decide(picked, "approve")}>Approve</button><button className="link" onClick={() => setSelected(new Set())}>Clear</button></span>
        ) : ideas.length > 0 && <span className="keys"><button className="link" onClick={() => setSelected(new Set(ideas.map((i) => i.id)))}>Select all</button><span><kbd>j</kbd><kbd>k</kbd> move</span><span><kbd>a</kbd> approve</span><span><kbd>r</kbd> reject</span><span><kbd>e</kbd> edit</span><span><kbd>x</kbd> select</span><span><kbd>u</kbd> undo</span></span>}
      </div>
      {!ideas.length && <p className="empty">{data.ideas.length && channel ? "None for this channel." : state.paused ? "No ideas waiting. New ones are written after you resume." : "Every idea has an answer. New ones appear here when the next days have open slots."}</p>}
      <ul className="rows">
        {ideas.map((i) => (
          <IdeaItem key={i.id} idea={i} on={current?.id === i.id} selected={selected.has(i.id)} rejecting={rejecting === i.id} paused={state.paused || !state.runner}
            onFocus={() => setCursor(i.id)} onToggle={() => toggle(i.id)} onEdit={() => openIdea({ edit: i })} onReject={(on) => setRejecting(on ? i.id : null)} decide={(d, r) => void decide([i.id], d, r)} />
        ))}
      </ul>
    </section>
  );
}

function IdeaItem({ idea: i, on, selected, rejecting, paused, onFocus, onToggle, onEdit, onReject, decide }: {
  idea: IdeaRow; on: boolean; selected: boolean; rejecting: boolean; paused: boolean; onFocus: () => void; onToggle: () => void; onEdit: () => void; onReject: (on: boolean) => void; decide: (d: "approve" | "reject", reason?: string) => void;
}) {
  const slot = i.plannedFor ?? i.slot;
  return (
    <li id={i.id} className={`idea ${on ? "on" : ""} ${selected ? "selected" : ""}`} onClick={onFocus}
      // Only for the Tab key: expanding a row while the mouse button is down would move the button away from under it.
      onFocus={(e) => { if (e.target.matches(":focus-visible")) onFocus(); }}>
      <input type="checkbox" aria-label={`Select ${i.title}`} checked={selected} onChange={onToggle} />
      {i.held || !i.deadline || paused ? <span className="time held"><b>Held</b><small>{i.held ? "paused" : "not running"}</small></span>
        : <span title={`Approved ${when(i.deadline)} if you do not answer`}><Time iso={i.deadline} tone="auto" sub={until(i.deadline) === "now" ? "any moment" : until(i.deadline)} /></span>}
      <div className="what">
        <h3>{i.title}</h3>
        <p className={on ? "" : "clamp"}>{i.premise}</p>
        <p className="meta"><span>{i.channelName}</span><span>{words(i.traits.format)}</span>{on && <><span>{words(i.traits.hookType)}</span><span>{cap(i.traits.pacing)} pace</span><span>{words(i.traits.endingType)}</span></>}
          {slot && <span>{i.plannedFor ? <Status tone="quiet" icon="pin">Pinned to {when(slot)}</Status> : `Would post ${when(slot)}`}</span>}</p>
        {rejecting && <Reason label="Reject" onSubmit={(r) => decide("reject", r)} onClose={() => onReject(false)} />}
      </div>
      {!rejecting && <div className="do" onClick={(e) => e.stopPropagation()}><button className="plain" onClick={onEdit} aria-label={`Edit ${i.title}`} title="Edit"><Icon name="make" /></button><button onClick={() => onReject(true)} aria-label={`Reject ${i.title}`}>Reject</button><button className="yes" onClick={() => decide("approve")} aria-label={`Approve ${i.title}`}>Approve</button></div>}
    </li>
  );
}
