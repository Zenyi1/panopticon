import { useEffect, useState, type ComponentProps, type CSSProperties, type ReactNode, type SVGProps } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Dialog as AstryxDialog, DialogHeader } from "@astryxdesign/core/Dialog";
import { Icon as AstryxIcon } from "@astryxdesign/core/Icon";
import { HStack, Layout, LayoutContent, LayoutFooter, LayoutHeader, StackItem, VStack } from "@astryxdesign/core/Layout";
import { List, ListItem } from "@astryxdesign/core/List";
import { Selector } from "@astryxdesign/core/Selector";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { PLATFORM, ZONE, act, clock, many } from "./lib.ts";
import { PLATFORMS } from "./platforms.ts";
import type { Entry, State } from "../server/data.ts";

// ------------------------------------------------------------- icons
const drawn = (d: string) => (p: SVGProps<SVGSVGElement>) => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" {...p}><path d={d} /></svg>;
/** Seen from above: cells around a watching point. The centre shows whether the system runs. */
const mark = (on: boolean) => (p: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 32 32" {...p}>
    <circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="4.28 2" />
    <circle cx="16" cy="16" r={on ? 4.5 : 3.7} fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth={on ? 0 : 1.6} />
  </svg>
);
const ICONS = {
  on: mark(true), off: mark(false),
  ok: drawn("M3.5 8.5l3 3 6-7"), no: drawn("M4 4l8 8M12 4l-8 8"), warn: drawn("M8 2.5L14.5 13.5h-13zM8 6.5v3.2M8 11.4v.6"), clock: drawn("M8 2a6 6 0 100 12A6 6 0 008 2zM8 4.8V8l2.2 1.6"),
  hand: drawn("M8 13.5V4M4.5 7.5L8 4l3.5 3.5"), pin: drawn("M5.5 2.5h5l-.8 4.2 2.3 2.3H4l2.3-2.3zM8 9v5"), plus: drawn("M8 3.5v9M3.5 8h9"),
  eye: drawn("M1.5 8S4 3.8 8 3.8 14.5 8 14.5 8 12 12.2 8 12.2 1.5 8 1.5 8zM8 6.3a1.7 1.7 0 100 3.4 1.7 1.7 0 000-3.4z"), make: drawn("M2.5 13.5l1-3.2 7-7 2.2 2.2-7 7z"),
  pause: drawn("M5.5 3.5v9M10.5 3.5v9"), play: drawn("M5 3.2l7.5 4.8L5 12.8z"), dash: drawn("M4 8h8"), voice: drawn("M3 6.5v3M6 4v8M9 5.5v5M12 3v10"), music: drawn("M6 12V4l6.5-1.5v8M6 12a1.8 1.8 0 11-3.6 0A1.8 1.8 0 016 12zM12.5 10.5a1.8 1.8 0 11-3.6 0 1.8 1.8 0 013.6 0z"),
};
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, ...p }: { name: IconName } & Omit<ComponentProps<typeof AstryxIcon>, "icon">) => <AstryxIcon icon={ICONS[name]} size="sm" {...p} />;

/** Petrol ("you") is what the owner does, plum ("auto") is what happens by itself. */
export type Tone = "good" | "warn" | "bad" | "auto" | "you" | "quiet";
const INK = { good: "success", warn: "warning", bad: "error", auto: "purple", you: "accent", quiet: "secondary" } as const;
const TEXT: Partial<Record<Tone, string>> = { auto: "var(--color-text-purple)", you: "var(--color-text-accent)", bad: "var(--color-text-error)", good: "var(--color-text-success)", warn: "var(--color-text-warning)" };
export const toned = (tone: Tone): CSSProperties | undefined => (TEXT[tone] ? { color: TEXT[tone] } : undefined);

export const Status = ({ tone, icon, children }: { tone: Tone; icon: IconName; children: ReactNode }) => (
  <HStack as="span" gap={1} vAlign="center" style={{ display: "inline-flex", verticalAlign: "bottom" }}><Icon name={icon} color={INK[tone]} /><Text color={tone === "quiet" ? "secondary" : undefined} style={toned(tone)} textWrap="nowrap">{children}</Text></HStack>
);

