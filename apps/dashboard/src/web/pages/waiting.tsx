import { useState, type ReactNode } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Blockquote } from "@astryxdesign/core/Blockquote";
import { Divider } from "@astryxdesign/core/Divider";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { List, ListItem } from "@astryxdesign/core/List";
import { SegmentedControl, SegmentedControlItem } from "@astryxdesign/core/SegmentedControl";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextArea } from "@astryxdesign/core/TextArea";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Today } from "../../server/data.ts";
import { PLATFORM, act, ago, call, copy, toast, when } from "../lib.ts";
import { Count, Empty, Hint, Status } from "../ui.tsx";

type Post = Today["handoffs"][number];
type Platform = Post["platform"];

/** Everything that does not happen by itself. */
export function Waiting({ data }: { data: Today }) {
  const f = data.failures, videos = new Map<string, Post[]>();
  for (const p of data.handoffs) videos.get(p.videoId)?.push(p) ?? videos.set(p.videoId, [p]);
  const none = !f.videos.length && !f.posts.length && !f.accounts.length && !data.reviews.length && !data.handoffs.length && !data.comments.length && !data.proposals.length;
  return (
    <VStack gap={5}>
      <VStack><Heading level={2}>Waits for you</Heading><Hint>These do not happen by themselves</Hint></VStack>
      {none && <Empty>Nothing here.</Empty>}
      <Group title="Problems" items={[
        ...f.accounts.map((a) => <Item key={a.id} title={`${PLATFORM[a.platform].name} is disconnected`} about={a.channelName}><Text>{a.error}</Text><Row><Button size="sm" label="Open channel" href={`#/channels/${a.channelId}`} /></Row></Item>),
        ...f.videos.map((v) => <Item key={v.id} title={v.title} about={`${v.channelName}, making the video failed`}><Text>{v.error}</Text><Row><Button size="sm" label="Try again" onClick={() => void act("POST", `/videos/${v.id}/retry`, {}, "Trying again")} /><Button size="sm" label="Drop it" onClick={() => void act("POST", `/videos/${v.id}/cancel`, {}, "Dropped")} /><Link href={`#/videos/${v.id}`}>Details</Link></Row></Item>),
        ...f.posts.map((p) => <Item key={p.id} title={p.title} about={`${p.channelName}, not posted to ${PLATFORM[p.platform].name}`}><Text>{p.error}</Text><Row><Again p={p} /></Row><Posted id={p.id} platform={p.platform} /></Item>),
      ]} />
      <Group title="Videos to review" items={data.reviews.map((v) => <Item key={v.id} title={v.title} about={v.channelName}>{v.failedChecks.length > 0 && <Status tone="warn" icon="warn">Check did not pass: {v.failedChecks.join(", ")}</Status>}<Row><Button size="sm" label="Watch and decide" href={`#/videos/${v.id}`} /></Row></Item>)} />
      <Group title="Post by hand" items={[...videos].map(([id, posts]) => <Handoff key={id} posts={posts} />)} />
      <Group title="Replies to check" items={data.comments.map((c) => <Reply key={c.id} c={c} />)} />
      <Group title="Proposals" items={data.proposals.map((p) => <Item key={p.id} title={p.title} about={p.channelName ?? "New channel"}><Text>{p.rationale}</Text>
        <Hint>{p.kind === "close_channel" ? `Approving pauses the channel now, posting included. To close it for good, set active: false in channels/${p.channelId}.yaml. The accounts stay.` : "Approving records your decision. Channel files are changed by you."}</Hint>
        <Row><Button size="sm" label="Reject" onClick={() => void act("POST", `/proposals/${p.id}/decide`, { decision: "reject" }, "Proposal rejected")} /><Button size="sm" label={p.kind === "close_channel" ? "Approve and pause" : "Approve"} onClick={() => void act("POST", `/proposals/${p.id}/decide`, { decision: "approve" }, p.kind === "close_channel" ? "Approved. The channel is paused" : "Proposal approved")} /></Row></Item>)} />
    </VStack>
  );
}

const Row = ({ children }: { children: ReactNode }) => <HStack gap={2} vAlign="center" wrap="wrap">{children}</HStack>;
const Item = ({ title, about, children }: { title: string; about: ReactNode; children: ReactNode }) => <VStack as="article" gap={2}><VStack><Text weight="semibold">{title}</Text><Hint>{about}</Hint></VStack>{children}</VStack>;

function Group({ title, items }: { title: string; items: ReactNode[] }) {
  const [all, set] = useState(false);
  if (!items.length) return null;
  return (
    <VStack as="section" gap={3}><Divider /><Heading level={3}>{title} <Count n={items.length} /></Heading>
      <VStack gap={5}>{all ? items : items.slice(0, 4)}</VStack>
      {items.length > 4 && <HStack><Button size="sm" variant="ghost" label={all ? "Show fewer" : `Show all ${items.length}`} onClick={() => set(!all)} /></HStack>}</VStack>
  );
}

/** Trying again. When the upload broke off half-way the video may be live, so the owner looks first. */
function Again({ p }: { p: { id: string; platform: Platform; mayBeLive: boolean } }) {
  const [asking, set] = useState(false), name = PLATFORM[p.platform].name;
  const go = () => void act("POST", `/posts/${p.id}/retry`, p.mayBeLive ? { confirmedNotLive: true } : {}, "Back in the queue. It posts by itself, unless paused");
  if (!asking) return <Button size="sm" label="Try again" onClick={() => (p.mayBeLive ? set(true) : go())} />;
  return <VStack gap={2}><Text>Open {name} and look for this video. If it is there and you post again, it appears twice.</Text><Row><Button size="sm" label="Cancel" onClick={() => set(false)} /><Button size="sm" label="I looked: it is not there" onClick={go} /></Row></VStack>;
}

