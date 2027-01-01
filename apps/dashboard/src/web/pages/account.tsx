import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@astryxdesign/core/Button";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { Collapsible } from "@astryxdesign/core/Collapsible";
import { Divider } from "@astryxdesign/core/Divider";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { HStack, VStack } from "@astryxdesign/core/Layout";
import { Link } from "@astryxdesign/core/Link";
import { Selector } from "@astryxdesign/core/Selector";
import { Heading, Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import type { Accounts } from "../../server/data.ts";
import { Meter } from "../charts.tsx";
import { PLATFORM, act, call, num } from "../lib.ts";
import { Dialog, Hint, Muted, Status } from "../ui.tsx";

export type A = Accounts["channels"][number]["accounts"][number];
type Apps = Accounts["apps"];
const ROUTE: Record<string, string> = { youtube_api: "Directly, through your Google project", instagram_api: "Directly, through your Meta app", buffer: "Through Buffer", manual: "By hand, by you", tiktok_api: "By hand, by you" };
const date = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export function AccountPanel({ a, apps }: { a: A; apps: Apps }) {
  const [connecting, setConnecting] = useState(false), name = PLATFORM[a.platform].name, manual = a.route === "manual" || a.route === "tiktok_api", r = a.rule, ready = a.status === "connected";
  return (
    <VStack as="article" gap={2}>
      <VStack><HStack gap={3} vAlign="center"><Heading level={3}>{name}</Heading>{a.status === "error" ? <Status tone="bad" icon="warn">Disconnected</Status> : manual ? <Status tone="you" icon="hand">You post by hand</Status> : ready ? <Status tone="good" icon="ok">Connected</Status> : <Status tone="you" icon="dash">Not connected</Status>}</HStack>{a.handle && <Muted>{a.handle}</Muted>}</VStack>
      {a.error && <Text>{a.error}</Text>}
      {a.endsAt && ready && <Hint>This permission ends {date(a.endsAt)}. Connect again before then.</Hint>}
      {!apps || !a.id ? <Hint>Connecting needs the posting package, which is not available.</Hint> : <HStack gap={2}>
        {!manual && !ready && <Button size="sm" label={`${a.status === "error" ? "Connect again" : "Connect"} ${name}`} onClick={() => setConnecting(true)}>{a.status === "error" ? "Connect again" : "Connect"}</Button>}
        <Button size="sm" variant={manual || ready ? "secondary" : "ghost"} label={manual ? "Change how it is posted" : ready ? "Change" : "Other ways"} onClick={() => setConnecting(true)} /></HStack>}
      {a.monetized ? <Status tone="good" icon="ok">Earning</Status> : r.now ? <VStack gap={3}>
        <Meter label="Followers" value={a.followers} goal={r.now.followers} /><Meter label={`Views in ${r.now.days} days`} value={a.views} goal={r.now.views} />
        <Hint>Views are counted from Panopticon's own posts. The platform decides which qualify.{r.next && <> From {date(r.next.from)}: {num(r.next.followers)} followers and {num(r.next.views)} views. <Link type="supporting" href={r.next.source} isExternalLink>Source</Link></>}</Hint></VStack>
        : <Text>{a.followers === null ? "Followers not reported yet" : `${num(a.followers)} followers`}</Text>}
      <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text>Earning: {r.program}</Text>}><VStack gap={2}><Hint>{r.now?.other && `Or, instead of Shorts views, ${r.now.other}${r.next?.other ? ` (${r.next.other} from ${date(r.next.from)})` : ""}. `}{r.note} <Link type="supporting" href={r.now?.source ?? r.source} isExternalLink>Check the rules</Link></Hint>
        {a.id && <CheckboxInput label="This account earns money" value={a.monetized} onChange={(on) => void act("PATCH", `/accounts/${a.id}`, { monetized: on }, "Saved")} />}</VStack></Collapsible>
      {connecting && apps && <Connect a={a} apps={apps} onClose={() => setConnecting(false)} />}
    </VStack>
  );
}