const POST: Record<Entry["platforms"][number]["status"], { icon: IconName; tone: Tone; text: string }> = {
  auto: { icon: "clock", tone: "auto", text: "posts by itself" }, pending: { icon: "clock", tone: "auto", text: "waiting for its time" }, by_hand: { icon: "hand", tone: "you", text: "you post it by hand" },
  manual_needed: { icon: "hand", tone: "you", text: "you post it by hand" }, publishing: { icon: "clock", tone: "auto", text: "being processed, often takes several minutes" }, published: { icon: "ok", tone: "good", text: "posted" },
  failed: { icon: "warn", tone: "bad", text: "failed" }, cancelled: { icon: "dash", tone: "quiet", text: "stopped" },
};
/** A native title, for words that are only a help: one page can hold hundreds, too many for Tooltip. */
export const Titled = ({ title, children }: { title?: string; children: ReactNode }) => <span title={title}>{children}</span>;
/** One small mark per platform. */
export const PlatformMark = ({ platform, icon, tone, text }: { platform: keyof typeof PLATFORM; icon: IconName; tone: Tone; text: string }) => {
  const label = `${PLATFORM[platform].name}: ${text}`;
  return <Titled title={label}><HStack as="span" gap={0.5} vAlign="center" role="img" aria-label={label} style={{ display: "inline-flex" }}><Icon name={icon} size="xsm" color={INK[tone]} /><Text type="supporting" weight="semibold" style={tone === "bad" ? toned("bad") : undefined}>{PLATFORM[platform].short}</Text></HStack></Titled>;
};
export const Platforms = ({ list }: { list: Entry["platforms"] }) => <HStack as="span" gap={2} style={{ display: "inline-flex" }}>{PLATFORMS.flatMap((x) => list.filter((p) => p.platform === x)).map((p) => <PlatformMark key={p.platform} platform={p.platform} {...POST[p.status]} />)}</HStack>;

// ------------------------------------------------------------- small pieces
export const Muted = (p: ComponentProps<typeof Text>) => <Text color="secondary" {...p} />;
export const Hint = (p: ComponentProps<typeof Text>) => <Text type="supporting" display="block" textWrap="pretty" {...p} />;
export const Empty = ({ children }: { children: string }) => <Muted display="block" textWrap="pretty" style={{ paddingBlock: "var(--spacing-2)" }}>{children}</Muted>;
export const Unknown = ({ why = "Not reported yet" }: { why?: string }) => <Titled title={why}><Muted aria-label={why} role="img">–</Muted></Titled>;
export const ZoneNote = () => <Hint display="inline">Times are in your time zone ({ZONE}).</Hint>;
export const Time = ({ iso, tone, sub }: { iso: string; tone?: Tone; sub?: string }) => <VStack as="span"><Text type="large" hasTabularNumbers style={tone && toned(tone)}>{clock(iso)}</Text>{sub && <Hint>{sub}</Hint>}</VStack>;
export const Count = ({ n }: { n: number }) => <Muted weight="normal" hasTabularNumbers>{n}</Muted>;

export function Loading({ error }: { error: string | null }) {
  const [slow, set] = useState(false);
  useEffect(() => { const t = setTimeout(() => set(true), 400); return () => clearTimeout(t); }, []);
  return <VStack padding={6}>{error ? <Banner status="error" title={error} /> : slow ? <Muted>Loading…</Muted> : null}</VStack>;
}

/** The frame of every page: a fixed header line, and content that scrolls beneath it. */
export function Page({ title, after, actions, children, end }: { title: ReactNode; after?: ReactNode; actions?: ReactNode; children: ReactNode; end?: ReactNode }) {
  return (
    <Layout
      header={<LayoutHeader hasDivider padding={3}><HStack gap={4} vAlign="center" paddingInline={3} minHeight="var(--size-element-lg)">{typeof title === "string" ? <Heading level={1}>{title}</Heading> : title}{after}<StackItem size="fill" />{actions}</HStack></LayoutHeader>}
      content={<LayoutContent padding={6}>{children}</LayoutContent>} end={end}
    />
  );
}
export const Block = ({ title, after, children }: { title: ReactNode; after?: ReactNode; children: ReactNode }) => (
  <VStack as="section" gap={3}><HStack gap={3} vAlign="center"><Heading level={2}>{title}</Heading>{after}</HStack>{children}</VStack>
);

