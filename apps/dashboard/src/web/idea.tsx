import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Heading } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Idea } from "../../../../packages/core/src/types.ts";
import type { Schedule, State } from "../server/data.ts";
import { act, call, cap, clock, dayName, toast, when, words } from "./lib.ts";
import { Dialog, Hint, ZoneNote } from "./ui.tsx";

export interface IdeaDraft { channelId?: string; plannedFor?: string | null; edit?: Idea; loose?: Schedule["loose"] }
/** The Selector has no empty value, so "no choice" needs a name. */
const ANY = "-";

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
  const ready = Boolean(channelId) && title.trim().length >= 3 && (!e || premise.trim().length > 0);

  const save = async (another: boolean) => {
    if (!ready || busy) return;
    setBusy(true);
    const body = { title, premise, format: format || undefined, plannedFor: slot || null };
    const ok = e ? await act("PATCH", `/ideas/${e.id}`, { title, premise, ...(format ? { format } : {}), ...(slot !== (e.plannedFor ?? "") ? { plannedFor: slot || null } : {}) }) : await act("POST", "/ideas", { channelId, ...body });
    setBusy(false);
    if (!ok) return;
    toast(e ? "Saved" : slot ? `Planned for ${when(slot)}` : "Added. It takes the next free slot");
    if (!another) return onClose();
    setTitle(""); setPremise(""); setSlot((slots ?? []).find((s) => s > slot) ?? ""); setVersion(version + 1);
    document.querySelector<HTMLInputElement>("#idea input")?.focus();
  };
  const pin = async (id: string) => { if (await act("PATCH", `/ideas/${id}`, { plannedFor: slot }, `Pinned to ${when(slot)}`)) onClose(); };
  const formats = [...(e ? [] : [{ value: ANY, label: "Let the system choose" }]), ...(channel?.formats ?? []).map((f) => ({ value: f.id, label: words(f.id) })), ...(e && !channel?.formats.some((f) => f.id === format) ? [{ value: format, label: words(format) }] : [])];

  return (
    <Dialog form title={e ? "Edit idea" : draft.plannedFor ? `${channel?.name}, ${dayName(draft.plannedFor)} ${clock(draft.plannedFor)}` : "Add an idea"} onClose={onClose} width={560}
      footer={<><Button label="Cancel" variant="ghost" onClick={onClose} />{!e && draft.plannedFor && <Button label="Save and plan the next slot" isDisabled={busy || !ready} onClick={() => void save(true)} />}<Button label={e ? "Save" : "Add idea"} variant="primary" type="submit" form="idea" isDisabled={!ready} isLoading={busy} /></>}>
      <VStack gap={5}>
        {!e && draft.plannedFor && loose.length > 0 && <>
          <List hasDividers density="compact" edge="flush" header={<Heading level={3}>Use an idea that is waiting</Heading>}>{loose.map((i) => <ListItem key={i.id} label={i.title} description={`${i.status === "approved" ? "Approved" : "Not answered yet"} · ${words(i.traits.format)}`} endContent={<Button size="sm" label={`Pin ${i.title} here`} onClick={() => void pin(i.id)}>Pin here</Button>} />)}</List>
          <Heading level={3}>Or write a new one</Heading>
        </>}
        <form id="idea" onSubmit={(ev) => { ev.preventDefault(); void save(false); }}><FormLayout defaultOptionality="required">
          {!e && !draft.plannedFor && <Selector label="Channel" hasSearch={active.length > 8} placeholder="Choose a channel" value={channelId || undefined} options={active.map((c) => ({ value: c.id, label: c.name }))} onChange={(v) => { setChannel(v ?? ""); setFormat(""); setSlot(""); }} />}
          <TextInput label="Title" hasAutoFocus value={title} onChange={(v) => setTitle(v.slice(0, 100))} />
          <TextArea label="What happens" rows={5} htmlMaxLength={4000} isOptional={!e} value={premise} onChange={setPremise} placeholder={e ? "" : "The writer fills in the rest."} />
          <HStack gap={4}>
            <StackItem size="fill"><Selector label="Format" width="100%" value={format || ANY} options={formats} onChange={(v) => setFormat(v === ANY ? "" : v ?? "")} /></StackItem>
            <StackItem size="fill"><Selector label="When" width="100%" isDisabled={!channelId} value={slot || ANY} options={[{ value: ANY, label: "Next free slot" }, ...options.map((s) => ({ value: s, label: cap(when(s)) }))]} onChange={(v) => setSlot(v === ANY ? "" : v ?? "")} /></StackItem>
          </HStack>
          <Hint>{channel && format ? `${cap(channel.formats.find((f) => f.id === format)?.description ?? "")} ` : ""}{!e && "Your own ideas count as approved. The video is made about 30 hours before its slot. "}<ZoneNote /></Hint>
        </FormLayout></form>
      </VStack>
    </Dialog>
  );
}
