import { useMemo, useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { ClickableCard } from "@astryxdesign/core/ClickableCard";
import { Icon as AstryxIcon } from "@astryxdesign/core/Icon";
import { IconButton } from "@astryxdesign/core/IconButton";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Table, pixel, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { Entry, Schedule as ScheduleData, State } from "../../server/data.ts";
import type { IdeaDraft } from "../idea.tsx";
import { act, clock, many, useData, when } from "../lib.ts";
import { Dialog, Empty, Hint, Icon, Loading, Muted, Page, Platforms, Search, Status, ZoneNote } from "../ui.tsx";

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
const long = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });

export function Schedule({ state, openIdea }: { state: State; openIdea: (d: IdeaDraft) => void }) {
  const [week, setWeek] = useState(0), [q, setQ] = useState(""), [open, setOpen] = useState<{ row: Row; entry: Entry } | null>(null);
  const days = useMemo(() => Array.from({ length: 8 }, (_, i) => { const d = monday(week); d.setDate(d.getDate() + i); return d; }), [week]);
  const { data, error, stale } = useData<ScheduleData>(`/schedule?from=${days[0]!.toISOString()}&to=${days[7]!.toISOString()}`);
  const rows = (data?.rows ?? []).filter((r) => r.active && r.name.toLowerCase().includes(q.trim().toLowerCase()));
  const today = new Date().setHours(0, 0, 0, 0), free = rows.reduce((n, r) => n + r.entries.filter((e) => e.kind === "open").length, 0);
  const columns: TableColumn<Row>[] = [
    { key: "name", header: "Channel", width: pixel(170), renderCell: (r) => <VStack gap={1}><Link href={`#/channels/${r.id}`} weight="semibold">{r.name}</Link>{r.paused && !state.paused && <Status tone="quiet" icon="pause">Paused</Status>}{r.review && <Hint>You review each video</Hint>}</VStack> },
    ...days.slice(0, 7).map((d, i): TableColumn<Row> => ({
      key: `d${i}`, header: <Text type="label" color={+d === today ? "accent" : undefined} aria-current={+d === today ? "date" : undefined}>{d.toLocaleDateString("en-GB", { weekday: "short" })} {d.getDate()}{+d === today ? ", today" : ""}</Text>,
      renderCell: (r) => <VStack gap={1}>{r.entries.filter((e) => Date.parse(e.at) >= +d && Date.parse(e.at) < +days[i + 1]!).map((e) => <Slot key={e.at + (e.videoId ?? e.ideaId ?? "")} e={e} name={r.name}
        onClick={() => (e.kind === "open" ? openIdea({ channelId: r.id, plannedFor: e.at, loose: data?.loose }) : setOpen({ row: r, entry: e }))} />)}</VStack>,
    })),
  ];
  return (
    <Page title="Schedule" after={<>
      <HStack gap={1} vAlign="center"><IconButton label="Week before" variant="ghost" icon={<AstryxIcon icon="chevronLeft" />} onClick={() => setWeek(week - 1)} /><Button label="This week" onClick={() => setWeek(0)} isDisabled={week === 0} /><IconButton label="Week after" variant="ghost" icon={<AstryxIcon icon="chevronRight" />} onClick={() => setWeek(week + 1)} isDisabled={week >= 7} /></HStack>
      <Text weight="semibold">{long(days[0]!)} to {long(days[6]!)}</Text></>}
      actions={<>{data && <Muted>{many(free, "open slot")}, {many(data.loose.length, "idea")} not pinned</Muted>}{state.channels.length > 8 && <Search label="Find a channel" value={q} onChange={setQ} />}</>}>
      <VStack gap={4}>
        {state.paused && <Banner status="info" icon={<Icon name="pause" />} title="Paused: nothing here is made or posted until you resume." />}
        <HStack gap={5} vAlign="center" wrap="wrap"><Status tone="auto" icon="clock">Goes ahead by itself</Status><Status tone="you" icon="eye">Needs you</Status><Status tone="quiet" icon="pin">Fixed to its slot</Status>
          <StackItem size="fill"><Text type="supporting">Anything not fixed is where the queue lands today, and can shift. <ZoneNote /></Text></StackItem></HStack>
        {!data ? <Loading error={error} /> : <Table className={`sticky ${stale ? "stale" : ""}`} data={rows} idKey="id" columns={columns} dividers="grid" density="compact" verticalAlign="top" emptyState={<Empty>{q ? "No channel matches." : "No active channels."}</Empty>} />}
      </VStack>
      {open && <EntryDialog {...open} onClose={() => setOpen(null)} />}
    </Page>
  );
}

function Slot({ e, name, onClick }: { e: Entry; name: string; onClick: () => void }) {
  const k = kindOf(e);
  if (e.kind === "open") return <Button variant="ghost" size="sm" width="100%" label={`Open slot for ${name}, ${when(e.at)}. Add an idea`} icon={<Icon name="plus" color="secondary" />} onClick={onClick}><Muted>{clock(e.at)} open</Muted></Button>;
  return (
    <ClickableCard padding={2} variant="muted" className={`entry ${k.tone} ${e.kind}`} label={`${clock(e.at)}, ${k.text}: ${e.title}`} onClick={onClick}>
      <HStack gap={1} vAlign="center"><Text weight="semibold" hasTabularNumbers>{clock(e.at)}</Text><StackItem size="fill" />{e.fixed && e.kind !== "posted" && <Icon name="pin" size="xsm" color="secondary" aria-label="Fixed to this slot" />}</HStack>
      <Status tone={k.tone} icon={k.icon}>{k.text}</Status>
      <Text type="supporting" color="primary" display="block" maxLines={2}>{e.title}</Text>
    </ClickableCard>
  );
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
    <Dialog title={e.title ?? "Slot"} onClose={onClose} footer={<>
      {idea && <><Button label="Reject" onClick={() => void done(act("POST", "/ideas/decide", { ids: [idea], decision: "reject" }, "Rejected"))} />
        {e.fixed ? <Button label="Unpin" onClick={() => void done(act("PATCH", `/ideas/${idea}`, { plannedFor: null }, "Unpinned. It takes the next free slot"))} />
          : <Button label="Pin to this slot" onClick={() => void done(act("PATCH", `/ideas/${idea}`, { plannedFor: e.at }, `Pinned to ${when(e.at)}`))} />}
        {e.kind === "proposed" && <Button label="Approve" variant="primary" onClick={() => void done(act("POST", "/ideas/decide", { ids: [idea], decision: "approve" }, "Approved"))} />}</>}
      {e.videoId && <Button label="Open video" variant="primary" href={`#/videos/${e.videoId}`} />}
    </>}>
      <VStack gap={3}>
        <HStack gap={3} vAlign="center"><Status tone={k.tone} icon={k.icon}>{k.text}</Status><Text>{row.name}, {when(e.at)}{e.fixed ? "" : " (expected)"}</Text></HStack>
        <Text>{row.paused && e.kind !== "posted" ? "Paused: nothing happens until you resume." : outcome}</Text>
        <Platforms list={e.platforms} />
      </VStack>
    </Dialog>
  );
}
