import { useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Code } from "@astryxdesign/core/Code";
import { IconButton } from "@astryxdesign/core/IconButton";
import { Kbd } from "@astryxdesign/core/Kbd";
import { HStack, Layout, LayoutContent, LayoutPanel, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Heading, Text } from "@astryxdesign/core/Text";
import type { State, Today as TodayData } from "../../server/data.ts";
import { Horizon } from "../horizon.tsx";
import type { IdeaDraft } from "../idea.tsx";
import { act, many, toast, until, useData, when, words, cap } from "../lib.ts";
import { Consequences, Count, Empty, Filter, Icon, Loading, Muted, Reason, Status, Time, Titled, ZoneNote, anyConsequence } from "../ui.tsx";
import { Waiting } from "./waiting.tsx";

type IdeaRow = TodayData["ideas"][number];

export function Today({ state, openIdea, resume }: { state: State; openIdea: (d: IdeaDraft) => void; resume: () => void }) {
  const { data, error } = useData<TodayData>("/today", 10_000);
  if (!data) return <Loading error={error} />;
  return (
    <Layout
      content={<LayoutContent padding={6}><VStack gap={6}><Headline state={state} data={data} resume={resume} /><Ideas data={data} state={state} openIdea={openIdea} /></VStack></LayoutContent>}
      end={<LayoutPanel width="calc(var(--spacing-12) * 8.5)" padding={5} hasDivider label="Waits for you"><Waiting data={data} /></LayoutPanel>}
    />
  );
}

const selfPosting = (e: TodayData["upcoming"][number]) => !e.held && e.kind !== "review" && e.kind !== "posted" && e.platforms.some((p) => p.status === "auto" || p.status === "pending");
const byHand = (e: TodayData["upcoming"][number]) => e.kind !== "review" && e.kind !== "posted" && e.platforms.some((p) => p.status === "by_hand" || p.status === "manual_needed");
const Say = ({ title, children }: { title: string; children?: ReactNode }) => <VStack as="section" gap={3}><Heading level={1} textWrap="balance">{title}</Heading>{children}</VStack>;

function Headline({ state, data, resume }: { state: State; data: TodayData; resume: () => void }) {
  const now = Date.now(), soon = data.ideas.filter((i) => !i.held && i.deadline && Date.parse(i.deadline) < now + 86_400_000), posts = data.upcoming.filter(selfPosting), hands = data.upcoming.filter(byHand);
  const yours = state.counts.yours;
  if (!state.channels.length) return <Say title={state.configError ? "The channel files could not be read." : "No channels yet."}><Text>Each channel is one file in the <Code>channels</Code> folder.</Text></Say>;
  if (state.neverStarted && state.paused) return (
    <Say title="Nothing runs until you press Resume.">
      <Text type="large">From then on it works by itself. This is what happens for {state.channels.length === 1 ? state.channels[0]!.name : `your ${state.channels.length} channels`}:</Text>
      <List listStyle="decimal" edge="flush">
        <ListItem label="Within minutes" description="Claude writes ideas for the next few days. They appear here." />
        <ListItem label="You answer, or not" description="An idea nobody answers is approved when its time is up. Each one shows that time." />
        <ListItem label="About 30 hours before a slot" description={`The video is written, voiced and animated${state.hosted ? "" : " on this computer"}.`} />
        <ListItem label="At the slot" description="It posts to the accounts you connected. For the others you get the video and caption to post by hand." />
      </List>
      <HStack gap={2}><Button label="Resume and start" variant="primary" size="lg" icon={<Icon name="play" />} onClick={resume} /><Button label="Set up accounts first" size="lg" href="#/accounts" /></HStack>
    </Say>
  );
  if (state.paused) return (
    <Say title="Paused. Nothing is made, approved, posted or answered.">
      {anyConsequence(state) ? <VStack gap={1}><Text>When you resume:</Text><Consequences r={state.onResume} /></VStack> : <Text>When you resume, everything carries on from here. Nothing has become overdue.</Text>}
      <HStack><Button label="Resume" variant="primary" icon={<Icon name="play" />} onClick={resume} /></HStack>
    </Say>
  );
  if (!state.runner) return <Say title="Nothing happens by itself right now."><Text>Only the dashboard is open. Your decisions are saved, and take effect once Panopticon runs: <Code>npm start</Code></Text></Say>;
  const parts = [soon.length ? `${many(soon.length, "idea")} ${soon.length === 1 ? "is" : "are"} approved` : "", posts.length ? `${many(posts.length, "video")} ${posts.length === 1 ? "posts" : "post"}` : ""].filter(Boolean);
  return (
    <Say title={parts.length ? `If you do nothing, ${parts.join(" and ")} in the next 24 hours.` : "Nothing goes out by itself in the next 24 hours."}>
      <Text textWrap="pretty">
        {soon[0] && <>First approval {when(soon[0].deadline!)}. </>}
        {posts[0] && <>First post {when(posts[0].at)}, {posts[0].channelName}. </>}
        {hands.length > 0 && <>{many(hands.length, "video")} also {hands.length === 1 ? "needs" : "need"} you to post by hand on some platforms. </>}
        {yours > 0 ? `${many(yours, "thing")} on the right ${yours === 1 ? "waits" : "wait"} until you act.` : "Nothing else waits for you."} <ZoneNote />
      </Text>
      <Horizon data={data} now={now} />
    </Say>
  );
}