/** A form inside the dialog: words, fields, and its one button. */
function Form({ intro, children, submit, busy, disabled, onSubmit }: { intro?: ReactNode; children?: ReactNode; submit: string; busy?: boolean; disabled?: boolean; onSubmit: () => void | Promise<void> }) {
  return <form autoComplete="off" onSubmit={(e: FormEvent) => { e.preventDefault(); if (!disabled && !busy) void onSubmit(); }}><VStack gap={4}>{intro && <Text>{intro}</Text>}{children && <FormLayout defaultOptionality="required">{children}</FormLayout>}<HStack hAlign="end"><Button label={submit} variant="primary" type="submit" isLoading={busy} isDisabled={disabled} /></HStack></VStack></form>;
}

function Connect({ a, apps, onClose }: { a: A; apps: NonNullable<Apps>; onClose: () => void }) {
  const name = PLATFORM[a.platform].name, returnTo = apps.returnTo, id = { channelId: a.channelId, platform: a.platform };
  const [handle, setHandle] = useState(a.handle ?? ""), [redo, setRedo] = useState(false), [route, setRoute] = useState<string>(a.route ?? "manual");
  const begin = async () => { const r = await act<{ url: string }>("POST", "/connect/begin", { ...id, handle: handle || undefined }); if (r?.url) location.assign(r.url); };
  const signIn = (app: ReactNode, saved: boolean, who: string, ready: ReactNode) => saved && !redo ? <VStack gap={4}>{ready}<HStack gap={2} vAlign="center"><Hint>The {who} details are saved.</Hint><Button size="sm" variant="ghost" label="Replace them" onClick={() => setRedo(true)} /></HStack></VStack> : app;
  const secrets = (path: string, fields: Field[], intro: string) => <SecretForm intro={intro} fields={fields} onSave={async (v) => { if (await act("POST", `/connect/app/${path}`, v, "Saved")) setRedo(false); }} />;
  return (
    <Dialog form title={`${name}: how it is posted`} onClose={onClose}><VStack gap={4}>
      <Selector label={`Post to ${name}`} value={route} onChange={(v) => setRoute(v ?? route)} options={a.routes.map((x) => ({ value: x, label: `${ROUTE[x]}${x === "buffer" && a.route !== "buffer" ? ` (${Math.max(0, apps.bufferLeft)} places left)` : ""}`, disabled: x === "buffer" && a.route !== "buffer" && apps.bufferLeft <= 0 }))} />
      {a.platform === "tiktok" && <Hint>TikTok does not approve private posting tools, so there is no direct way. Buffer's free plan can post for 3 accounts, or you post by hand.</Hint>}
      <Divider />
      {route !== a.route ? <VStack gap={3}>{a.status === "connected" && a.route !== "manual" && <Text>This removes the current connection.</Text>}<HStack hAlign="end"><Button label="Use this way" variant="primary" onClick={() => void act("POST", "/connect/route", { ...id, route }, "Changed")} /></HStack></VStack> : <>
        {route === "youtube_api" && signIn(secrets("google", [{ key: "clientId", label: "Client ID" }, { key: "clientSecret", label: "Client secret", secret: true }], `First, the details of your Google project. One project serves every channel. docs/ACCOUNTS.md, part 2, shows how to make it.${returnTo ? ` Make a client of type Web application and give it the return address ${returnTo}` : ""}`), apps.google, "Google project",
          <Form intro="Google asks which channel to use. Pick this channel and allow everything it lists. Then you come back here." submit="Sign in with Google" onSubmit={begin} />)}
        {route === "instagram_api" && signIn(secrets("meta", [{ key: "appId", label: "App ID" }, { key: "appSecret", label: "App secret", secret: true }, { key: "configId", label: "Login configuration ID, if you have one", optional: true }], `First, the details of your Meta app. One app serves every channel. docs/ACCOUNTS.md, part 3, shows how to make it.${returnTo ? ` Give Facebook Login the return address ${returnTo}` : ""}`), apps.meta, "Meta app",
          <><Form intro={`${returnTo ? "" : "The app must be in Development mode while you sign in. "}Allow every Page and Instagram account it lists.`} submit="Sign in with Facebook" disabled={!handle.trim()} onSubmit={begin}><TextInput label="Instagram username of this channel" value={handle} onChange={setHandle} placeholder="@handle" /></Form>
            <Collapsible defaultIsOpen={false} chevronPosition="start" trigger={<Text>Use a system user token instead</Text>}><SecretForm intro="A system user token does not end every 90 days." fields={[{ key: "token", label: "Token", secret: true }]} onSave={async (v) => { if (await act("POST", "/connect/instagram-token", { channelId: a.channelId, token: v.token, handle }, "Instagram connected")) onClose(); }} disabled={!handle.trim()} /></Collapsible></>)}
        {route === "buffer" && signIn(secrets("buffer", [{ key: "apiKey", label: "Buffer key", secret: true }], "First, connect the account inside Buffer. Then make a personal key in Buffer under Settings, API."), apps.buffer, "Buffer", <BufferPick a={a} onDone={onClose} />)}
        {route === "manual" && <Form intro="When a video is due, Today gives you the file, the caption and the steps." submit="Save" disabled={!handle.trim()} onSubmit={async () => { if (await act("PATCH", `/accounts/${a.id}`, { handle }, "Saved")) onClose(); }}><TextInput label="Username, for your reference" value={handle} onChange={setHandle} placeholder="@handle" /></Form>}
      </>}
    </VStack></Dialog>
  );
}

interface Field { key: string; label: string; secret?: boolean; optional?: boolean }
/** Fields empty themselves after sending: nothing secret stays on the page. */
function SecretForm({ intro, fields, onSave, disabled }: { intro: string; fields: Field[]; onSave: (v: Record<string, string>) => Promise<void>; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [v, set] = useState<Record<string, string>>({});
  return (
    <Form intro={intro} submit="Save" busy={busy} disabled={disabled || fields.some((x) => !x.optional && !v[x.key]?.trim())} onSubmit={async () => {
      const send = Object.fromEntries(Object.entries(v).filter(([, x]) => x)); set({}); setBusy(true); await onSave(send); setBusy(false);
    }}>{fields.map((x) => <TextInput key={x.key} label={x.label} type={x.secret ? "password" : "text"} isOptional={x.optional} autoComplete="off" value={v[x.key] ?? ""} onChange={(t) => set((o) => ({ ...o, [x.key]: t }))} />)}</Form>
  );
}

function BufferPick({ a, onDone }: { a: A; onDone: () => void }) {
  const [list, set] = useState<{ id: string; service: string; name: string }[] | null>(null), [error, setError] = useState(""), [pick, setPick] = useState("");
  useEffect(() => { call<{ id: string; service: string; name: string }[]>("GET", "/connect/buffer").then((l) => set(l.filter((x) => x.service === a.platform)), (e: Error) => setError(e.message)); }, [a.platform]);
  if (error) return <Text role="alert">{error}</Text>;
  if (!list) return <Muted>Asking Buffer…</Muted>;
  if (!list.length) return <Text>Buffer has no {PLATFORM[a.platform].name} account yet. Connect it inside Buffer, then open this again.</Text>;
  return <Form submit="Connect" disabled={!pick} onSubmit={async () => { if (await act("POST", "/connect/buffer", { channelId: a.channelId, platform: a.platform, bufferChannelId: pick }, "Connected through Buffer")) onDone(); }}><Selector label="Which account belongs to this channel?" placeholder="Choose" value={pick || undefined} onChange={(v) => setPick(v ?? "")} options={list.map((x) => ({ value: x.id, label: x.name }))} /></Form>;
}
