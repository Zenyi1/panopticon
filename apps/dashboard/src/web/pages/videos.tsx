import { useEffect, useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, LayoutPanel, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Tab, TabList } from "@astryxdesign/core/TabList";
import { Table, pixel, proportional, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import type { VideoStatus } from "../../../../../packages/core/src/types.ts";
import type { State, VideoDetail, VideoList } from "../../server/data.ts";
import { STAGE, act, cap, num, pct, useData, when, words } from "../lib.ts";
import { Block, Dialog, Empty, Filter, Hint, Icon, Loading, Muted, Page, Platforms, Reason, Search, Status, Unknown, ZoneNote } from "../ui.tsx";

type Row = VideoList["videos"][number];
const STAGES: VideoStatus[] = ["scripting", "voicing", "rendering", "checking", "review", "ready", "scheduled", "published", "failed", "rejected"];
const WORKING: VideoStatus[] = ["scripting", "voicing", "rendering", "checking"];
type Look = [Parameters<typeof Status>[0]["tone"], Parameters<typeof Status>[0]["icon"]];
const LOOK: Record<VideoStatus, Look> = {
  scripting: ["auto", "make"], voicing: ["auto", "make"], rendering: ["auto", "make"], checking: ["auto", "make"], review: ["you", "eye"], ready: ["auto", "clock"], scheduled: ["auto", "clock"], published: ["good", "ok"], failed: ["bad", "warn"], rejected: ["quiet", "dash"],
};
/** "Scheduled" covers everything until the last platform is done, so say which part it is in. */
function Stage({ v }: { v: Pick<Row, "status" | "posts" | "progress"> }) {
  const has = (s: string) => v.posts.some((p) => p.status === s);
  if (v.status === "scheduled" && has("publishing")) return <Status tone="auto" icon="clock">Being posted</Status>;
  if (v.status === "scheduled" && !has("pending") && has("manual_needed")) return <Status tone="you" icon="hand">Post by hand</Status>;
  return <Status tone={LOOK[v.status][0]} icon={LOOK[v.status][1]}>{STAGE[v.status]}{v.progress !== null ? ` ${pct(v.progress)}` : ""}</Status>;
}

export function Videos({ state, channelId }: { state: State; channelId?: string }) {
  const [stage, setStage] = useState<VideoStatus | "all">("all"), [q, setQ] = useState(""), [limit, setLimit] = useState(50), [search, setSearch] = useState("");
  useEffect(() => { const t = setTimeout(() => setSearch(q.trim()), 200); return () => clearTimeout(t); }, [q]);
  const { data, error, stale } = useData<VideoList>(`/videos?${new URLSearchParams({ limit: String(limit), ...(stage !== "all" ? { status: stage } : {}), ...(channelId ? { channelId } : {}), ...(search ? { search } : {}) })}`);
  const all = Object.values(data?.counts ?? {}).reduce((a, b) => a + b, 0), n = (x: number) => <Muted hasTabularNumbers>{x}</Muted>;
  return (
    <Page title="Videos" after={<><Search label="Find a video" placeholder="Title" value={q} onChange={setQ} /><Filter label="Channel" all="All channels" value={channelId ?? ""} onChange={(v) => { location.hash = v ? `#/videos/all/${v}` : "#/videos"; }} options={state.channels.map((c) => ({ value: c.id, label: c.name }))} /></>}>
      <VStack gap={4}>
        <TabList value={stage} onChange={(v) => setStage(v as typeof stage)} hasDivider edge="outset" aria-label="Filter by stage"><Tab value="all" label="All" endContent={n(all)} />{STAGES.map((s) => <Tab key={s} value={s} label={STAGE[s]} endContent={n(data?.counts[s] ?? 0)} />)}</TabList>
        {!data ? <Loading error={error} /> : <VideoTable rows={data.videos} stale={stale} none={stage !== "all" || q || channelId ? "No video matches." : "No videos yet. The first one is made about 30 hours before its slot."} />}
        {data?.more && limit < 450 && <HStack><Button label="Show more" onClick={() => setLimit(limit + 100)} /></HStack>}
      </VStack>
    </Page>
  );
}

export function VideoTable({ rows, hideChannel, stale, none = "" }: { rows: Row[]; hideChannel?: boolean; stale?: boolean; none?: string }) {
  const columns: TableColumn<Row>[] = [
    { key: "title", header: "Video", width: proportional(2.4), renderCell: (v) => <Link href={`#/videos/${v.id}`} weight="semibold">{v.title}</Link> },
    ...(hideChannel ? [] : [{ key: "channelName", header: "Channel", width: proportional(1.2), renderCell: (v: Row) => <Link href={`#/channels/${v.channelId}`} color="secondary">{v.channelName}</Link> }]),
    { key: "status", header: "Stage", width: proportional(1, { minWidth: 130 }), renderCell: (v) => <Stage v={v} /> },
    { key: "scheduledFor", header: "Slot", width: proportional(0.9, { minWidth: 120 }), renderCell: (v) => v.scheduledFor ? <Text hasTabularNumbers>{cap(when(v.scheduledFor))}</Text> : <Muted>Not yet</Muted> },
    { key: "posts", header: "Platforms", width: pixel(150), renderCell: (v) => v.posts.length ? <Platforms list={v.posts} /> : <Muted>Not yet</Muted> },
    { key: "views", header: "Views", align: "end", width: pixel(80), renderCell: (v) => v.views === null ? <Unknown why="No numbers yet" /> : <Text hasTabularNumbers>{num(v.views)}</Text> },
  ];
  return <Table className={stale ? "sticky stale" : hideChannel ? "" : "sticky"} data={rows} idKey="id" columns={columns} density="compact" hasHover emptyState={<HStack paddingInline={hideChannel ? 0 : 6}><Empty>{none}</Empty></HStack>} />;
}

export function VideoPage({ id, state }: { id: string; state: State }) {
  const { data: v, error } = useData<VideoDetail>(`/videos/${id}`);
  const [rejecting, setRejecting] = useState(false), [stop, setStop] = useState(false);
  if (!v || v.id !== id) return <Loading error={error} />;
  const paused = state.paused || state.channels.find((c) => c.id === v.channelId)?.paused, pending = v.posts.some((p) => p.status === "pending"), posting = v.posts.some((p) => p.status === "publishing"), hand = v.posts.some((p) => p.status === "manual_needed");
  const line: Record<VideoStatus, string> = {
    scripting: "Being made now.", voicing: "Being made now.", rendering: "Being made now.", checking: "Being made now.", published: "",
    review: "Waits for you. It does not post until you approve it.", ready: "Finished. It gets the next free slot by itself.",
    scheduled: posting ? "The platforms are processing it. This often takes several minutes." : pending ? `Goes out ${when(v.scheduledFor!)}. Platforms without a connection are handed to you then.` : hand ? "Waits for you to post it by hand. The steps are on Today." : "",
    failed: v.error ?? "It failed.", rejected: "Stopped. It will not be posted.",
  };
  const say = !line[v.status] ? "" : paused && (v.status === "ready" || pending) ? "Paused: it does not post until you resume." : paused && WORKING.includes(v.status) ? "Paused: the next step waits until you resume." : line[v.status];
  const origin = [v.idea && (v.idea.source === "user" ? "Your idea" : v.idea.decidedBy === "timeout" ? "Approved because nobody answered" : "Approved by you"), words(v.traits.format), words(v.traits.hookType), `${cap(v.traits.pacing)} pace`, words(v.traits.endingType), `Playbook version ${v.playbookVersion}`].filter(Boolean).join(" · ");
  return (
    <Page title={v.title} after={<><Link href={`#/channels/${v.channelId}`} color="secondary">{v.channelName}</Link><Stage v={v} /></>}
      end={<LayoutPanel width="calc(var(--spacing-12) * 7)" padding={5} hasDivider label="The video"><VStack gap={3}>
        {v.hasFile ? <video className="player" controls playsInline preload="metadata" src={`/api/videos/${id}/file`} poster={v.hasThumb ? `/api/videos/${id}/thumb` : undefined} /> : <VStack className="player" hAlign="center" vAlign="center"><Muted>No video file{["failed", "rejected"].includes(v.status) ? "" : " yet"}</Muted></VStack>}
        {v.hasFile && <Button label="Download" href={`/api/videos/${id}/file?download`} />}
      </VStack></LayoutPanel>}>
      <VStack gap={8}>
        {(say || rejecting) && <VStack gap={3}><Text type="large">{say} {v.status === "scheduled" && pending && !paused && <ZoneNote />}</Text>
          {v.progress !== null && <ProgressBar label="Drawing the animation" value={v.progress} max={1} hasValueLabel formatValueLabel={(x) => pct(x)} />}
          {rejecting ? <Reason label="Reject video" onClose={() => setRejecting(false)} onSubmit={(reason) => { setRejecting(false); void act("POST", `/videos/${id}/decide`, { decision: "reject", reason }, "Rejected. It will not be posted"); }} /> :
            <HStack gap={2}>
              {v.status === "review" && <><Button label="Approve for posting" variant="primary" onClick={() => void act("POST", `/videos/${id}/decide`, { decision: "approve" }, "Approved. It takes the next free slot")} /><Button label="Reject" onClick={() => setRejecting(true)} /></>}
              {v.status === "failed" && <Button label="Try again" variant="primary" onClick={() => void act("POST", `/videos/${id}/retry`, {}, "Trying again")} />}
              {(v.status === "ready" || v.status === "failed" || (v.status === "scheduled" && pending)) && <Button label="Do not post" onClick={() => setStop(true)} />}
            </HStack>}</VStack>}
        {v.postDetails.length > 0 && <Posts list={v.postDetails} />}
        <Block title="Quality checks">{v.quality ? <List hasDividers density="compact" edge="flush">{v.quality.checks.map((c) => <ListItem key={c.name} label={<Status tone={c.passed ? "good" : "bad"} icon={c.passed ? "ok" : "warn"}>{c.name}</Status>} endContent={<Muted>{c.detail}</Muted>} />)}</List> : <Empty>Not checked yet.</Empty>}</Block>
        <Block title="Script">{v.script ? <><Muted>{v.script.description}</Muted><Beats beats={v.script.beats} /></> : <Empty>Not written yet.</Empty>}</Block>
        <Block title="Where it came from"><Text>{v.idea?.premise ?? "No idea recorded."}</Text><Hint>{origin}</Hint>{v.idea?.feedback && <Text>Your feedback: {v.idea.feedback}</Text>}</Block>
        {v.comments.length > 0 && <Block title="Comments"><List hasDividers edge="flush">{v.comments.map((c) => <ListItem key={c.id} label={c.author} description={<VStack><Text color="primary">{c.text}</Text>{c.reply && <Hint>Replied: {c.reply}</Hint>}</VStack>} />)}</List></Block>}
      </VStack>
      {stop && <Dialog title="Do not post this video?" onClose={() => setStop(false)} footer={<><Button label="Keep it" onClick={() => setStop(false)} /><Button label="Do not post" variant="destructive" icon={<Icon name="no" />} onClick={() => { setStop(false); void act<{ left: number }>("POST", `/videos/${id}/cancel`, {}, "Stopped"); }} /></>}>
        <Text>It is removed from the schedule. A platform where posting has already started is not affected. This cannot be undone here.</Text></Dialog>}
    </Page>
  );
}

type Post = VideoDetail["postDetails"][number];
function Posts({ list }: { list: Post[] }) {
  const metric = (key: "views" | "likes" | "comments" | "shares"): TableColumn<Post> => ({ key, header: cap(key), align: "end", width: pixel(95), renderCell: (p) => p.metrics?.[key] == null ? <Unknown /> : <Text hasTabularNumbers>{num(p.metrics[key])}</Text> });
  return (
    <Block title="Posts"><Table density="compact" data={list} idKey="id" columns={[
      { key: "platform", header: "Platform", width: proportional(2), renderCell: (p) => <HStack gap={3} vAlign="center"><Platforms list={[{ platform: p.platform, status: p.status, url: p.url }]} />{p.url ? <Link href={p.url} isExternalLink>Open post</Link> : p.status === "publishing" ? <Muted>Being processed</Muted> : p.error ? <Text>{p.error}</Text> : null}</HStack> },
      { key: "when", header: "When", width: pixel(130), renderCell: (p) => <Text hasTabularNumbers>{cap(when(p.publishedAt ?? p.scheduledFor))}</Text> },
      metric("views"), metric("likes"), metric("comments"), metric("shares"),
      { key: "watched", header: "Watched", align: "end", width: pixel(90), renderCell: (p) => p.metrics?.retention == null ? <Unknown /> : <Text hasTabularNumbers>{pct(p.metrics.retention > 2 ? p.metrics.retention / 100 : p.metrics.retention)}</Text> },
    ]} /><Text type="supporting">A dash means the platform has not reported it. <ZoneNote /></Text></Block>
  );
}

type Beat = NonNullable<VideoDetail["script"]>["beats"][number];
/** What is said, how, and over which music. Music that is not named carries on from the line before. */
function Beats({ beats }: { beats: Beat[] }) {
  const rows = beats.map((b, i) => ({ id: b.id, n: i + 1, b, started: beats.slice(0, i).some((x) => x.music) }));
  return <Table density="compact" verticalAlign="top" data={rows} idKey="id" columns={[
    { key: "n", header: "#", width: pixel(44), renderCell: (r) => <Muted hasTabularNumbers>{r.n}</Muted> },
    { key: "narration", header: "Said", width: proportional(3), renderCell: (r) => <VStack gap={0.5}><Text textWrap="pretty">{r.b.narration}</Text><Hint>{words(r.b.scene.template)}</Hint></VStack> },
    { key: "delivery", header: "Delivery", width: pixel(130), renderCell: (r) => r.b.delivery ? <Status tone="quiet" icon="voice">{cap(r.b.delivery)}</Status> : <Muted>Normal</Muted> },
    { key: "music", header: "Music", width: pixel(170), renderCell: (r) => r.b.music ? <Status tone="quiet" icon="music">{r.b.music.mood === "none" ? "Silence" : `${cap(r.b.music.mood)}, ${pct(r.b.music.energy)}`}</Status> : <Muted>{r.started ? "Carries on" : "Not chosen"}</Muted> },
  ]} />;
}
