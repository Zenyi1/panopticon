import { useState } from "react";
import { Code } from "@astryxdesign/core/Code";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Table, pixel, proportional, useTableSortable, type TableColumn, type TableSortState } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import type { ChannelList, State } from "../../server/data.ts";
import { Spark } from "../charts.tsx";
import { cap, num, useData, when } from "../lib.ts";
import { ChannelPause, Count, Empty, Filter, Hint, Loading, Muted, Page, PlatformMark, Search, Status, Unknown } from "../ui.tsx";

type C = ChannelList["channels"][number];
const attention = (c: C) => c.failed > 0 || c.accounts.some((a) => a.status !== "connected");
const change = (c: C) => (c.views7 !== null && c.viewsPrev7 ? c.views7 / c.viewsPrev7 - 1 : null);
const SORT: Record<string, (c: C) => number | string | null> = {
  name: (c) => c.name.toLowerCase(), next: (c) => c.next, ideas: (c) => c.ideas, views7: (c) => c.views7, change, views28: (c) => c.views28, followers: (c) => c.followers, posted: (c) => c.posted,
  accounts: (c) => c.accounts.filter((a) => a.status === "connected").length,
};
const CONN = { connected: { icon: "ok", tone: "good", text: "connected" }, needs_connection: { icon: "dash", tone: "you", text: "needs connecting" }, not_created: { icon: "dash", tone: "quiet", text: "not set up" }, error: { icon: "warn", tone: "bad", text: "has a problem" } } as const;
export const Marks = ({ list }: { list: { platform: C["accounts"][number]["platform"]; status: keyof typeof CONN; route: string | null }[] }) => (
  <HStack as="span" gap={2}>{list.map((a) => <PlatformMark key={a.platform} platform={a.platform} {...(a.status === "connected" && a.route === "manual" ? { icon: "hand" as const, tone: "you" as const, text: "you post by hand" } : CONN[a.status])} />)}</HStack>
);
const N = ({ children }: { children: string | number }) => <Text hasTabularNumbers>{children}</Text>;

export function Channels({ state }: { state: State }) {
  const { data, error } = useData<ChannelList>("/channels", 30_000);
  const [q, setQ] = useState(""), [only, setOnly] = useState(""), [sort, setSort] = useState<TableSortState>([{ sortKey: "views7", direction: "descending" }]);
  const plugin = useTableSortable<C>({ sort, onSortChange: setSort, allowUnsortedState: false });
  if (!data) return <Loading error={error} />;
  const { sortKey, direction } = sort[0] ?? { sortKey: "name", direction: "ascending" }, by = SORT[sortKey]!;
  const rows = data.channels.filter((c) => `${c.name} ${c.niche}`.toLowerCase().includes(q.trim().toLowerCase()) && (!only ? true : only === "attention" ? attention(c) : only === "paused" ? c.paused : !c.active))
    .sort((a, b) => { const x = by(a), y = by(b); if (x === null || y === null) return Number(x === null) - Number(y === null) || a.name.localeCompare(b.name); return (x < y ? -1 : x > y ? 1 : 0) * (direction === "descending" ? -1 : 1) || a.name.localeCompare(b.name); });
  const columns: TableColumn<C>[] = [
    { key: "name", header: "Channel", sortable: true, width: proportional(1.6, { minWidth: 200 }), renderCell: (c) => <VStack><Link href={`#/channels/${c.id}`} weight="semibold">{c.name}</Link><Hint>{c.niche}</Hint></VStack> },
    { key: "next", header: "Next video", sortable: true, width: proportional(1, { minWidth: 120 }), renderCell: (c) => !c.active ? <Muted>Closed</Muted> : c.paused || state.paused ? <Status tone="quiet" icon="pause">Paused</Status> : c.next ? <N>{cap(when(c.next))}</N> : <Muted>None in 2 days</Muted> },
    { key: "ideas", header: "Ideas", sortable: true, align: "end", width: pixel(80), renderCell: (c) => c.ideas ? <N>{c.ideas}</N> : <Muted>0</Muted> },
    { key: "views7", header: "Views, 7 days", sortable: true, align: "end", width: pixel(130), renderCell: (c) => c.views7 === null ? <Unknown why="No numbers yet" /> : <N>{num(c.views7)}</N> },
    { key: "change", header: "vs week before", sortable: true, align: "end", width: pixel(135), renderCell: (c) => { const d = change(c); return d === null ? <Unknown why="Not enough history" /> : <N>{`${d >= 0 ? "+" : "−"}${Math.abs(Math.round(d * 100))}%`}</N>; } },
    { key: "views28", header: "Views, 28 days", sortable: true, width: pixel(145), renderCell: (c) => c.daily ? <Spark values={c.daily} /> : <Muted>No numbers yet</Muted> },
    { key: "followers", header: "Followers", sortable: true, align: "end", width: pixel(105), renderCell: (c) => c.followers === null ? <Unknown /> : <N>{num(c.followers)}</N> },
    { key: "posted", header: "Posted", sortable: true, align: "end", width: pixel(90), renderCell: (c) => <N>{c.posted}</N> },
    { key: "accounts", header: "Accounts", sortable: true, width: pixel(150), renderCell: (c) => <Marks list={c.accounts} /> },
    { key: "do", header: "Pause", align: "end", width: pixel(126), renderCell: (c) => c.active && <ChannelPause id={c.id} name={c.name} paused={c.paused} size="sm" /> },
  ];
  return (
    <Page title={<Heading level={1}>Channels <Count n={data.channels.length} /></Heading>}
      after={<><Search label="Find a channel" placeholder="Name or niche" value={q} onChange={setQ} /><Filter label="Show" all="All" value={only} onChange={setOnly} options={[{ value: "attention", label: "Needs attention" }, { value: "paused", label: "Paused" }, { value: "inactive", label: "Closed" }]} /></>}
      actions={<Muted>A new channel is a new file in <Code>channels</Code></Muted>}>
      <VStack><Table className="sticky" data={rows} idKey="id" columns={columns} density="compact" hasHover plugins={{ sort: plugin }} emptyState={<Empty>{data.channels.length ? "No channel matches." : "No channel files found."}</Empty>} /></VStack>
    </Page>
  );
}
