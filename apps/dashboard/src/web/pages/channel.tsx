import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { HStack, LayoutPanel, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { MetadataList, MetadataListItem } from "@astryxdesign/core/MetadataList";
import { Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import type { ChannelPage, State } from "../../server/data.ts";
import { DailyViews, ScoreBar } from "../charts.tsx";
import type { IdeaDraft } from "../idea.tsx";
import { act, cap, num, pct, useData, when, words } from "../lib.ts";
import { Block, ChannelPause, Dialog, Empty, Hint, Icon, Loading, Muted, Page, Status, Titled, Unknown, ZoneNote } from "../ui.tsx";
import { AccountPanel } from "./account.tsx";
import { VideoTable } from "./videos.tsx";

type Playbook = ChannelPage["playbooks"][number];
const TRAIT: Record<string, string> = { format: "Format", hookType: "Opening", topicCluster: "Topic", pacing: "Pace", endingType: "Ending", slot: "Time" };
const Stat = ({ label, value, why, note }: { label: string; value: string | number | null; why?: string; note: string }) => (
  <StackItem size="fill"><Muted display="block">{label}</Muted><Text type="display-3" display="block" hasTabularNumbers>{value === null ? <Unknown why={why} /> : value}</Text><Hint>{note}</Hint></StackItem>
);

export function Channel({ id, state, openIdea }: { id: string; state: State; openIdea: (d: IdeaDraft) => void }) {
  const { data: d, error } = useData<ChannelPage>(`/channels/${id}`, 30_000);
  if (!d || d.config.id !== id) return <Loading error={error} />;
  const c = d.config, s = d.stats, delta = s.views28 !== null && s.viewsPrev28 ? s.views28 / s.viewsPrev28 - 1 : null;
  return (
    <Page title={c.name} after={<><Muted>{c.niche}</Muted>{!c.active ? <Status tone="quiet" icon="dash">Closed</Status> : d.paused ? <Status tone="warn" icon="pause">Paused, posting included</Status> : state.paused ? <Status tone="quiet" icon="pause">Everything is paused</Status> : null}</>}
      actions={<><Button label="Ask for 3 ideas" onClick={() => void act("POST", `/channels/${id}/suggest`, { count: 3 }, "Asked for 3 ideas. They appear in a few minutes")} /><Button label="Add idea" aria-label={`Add idea for ${c.name}`} onClick={() => openIdea({ channelId: id })} />{c.active && <ChannelPause id={id} name={c.name} paused={d.paused} />}</>}
      end={<LayoutPanel width="calc(var(--spacing-12) * 8.5)" padding={5} hasDivider label="Coming up, accounts and settings"><VStack gap={6}>
        <Block title="Coming up">{d.upcoming.length ? <VStack gap={1}><List density="compact" edge="flush">{d.upcoming.map((e) => <ListItem key={e.at} startContent={<Text hasTabularNumbers style={{ width: "calc(var(--spacing-12) * 2.6)" }}>{cap(when(e.at))}</Text>} label={<Text>{e.title}</Text>} />)}</List><ZoneNote /></VStack> : <Empty>Nothing in the next 7 days.</Empty>}<Link href="#/schedule">Open the schedule</Link></Block>
        <Block title="Accounts and earning"><VStack gap={5}>{d.accounts.map((a) => <AccountPanel key={a.platform} a={a} apps={d.apps} />)}</VStack></Block>
        <Settings d={d} />
      </VStack></LayoutPanel>}>
      <VStack gap={8}>
        <HStack gap={6}>
          <Stat label="Views, last 28 days" value={s.views28 === null ? null : num(s.views28)} why="No numbers yet" note={delta === null ? "No earlier period to compare" : `${delta >= 0 ? "Up" : "Down"} ${Math.abs(Math.round(delta * 100))}% on the 28 days before`} />
          <Stat label="Typical video" value={s.median === null ? null : num(s.median)} why="No video is 3 days old yet" note={s.medianOf ? `Median views of ${s.medianOf} videos over 3 days old` : "Needs videos over 3 days old"} />
          <Stat label="Watched on average" value={s.retention === null ? null : pct(s.retention)} note={s.retentionOf ? `From ${s.retentionOf} posts that report it` : "Not reported yet"} />
          <Stat label="Ideas waiting" value={d.ideas} note={d.making ? `${d.making} in production` : "None in production"} />
        </HStack>
        {d.daily ? <DailyViews days={d.daily.slice(-28)} /> : <Block title="Views"><Empty>No numbers yet. They are read from the platforms every 3 hours once something is posted.</Empty></Block>}
        <Traits d={d} />
        <Playbooks id={id} list={d.playbooks} />
        <Block title="Latest videos">{d.videos.length ? <><VideoTable rows={d.videos} hideChannel /><Link href={`#/videos/all/${id}`}>All videos of this channel</Link></> : <Empty>None yet.</Empty>}</Block>
      </VStack>
    </Page>
  );
}

function Settings({ d }: { d: ChannelPage }) {
  const c = d.config;
  return (
    <Block title="Settings"><Hint>Read from <Code>{d.file}</Code>. Edit that file to change them.</Hint>
      <MetadataList columns="single" label={{ position: "top" }}>
        <MetadataListItem label="Brief">{c.brief}</MetadataListItem>
        {c.guardrails.length > 0 && <MetadataListItem label="Never"><List listStyle="disc" density="compact" edge="flush">{c.guardrails.map((g) => <ListItem key={g} label={<Text>{g}</Text>} />)}</List></MetadataListItem>}
        <MetadataListItem label="Style">{d.style ? `${d.style.name}: ${d.style.description}` : c.style}</MetadataListItem>
        <MetadataListItem label="Voice">{c.voice.id}, speed {c.voice.speed}</MetadataListItem>
        <MetadataListItem label="Formats"><List density="compact" edge="flush">{c.formats.map((f) => <ListItem key={f.id} label={words(f.id)} description={<Text type="supporting">{f.description}</Text>} />)}</List></MetadataListItem>
        <MetadataListItem label="Posts at">{c.schedule.slots.join(", ")} ({c.schedule.timezone}), {c.schedule.days.length === 7 ? "every day" : c.schedule.days.map((n) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][n]).join(", ")}</MetadataListItem>
        <MetadataListItem label="Length">{c.targetSeconds.min} to {c.targetSeconds.max} seconds</MetadataListItem>
        <MetadataListItem label="Without you">Ideas are approved after {c.autonomy.autoApproveIdeasAfterHours} hours. {c.autonomy.reviewFinishedVideo ? "Finished videos wait for your review." : "Finished videos post without review."} {c.autonomy.autoReplySimpleComments ? "Simple comments are answered." : "No automatic replies."}</MetadataListItem>
        {c.hashtags.length > 0 && <MetadataListItem label="Hashtags">{c.hashtags.map((h) => `#${h}`).join(" ")}</MetadataListItem>}
      </MetadataList>
    </Block>
  );
}

function Traits({ d }: { d: ChannelPage }) {
  const measured = d.traits.some((t) => t.rows.some((r) => r.videos));
  return (
    <Block title="What works">
      <Hint>Each bar compares videos that used a choice with a normal video of this channel, the line in the middle. Right is better. With few videos it can be luck. "Leaning" is the share the playbook now gives each choice; a quarter of picks ignore it to keep testing.</Hint>
      {!measured && <Empty>No video is 3 days old yet, so nothing can be compared.</Empty>}
      {d.traits.length > 0 && <Table density="compact">
        <TableHeader><TableRow><TableHeaderCell>Choice</TableHeaderCell><TableHeaderCell style={{ textAlign: "end" }}>Videos</TableHeaderCell><TableHeaderCell style={{ width: "36%" }}>Against a normal video</TableHeaderCell><TableHeaderCell style={{ textAlign: "end" }}>Median views</TableHeaderCell><TableHeaderCell style={{ textAlign: "end" }}>Leaning</TableHeaderCell></TableRow></TableHeader>
        {d.traits.map((t) => <TableBody key={t.trait}><TableRow><TableCell colSpan={5} scope="rowgroup"><Text weight="semibold">{TRAIT[t.trait]}</Text></TableCell></TableRow>{t.rows.map((r) => <TableRow key={r.value}><TableCell><Titled title={r.note ?? undefined}>{words(r.value)}</Titled></TableCell><Num>{r.videos}</Num><TableCell><ScoreBar row={r} /></TableCell><Num>{r.median === null ? <Unknown why="No video yet" /> : num(r.median)}</Num><Num>{r.share === null ? <Unknown why="Not steered by the playbook" /> : pct(r.share)}</Num></TableRow>)}</TableBody>)}
      </Table>}
    </Block>
  );
}
const Num = ({ children }: { children: React.ReactNode }) => <TableCell style={{ textAlign: "end" }}><Text hasTabularNumbers>{children}</Text></TableCell>;

const RULE = /^- \[R\d+\] \((tentative|supported)\) (.*?) — evidence: (.*)$/;
const lines = (p?: Playbook) => (p?.rules ?? "").split("\n").map((l) => l.trim()).filter((l) => /^[-*] /.test(l));
/** A rule as it reads in a list: what to do, and why. */
const rule = (line: string) => { const m = RULE.exec(line); return m ? { label: <Text>{m[2]}</Text>, description: `${m[1] === "supported" ? "Supported" : "Still a hunch"}: ${m[3]}` } : { label: <Text>{line.replace(/^[-*] /, "")}</Text> }; };
/** Leanings that moved by at least 3 points of share. */
function shifts(now: Playbook, before?: Playbook) {
  if (!before) return [];
  const share = (w: Record<string, number> | undefined, k: string) => { const t = Object.values(w ?? {}).reduce((a, b) => a + b, 0); return t ? (w![k] ?? 0) / t : 0; };
  return Object.keys(now.weights).flatMap((t) => [...new Set([...Object.keys(now.weights[t]!), ...Object.keys(before.weights[t] ?? {})])].map((v) => ({ t, v, a: share(before.weights[t], v), b: share(now.weights[t], v) })))
    .filter((x) => Math.abs(x.b - x.a) >= 0.03).sort((x, y) => Math.abs(y.b - y.a) - Math.abs(x.b - x.a));
}

function Playbooks({ id, list }: { id: string; list: Playbook[] }) {
  const [open, setOpen] = useState<number | null>(null), [back, setBack] = useState<Playbook | null>(null), latest = list[0];
  if (!latest) return <Block title="Playbook"><Empty>Not written yet. It appears when the system first runs.</Empty></Block>;
  return (
    <Block title="Playbook">
      <Hint>The rules the writer follows now (version {latest.version}).</Hint>
      {lines(latest).length ? <List hasDividers density="compact" edge="flush">{lines(latest).map((l) => <ListItem key={l} {...rule(l)} />)}</List> : <Text style={{ whiteSpace: "pre-wrap" }}>{latest.rules}</Text>}
      <Heading level={3}>What changed and why</Heading>
      <List hasDividers edge="flush">{list.map((p, i) => {
        const prev = list[i + 1], added = lines(p).filter((l) => prev && !lines(prev).includes(l)), removed = lines(prev).filter((l) => !lines(p).includes(l)), moved = shifts(p, prev);
        return (
          <ListItem key={p.version} align="start" label={<HStack gap={3} vAlign="center"><Text weight="semibold">Version {p.version}</Text><Muted>{cap(when(p.createdAt))}</Muted>{i === 0 && <Status tone="good" icon="ok">In use</Status>}</HStack>}
            endContent={<HStack gap={1}>{added.length + removed.length + moved.length > 0 && <Button size="sm" variant="ghost" label={open === p.version ? "Hide details" : "Details"} aria-expanded={open === p.version} onClick={() => setOpen(open === p.version ? null : p.version)} />}{i > 0 && <Button size="sm" label="Go back to this" onClick={() => setBack(p)} />}</HStack>}
            description={<VStack gap={1}><Text color="primary">{p.changeSummary}</Text><Text type="supporting">Why: {p.evidence}</Text>
              {open === p.version && <List density="compact" edge="flush">
                {added.map((l) => <ListItem key={l} startContent={<Icon name="plus" label="Added" />} {...rule(l)} />)}{removed.map((l) => <ListItem key={l} startContent={<Icon name="dash" label="Removed" />} label={<Text color="secondary" hasStrikethrough>{RULE.exec(l)?.[2] ?? l.replace(/^[-*] /, "")}</Text>} />)}
                {moved.slice(0, 10).map((m) => <ListItem key={m.t + m.v} label={`${TRAIT[m.t] ?? m.t}: ${words(m.v)}`} endContent={<Text hasTabularNumbers>{pct(m.a)} to <Text weight="semibold">{pct(m.b)}</Text></Text>} />)}
              </List>}</VStack>} />
        );
      })}</List>
      {back && <Dialog title={`Go back to version ${back.version}?`} onClose={() => setBack(null)} footer={<><Button label="Cancel" onClick={() => setBack(null)} /><Button label="Go back" variant="primary" onClick={() => { setBack(null); void act("POST", `/channels/${id}/rollback`, { version: back.version }, `Back to the rules of version ${back.version}`); }} /></>}>
        <Text>New ideas and scripts follow the rules and leanings of version {back.version} again. It is added as a new version, so nothing is lost. Videos already written stay as they are.</Text></Dialog>}
    </Block>
  );
}