const KEYS = [["j", "down"], ["k", "up"], ["a", "approve"], ["r", "reject"], ["e", "edit"], ["o", "read all"], ["x", "select"], ["u", "undo"]] as const;
/** Keys belong to whatever control has them first. */
const BUSY = "input:not([type=checkbox]), textarea, select, dialog, [role=dialog], [role=combobox], [role=listbox], [role=radiogroup], [aria-haspopup]";

function Ideas({ data, state, openIdea }: { data: TodayData; state: State; openIdea: (d: IdeaDraft) => void }) {
  const [channel, setChannel] = useState(""), [selected, setSelected] = useState<Set<string>>(new Set()), [cursor, setCursor] = useState<string | null>(null), [full, setFull] = useState<string | null>(null);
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
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest(BUSY) || document.querySelector("dialog[open]")) return;
      const move = (d: number) => { const n = ideas[Math.min(ideas.length - 1, Math.max(0, at + d))]; if (n) { setCursor(n.id); document.getElementById(n.id)?.scrollIntoView({ block: "nearest" }); } };
      const ids = picked.length ? picked : current ? [current.id] : [];
      const keys: Record<string, () => void> = {
        j: () => move(1), ArrowDown: () => move(1), k: () => move(-1), ArrowUp: () => move(-1),
        a: () => void decide(ids, "approve"), r: () => setRejecting(picked.length ? "bulk" : current?.id ?? null), x: () => current && toggle(current.id), o: () => current && setFull(full === current.id ? null : current.id),
        e: () => current && openIdea({ edit: current }), u: () => { if (lastDone.current.length) { void undo(lastDone.current); lastDone.current = []; } }, Escape: () => { setSelected(new Set()); setRejecting(null); },
      };
      const f = keys[e.key]; if (f) { e.preventDefault(); f(); }
    };
    document.addEventListener("keydown", onKey); return () => document.removeEventListener("keydown", onKey);
  });

  return (
    <VStack as="section" gap={1} aria-label="Ideas waiting for an answer">
      <HStack className="pinned" gap={3} vAlign="center" paddingBlock={2}>
        <Heading level={2}>Ideas <Count n={ideas.length} /></Heading>
        {channels.length > 1 && <Filter label="Show ideas for" all="All channels" value={channel} onChange={(v) => { setChannel(v); setSelected(new Set()); }} options={channels.map(([value, label]) => ({ value, label }))} />}
        <StackItem size="fill">{picked.length ? (
          rejecting === "bulk" ? <Reason label={`Reject ${picked.length}`} onSubmit={(r) => void decide(picked, "reject", r)} onClose={() => setRejecting(null)} />
            : <HStack gap={2} vAlign="center" hAlign="end"><Text weight="semibold">{picked.length} selected</Text><Button label="Clear" variant="ghost" onClick={() => setSelected(new Set())} /><Button label="Reject" onClick={() => setRejecting("bulk")} /><Button label="Approve" variant="primary" onClick={() => void decide(picked, "approve")} /></HStack>
        ) : ideas.length > 0 && <HStack gap={3} vAlign="center" hAlign="end">{KEYS.map(([k, what]) => <HStack key={k} gap={1} vAlign="center"><Kbd keys={k} /><Text type="supporting">{what}</Text></HStack>)}<Button label="Select all" variant="ghost" size="sm" onClick={() => setSelected(new Set(ideas.map((i) => i.id)))} /></HStack>}</StackItem>
      </HStack>
      {!ideas.length && <Empty>{data.ideas.length && channel ? "None for this channel." : !state.channels.length ? "They appear here once there are channels." : state.neverStarted ? "No ideas yet. They are written within minutes of starting." : state.paused ? "No ideas waiting. New ones are written after you resume." : "Every idea has an answer. New ones appear here when the next days have open slots."}</Empty>}
      <List hasDividers edge="outset">
        {ideas.map((i) => (
          <IdeaItem key={i.id} idea={i} on={current?.id === i.id} selected={selected.has(i.id)} rejecting={rejecting === i.id} paused={state.paused || !state.runner} full={full === i.id} onFull={(on) => setFull(on ? i.id : null)}
            onFocus={() => setCursor(i.id)} onToggle={() => toggle(i.id)} onEdit={() => openIdea({ edit: i })} onReject={(on) => setRejecting(on ? i.id : null)} decide={(d, r) => void decide([i.id], d, r)} />
        ))}
      </List>
    </VStack>
  );
}

