import { useEffect, useRef, useState, type ReactNode } from "react";
import { PLATFORM, act, cap, clock, many, when } from "./lib.ts";
import type { Entry, State } from "../server/data.ts";

/** Seen from above: cells around a watching point. The centre shows whether the system runs. */
export const Mark = ({ on }: { on: boolean }) => (
  <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
    <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="4.28 2" />
    <circle cx="16" cy="16" r={on ? 4.5 : 3.7} fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth={on ? 0 : 1.6} />
  </svg>
);

const PATHS = {
  ok: "M3.5 8.5l3 3 6-7", no: "M4 4l8 8M12 4l-8 8", warn: "M8 2.5L14.5 13.5h-13zM8 6.5v3.2M8 11.4v.6", clock: "M8 2a6 6 0 100 12A6 6 0 008 2zM8 4.8V8l2.2 1.6",
  hand: "M8 13.5V4M4.5 7.5L8 4l3.5 3.5", pin: "M5.5 2.5h5l-.8 4.2 2.3 2.3H4l2.3-2.3zM8 9v5", plus: "M8 3.5v9M3.5 8h9", eye: "M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8zM8 6.3a1.7 1.7 0 100 3.4 1.7 1.7 0 000-3.4z",
  make: "M2.5 13.5l1-3.2 7-7 2.2 2.2-7 7z", pause: "M5.5 3.5v9M10.5 3.5v9", play: "M5 3.2l7.5 4.8L5 12.8z", dash: "M4 8h8",
};
export const Icon = ({ name }: { name: keyof typeof PATHS }) => <svg className="icon" viewBox="0 0 16 16" aria-hidden="true"><path d={PATHS[name]} /></svg>;

export const Status = ({ tone, icon, children }: { tone: "good" | "warn" | "bad" | "auto" | "you" | "quiet"; icon: keyof typeof PATHS; children: ReactNode }) =>
  <span className={`status ${tone}`}><Icon name={icon} />{children}</span>;

const POST: Record<Entry["platforms"][number]["status"], { icon: keyof typeof PATHS; tone: string; text: string }> = {
  auto: { icon: "clock", tone: "auto", text: "posts by itself" }, pending: { icon: "clock", tone: "auto", text: "waiting for its time" }, by_hand: { icon: "hand", tone: "you", text: "you post it by hand" },
  manual_needed: { icon: "hand", tone: "you", text: "you post it by hand" }, publishing: { icon: "clock", tone: "auto", text: "being processed, often takes several minutes" }, published: { icon: "ok", tone: "good", text: "posted" },
  failed: { icon: "warn", tone: "bad", text: "failed" }, cancelled: { icon: "dash", tone: "quiet", text: "stopped" },
};
export const Platforms = ({ list }: { list: Entry["platforms"] }) => (
  <span className="platforms">{list.map((p) => {
    const s = POST[p.status], label = `${PLATFORM[p.platform].name}: ${s.text}`;
    return <span key={p.platform} className={`plat ${s.tone}`} title={label} aria-label={label}><Icon name={s.icon} />{PLATFORM[p.platform].short}</span>;
  })}</span>
);

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const Unknown = ({ why = "Not reported yet" }: { why?: string }) => <span className="unknown" title={why} aria-label={why}>–</span>;
export function Loading({ error }: { error: string | null }) {
  const [slow, set] = useState(false);
  useEffect(() => { const t = setTimeout(() => set(true), 400); return () => clearTimeout(t); }, []);
  return error ? <p className="notice bad" role="alert"><Icon name="warn" />{error}</p> : slow ? <Empty>Loading…</Empty> : null;
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} className={wide ? "wide" : ""} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-body">
        <header><h2>{title}</h2><button className="plain" onClick={onClose} aria-label="Close"><Icon name="no" /></button></header>
        {children}
      </div>
    </dialog>
  );
}

/** Pause is instant. Resume first says what it sets off, when there is anything. */
export function ResumeDialog({ state, onClose }: { state: State; onClose: () => void }) {
  return (
    <Dialog title="Resume everything?" onClose={onClose}>
      <p>As soon as you resume:</p>
      <Consequences r={state.onResume} />
      <div className="actions"><button onClick={onClose}>Stay paused</button><button className="primary" autoFocus onClick={() => { onClose(); void act("POST", "/pause", { paused: false }, "Running again"); }}>Resume</button></div>
    </Dialog>
  );
}
export const Consequences = ({ r }: { r: State["onResume"] }) => (
  <ul className="plainlist">
    {r.ideas > 0 && <li>{many(r.ideas, "unanswered idea")} {r.ideas === 1 ? "is" : "are"} approved, because the time to answer has passed.</li>}
    {r.posts > 0 && <li>{many(r.posts, "video")} that came due while paused {r.posts === 1 ? "is" : "are"} posted.</li>}
    {r.moved > 0 && <li>{many(r.moved, "video")} more than 3 hours late {r.moved === 1 ? "moves" : "move"} to the next free slot.</li>}
  </ul>
);
export const anyConsequence = (s: State) => s.onResume.ideas + s.onResume.posts + s.onResume.moved > 0;

export function ChannelPause({ id, name, paused, small }: { id: string; name: string; paused: boolean; small?: boolean }) {
  return (
    <button className={small ? "small" : ""} aria-label={`${paused ? "Resume" : "Pause"} ${name}`} title={paused ? "Start making and posting again" : "Stops making, posting and automatic replies for this channel"}
      onClick={() => void act("POST", "/pause", { paused: !paused, channelId: id }, paused ? `${name} is running again` : `${name} is paused, posting included`)}>
      <Icon name={paused ? "play" : "pause"} />{paused ? "Resume" : "Pause"}
    </button>
  );
}

export const slotLabel = (iso: string) => `${cap(when(iso))}`;
export const Time = ({ iso, tone, sub }: { iso: string; tone?: string; sub?: string }) => <span className={`time ${tone ?? ""}`}><b>{clock(iso)}</b>{sub && <small>{sub}</small>}</span>;

export function Reason({ label, onSubmit, onClose }: { label: string; onSubmit: (reason: string) => void; onClose: () => void }) {
  const [v, set] = useState("");
  return (
    <form className="reason" onSubmit={(e) => { e.preventDefault(); onSubmit(v); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <input autoFocus value={v} maxLength={1000} onChange={(e) => set(e.target.value)} placeholder="Why? Optional, but it teaches the system" aria-label="Reason, optional" />
      <button className="danger" type="submit">{label}</button><button type="button" onClick={onClose}>Cancel</button>
    </form>
  );
}