interface Bundle { title: string; caption: string; steps: string[]; warning: string | null }
/** One video, whatever the number of platforms it has to be posted to by hand. */
function Handoff({ posts }: { posts: Post[] }) {
  const [bundles, set] = useState<Record<string, Bundle> | null>(null), [busy, setBusy] = useState(false), [chosen, choose] = useState<string>("");
  const first = posts[0]!, p = posts.find((x) => x.platform === chosen) ?? first, name = PLATFORM[p.platform].name, bundle = bundles?.[p.id];
  const open = async () => {
    setBusy(true);
    try { set(Object.fromEntries(await Promise.all(posts.map(async (x) => [x.id, await call<Bundle>("GET", `/posts/${x.id}/bundle`)] as const)))); } catch (e) { toast((e as Error).message, { bad: true }); }
    setBusy(false);
  };
  const live = posts.filter((x) => x.mayBeLive).map((x) => PLATFORM[x.platform].name);
  return (
    <Item title={first.title} about={`${first.channelName}, due ${when(first.scheduledFor)}`}>
      {!bundles ? <>
        <Text>{posts.map((x) => `${PLATFORM[x.platform].name}${x.handle ? ` ${x.handle}` : ""}`).join(", ")}</Text>
        {live.length > 0 && <Status tone="warn" icon="warn">Look on {live.join(" and ")} first: it may already be there.</Status>}
        {posts.length === 1 && p.error && <Hint>{p.error}</Hint>}
        <Row><Button size="sm" label="Post it by hand" isLoading={busy} onClick={() => void open()} />{posts.length === 1 && p.canRetry && <Again p={p} />}</Row>
      </> : <>
        {posts.length > 1 && <SegmentedControl label="Platform" layout="fill" value={p.platform} onChange={choose}>{posts.map((x) => <SegmentedControlItem key={x.platform} value={x.platform} label={PLATFORM[x.platform].name} />)}</SegmentedControl>}
        {p.mayBeLive ? <Banner status="warning" title={`Look on ${name} first: this video may already be there.`} /> : bundle?.warning && <Banner status="warning" title={bundle.warning} />}
        {p.error && <Hint>{p.error}</Hint>}
        {bundle && <>
          <Row>{p.hasFile && <Button size="sm" label="Download video" href={`/api/videos/${p.videoId}/file?download`} />}<Button size="sm" label="Copy caption" onClick={() => void copy(bundle.caption, "Caption")} />{p.platform === "youtube" && <Button size="sm" label="Copy title" onClick={() => void copy(bundle.title, "Title")} />}</Row>
          <List listStyle="decimal" density="compact" edge="flush">{bundle.steps.map((s) => <ListItem key={s} label={<Text>{s}</Text>} />)}</List></>}
        <Posted key={p.id} id={p.id} platform={p.platform} />
        {p.canRetry && <Row><Hint>Or let the system post it:</Hint><Again key={p.id} p={p} /></Row>}
      </>}
    </Item>
  );
}

function Posted({ id, platform }: { id: string; platform: Platform }) {
  const [url, set] = useState(""), label = `Link to the ${PLATFORM[platform].name} post`;
  return <form onSubmit={(e) => { e.preventDefault(); if (url) void act("POST", `/posts/${id}/posted`, { url }, "Marked as posted"); }}><HStack gap={2}><StackItem size="fill"><TextInput size="sm" type="url" label={label} isLabelHidden width="100%" value={url} onChange={set} placeholder={label} /></StackItem><Button size="sm" label="Mark as posted" type="submit" isDisabled={!url} style={{ flexShrink: 0 }} /></HStack></form>;
}

function Reply({ c }: { c: Today["comments"][number] }) {
  const [text, set] = useState(c.suggestedReply ?? ""), [busy, setBusy] = useState(false), video = c.videoTitle ?? "a video";
  const save = () => { if (text !== (c.suggestedReply ?? "")) void call("PATCH", `/comments/${c.id}`, { suggestedReply: text }).catch(() => {}); };
  return (
    <Item title={c.author} about={<>{PLATFORM[c.platform].name}, {ago(c.createdAt)}, on {c.postUrl ? <Link href={c.postUrl} isExternalLink>{video}</Link> : video}</>}>
      <Blockquote>{c.text}</Blockquote>
      {c.reason && <Hint>Not answered automatically: {c.reason}</Hint>}
      <TextArea label={`Reply to ${c.author}`} isLabelHidden rows={2} htmlMaxLength={2000} value={text} onChange={set} onBlur={save} placeholder="Write a reply" />
      <Row><Button size="sm" label="No reply" onClick={() => void act("POST", "/comments/ignore", { ids: [c.id] }, "Left without a reply")} />
        <Button size="sm" label="Send reply" isLoading={busy} isDisabled={!text.trim()} onClick={async () => { setBusy(true); await act("POST", `/comments/${c.id}/reply`, { text }, "Reply sent"); setBusy(false); }} /></Row>
    </Item>
  );
}
