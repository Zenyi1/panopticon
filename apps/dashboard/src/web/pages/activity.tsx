import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { Text } from "@astryxdesign/core/Text";
import type { Events, State } from "../../server/data.ts";
import { cap, clock, dayName, useData } from "../lib.ts";
import { Block, Empty, Filter, Loading, Muted, Page, Status } from "../ui.tsx";

const WHO: Record<string, string> = { owner: "You", runner: "Runner", studio: "Studio", brain: "Learning", publisher: "Posting", publish: "Posting", dashboard: "Dashboard" };
export function Activity({ state }: { state: State }) {
  const [channel, setChannel] = useState(""), [level, setLevel] = useState(""), [limit, setLimit] = useState(60);
  const { data, error } = useData<Events>(`/events?${new URLSearchParams({ limit: String(limit), ...(channel ? { channelId: channel } : {}), ...(level ? { level } : {}) })}`, 8000);
  const groups: { day: string; events: Events["events"] }[] = [];
  for (const e of data?.events ?? []) { const day = cap(dayName(e.at)); if (groups.at(-1)?.day === day) groups.at(-1)!.events.push(e); else groups.push({ day, events: [e] }); }
  return (
    <Page title="Activity" after={<><Filter label="Channel" all="All channels" value={channel} onChange={setChannel} options={state.channels.map((c) => ({ value: c.id, label: c.name }))} /><Filter label="Kind" all="Everything" value={level} onChange={setLevel} options={[{ value: "problems", label: "Problems only" }]} /></>}>
      <VStack gap={6}>
        {!data ? <Loading error={error} /> : !groups.length ? <Empty>{channel || level ? "Nothing matches." : "Nothing has happened yet."}</Empty> : groups.map((g) => (
          <Block key={g.day} title={g.day}><List hasDividers density="compact" edge="flush">{g.events.map((e) => (
            <ListItem key={e.id} startContent={<HStack gap={3}><Text hasTabularNumbers weight="semibold">{clock(e.at)}</Text><Muted style={{ width: "calc(var(--spacing-12) * 1.8)" }}>{WHO[e.actor] ?? cap(e.actor)}</Muted></HStack>}
              label={<Text>{e.level !== "info" && <><Status tone={e.level === "error" ? "bad" : "warn"} icon="warn">{e.level === "error" ? "Error" : "Warning"}</Status>{" "}</>}{e.message}</Text>}
              endContent={e.channelId && <Link href={`#/channels/${e.channelId}`} color="secondary">{e.channelName}</Link>} />))}</List></Block>))}
        {data?.more && limit < 200 && <HStack><Button label="Show older" onClick={() => setLimit(Math.min(200, limit + 70))} /></HStack>}
      </VStack>
    </Page>
  );
}
