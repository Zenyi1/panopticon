import { useEffect, useState } from "react";
import type { Idea } from "../../../../packages/core/src/types.ts";
import type { Schedule, State } from "../server/data.ts";
import { act, call, cap, clock, dayName, toast, when, words } from "./lib.ts";
import { Dialog, slotLabel } from "./ui.tsx";

export interface IdeaDraft { channelId?: string; plannedFor?: string | null; edit?: Idea; loose?: Schedule["loose"] }

function useSlots(channelId: string | undefined, version: number) {
  const [s, set] = useState<{ id?: string; list: string[] }>({ list: [] });
  useEffect(() => { let live = true; if (channelId) call<string[]>("GET", `/channels/${channelId}/slots`).then((list) => live && set({ id: channelId, list }), () => {}); return () => { live = false; }; }, [channelId, version]);
  return s.id === channelId ? s.list : null;
}

/** One form for a new idea, for changing an idea, and for filling an empty slot with one that is waiting. */
export function IdeaDialog({ state, draft, onClose }: { state: State; draft: IdeaDraft; onClose: () => void }) {
  const e = draft.edit, active = state.channels.filter((c) => c.active);
  const [channelId, setChannel] = useState(e?.channelId ?? draft.channelId ?? (active.length === 1 ? active[0]!.id : ""));
  const [title, setTitle] = useState(e?.title ?? ""), [premise, setPremise] = useState(e?.premise ?? ""), [format, setFormat] = useState(e?.traits.format ?? "");
  const [slot, setSlot] = useState(e?.plannedFor ?? draft.plannedFor ?? ""), [busy, setBusy] = useState(false), [version, setVersion] = useState(0);
  const slots = useSlots(channelId || undefined, version), channel = state.channels.find((c) => c.id === channelId);
  const options = [...new Set([...(slot ? [slot] : []), ...(slots ?? [])])].sort();
  const loose = (draft.loose ?? []).filter((i) => i.channelId === channelId);

  const save = async (another: boolean) => {
    setBusy(true);
    const body = { title, premise, format: format || undefined, plannedFor: slot || null };
    const ok = e ? await act("PATCH", `/ideas/${e.id}`, { title, premise, ...(format ? { format } : {}), ...(slot !== (e.plannedFor ?? "") ? { plannedFor: slot || null } : {}) }) : await act("POST", "/ideas", { channelId, ...body });
    setBusy(false);
    if (!ok) return;
    toast(e ? "Saved" : slot ? `Planned for ${when(slot)}` : "Added. It takes the next free slot");
    if (!another) return onClose();
    setTitle(""); setPremise(""); setSlot((slots ?? []).find((s) => s > slot) ?? ""); setVersion(version + 1);
    document.querySelector<HTMLInputElement>("#idea-title")?.focus();
  };
  const pin = async (id: string) => { if (await act("PATCH", `/ideas/${id}`, { plannedFor: slot }, `Pinned to ${when(slot)}`)) onClose(); };

  return (
    <Dialog title={e ? "Edit idea" : draft.plannedFor ? `${channel?.name}, ${dayName(draft.plannedFor)} ${clock(draft.plannedFor)}` : "Add an idea"} onClose={onClose}>
      {!e && draft.plannedFor && loose.length > 0 && (
        <section className="pinlist"><h3>Use an idea that is waiting</h3>
          <ul>{loose.map((i) => <li key={i.id}><span><b>{i.title}</b><small className="muted">{i.status === "approved" ? "Approved" : "Not answered yet"} · {words(i.traits.format)}</small></span><button className="small" onClick={() => void pin(i.id)}>Pin here</button></li>)}</ul>
          <h3>Or write a new one</h3>
        </section>
      )}
      <form className="form" onSubmit={(ev) => { ev.preventDefault(); void save(false); }}>
        {!e && !draft.plannedFor && <label>Channel<select required value={channelId} onChange={(ev) => { setChannel(ev.target.value); setFormat(""); setSlot(""); }}><option value="" disabled>Choose a channel</option>{active.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        <label>Title<input id="idea-title" autoFocus required minLength={3} maxLength={100} value={title} onChange={(ev) => setTitle(ev.target.value)} /></label>
        <label>What happens<textarea rows={4} maxLength={4000} required={Boolean(e)} value={premise} onChange={(ev) => setPremise(ev.target.value)} placeholder={e ? "" : "Optional. The writer fills in the rest."} /></label>
        <div className="two">
          <label>Format<select value={format} onChange={(ev) => setFormat(ev.target.value)}>{!e && <option value="">Let the system choose</option>}{channel?.formats.map((f) => <option key={f.id} value={f.id}>{words(f.id)}</option>)}{e && !channel?.formats.some((f) => f.id === format) && <option value={format}>{words(format)}</option>}</select></label>
          <label>When<select value={slot} onChange={(ev) => setSlot(ev.target.value)} disabled={!channelId}><option value="">Next free slot</option>{options.map((s) => <option key={s} value={s}>{slotLabel(s)}</option>)}</select></label>
        </div>
        {channel && format && <p className="hint">{cap(channel.formats.find((f) => f.id === format)?.description ?? "")}</p>}
        {!e && <p className="hint">Your own ideas count as approved. The video is made about 30 hours before its slot.</p>}
        <div className="actions"><button type="button" onClick={onClose}>Cancel</button>{!e && draft.plannedFor && <button type="button" disabled={busy || title.trim().length < 3} onClick={() => void save(true)}>Save and plan the next slot</button>}<button className="primary" disabled={busy}>{e ? "Save" : "Add idea"}</button></div>
      </form>
    </Dialog>
  );
}