/** Longer than this does not fit in two lines of the list. */
const LONG = 190;
function IdeaItem({ idea: i, on, selected, rejecting, paused, full, onFull, onFocus, onToggle, onEdit, onReject, decide }: {
  idea: IdeaRow; on: boolean; selected: boolean; rejecting: boolean; paused: boolean; full: boolean; onFull: (on: boolean) => void; onFocus: () => void; onToggle: () => void; onEdit: () => void; onReject: (on: boolean) => void; decide: (d: "approve" | "reject", reason?: string) => void;
}) {
  const slot = i.plannedFor ?? i.slot;
  const facts = [i.channelName, words(i.traits.format), words(i.traits.hookType), `${cap(i.traits.pacing)} pace`, words(i.traits.endingType), slot && !i.plannedFor ? `Would post ${when(slot)}` : ""].filter(Boolean).join(" · ");
  return (
    <ListItem id={i.id} align="start" isSelected={on} onPointerDown={onFocus}
      // Only for the Tab key: the pointer has its own handler.
      onFocus={(e: FocusEvent<HTMLElement>) => { if (e.target.matches(":focus-visible")) onFocus(); }}
      startContent={<HStack gap={3} vAlign="start">
        <CheckboxInput label={`Select ${i.title}`} isLabelHidden value={selected} onChange={onToggle} />
        <Titled title={i.deadline && !i.held && !paused ? `Approved ${when(i.deadline)} if you do not answer` : undefined}><VStack width="calc(var(--spacing-12) * 1.6)">
          {i.held || !i.deadline || paused ? <><Muted type="large">Held</Muted><Text type="supporting">{i.held ? "paused" : "not running"}</Text></> : <Time iso={i.deadline} tone="auto" sub={until(i.deadline) === "now" ? "any moment" : until(i.deadline)} />}
        </VStack></Titled>
      </HStack>}
      label={<Text type="large" weight="semibold">{i.title}</Text>}
      description={<VStack gap={1}>
        <Text color="primary" maxLines={full ? undefined : 2} textWrap="pretty">{i.premise}</Text>
        {i.premise.length > LONG && <HStack><Button label={full ? "Show less" : "Show all"} variant="ghost" size="sm" aria-expanded={full} onClick={() => onFull(!full)} /></HStack>}
        <HStack gap={2} wrap="wrap"><Text type="supporting">{facts}</Text>{slot && i.plannedFor && <Status tone="quiet" icon="pin">Pinned to {when(slot)}</Status>}</HStack>
        {rejecting && <Reason label="Reject" onSubmit={(r) => decide("reject", r)} onClose={() => onReject(false)} />}
      </VStack>}
      endContent={!rejecting && <HStack gap={1}><IconButton label={`Edit ${i.title}`} tooltip="Edit" variant="ghost" icon={<Icon name="make" />} onClick={onEdit} /><Button label={`Reject ${i.title}`} onClick={() => onReject(true)}>Reject</Button><Button label={`Approve ${i.title}`} onClick={() => decide("approve")}>Approve</Button></HStack>}
    />
  );
}