export function Dialog({ title, onClose, children, footer, form, width = 520 }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; form?: boolean; width?: number }) {
  return (
    <AstryxDialog isOpen onOpenChange={(o) => { if (!o) onClose(); }} purpose={form ? "form" : "info"} width={width} maxHeight="88dvh" aria-label={title}>
      <Layout header={<DialogHeader title={title} onOpenChange={onClose} />} content={<LayoutContent>{children}</LayoutContent>}
        footer={footer && <LayoutFooter><HStack gap={2} hAlign="end">{footer}</HStack></LayoutFooter>} />
    </AstryxDialog>
  );
}

// ------------------------------------------------------------- pausing
/** Pause is instant. Resume first says what it sets off, when there is anything. */
export function ResumeDialog({ state, onClose }: { state: State; onClose: () => void }) {
  return (
    <Dialog title="Resume everything?" onClose={onClose} footer={<><Button label="Stay paused" onClick={onClose} /><Button label="Resume" variant="primary" onClick={() => { onClose(); void act("POST", "/pause", { paused: false }, "Running again"); }} /></>}>
      <VStack gap={2}><Text>As soon as you resume:</Text><Consequences r={state.onResume} /></VStack>
    </Dialog>
  );
}
export const Consequences = ({ r }: { r: State["onResume"] }) => (
  <List listStyle="disc" density="compact" edge="flush">
    {r.ideas > 0 && <ListItem label={<Text>{`${many(r.ideas, "unanswered idea")} ${r.ideas === 1 ? "is" : "are"} approved, because the time to answer has passed.`}</Text>} />}
    {r.posts > 0 && <ListItem label={<Text>{`${many(r.posts, "video")} that came due while paused ${r.posts === 1 ? "is" : "are"} posted.`}</Text>} />}
    {r.moved > 0 && <ListItem label={<Text>{`${many(r.moved, "video")} more than 3 hours late ${r.moved === 1 ? "moves" : "move"} to the next free slot.`}</Text>} />}
  </List>
);
export const anyConsequence = (s: State) => s.onResume.ideas + s.onResume.posts + s.onResume.moved > 0;

export const ChannelPause = ({ id, name, paused, size }: { id: string; name: string; paused: boolean; size?: "sm" }) => (
  <Button size={size} label={`${paused ? "Resume" : "Pause"} ${name}`} icon={<Icon name={paused ? "play" : "pause"} />} tooltip={paused ? "Start making and posting again" : "Stops making, posting and automatic replies for this channel"}
    onClick={() => void act("POST", "/pause", { paused: !paused, channelId: id }, paused ? `${name} is running again` : `${name} is paused, posting included`)}>{paused ? "Resume" : "Pause"}</Button>
);

/** Why something is rejected. Enter sends it, Escape closes it. */
export function Reason({ label, onSubmit, onClose }: { label: string; onSubmit: (reason: string) => void; onClose: () => void }) {
  const [v, set] = useState("");
  return (
    <HStack as="form" gap={2} vAlign="center" onSubmit={(e: { preventDefault(): void }) => { e.preventDefault(); onSubmit(v); }} onKeyDown={(e: { key: string; stopPropagation(): void }) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <StackItem size="fill"><TextInput label="Reason, optional" isLabelHidden hasAutoFocus value={v} onChange={(x) => set(x.slice(0, 1000))} placeholder="Why? Optional, but it teaches the system" width="100%" /></StackItem>
      <Button label={label} variant="destructive" type="submit" /><Button label="Cancel" variant="ghost" onClick={onClose} />
    </HStack>
  );
}

// ------------------------------------------------------------- finding and filtering
export const Search = ({ label, placeholder, value, onChange }: { label: string; placeholder?: string; value: string; onChange: (v: string) => void }) =>
  <TextInput label={label} isLabelHidden type="search" value={value} onChange={onChange} placeholder={placeholder ?? label} startIcon="search" width="calc(var(--spacing-12) * 4)" />;
const ALL = "-";
/** A choice that narrows a page. "" stands for no narrowing. */
export const Filter = ({ label, all, value, onChange, options }: { label: string; all: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) =>
  <Selector label={label} isLabelHidden hasSearch={options.length > 12} width="calc(var(--spacing-12) * 4)" value={value || ALL} onChange={(v) => onChange(v === ALL ? "" : v ?? "")} options={[{ value: ALL, label: all }, ...options]} />;
