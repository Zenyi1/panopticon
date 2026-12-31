import { useEffect, useState, type ReactNode } from "react";
import type { Accounts } from "../../server/data.ts";
import { Meter } from "../charts.tsx";
import { PLATFORM, act, call, num } from "../lib.ts";
import { Dialog, Status } from "../ui.tsx";

export type A = Accounts["channels"][number]["accounts"][number];
type Apps = Accounts["apps"];
const ROUTE: Record<string, string> = { youtube_api: "Directly, through your Google project", instagram_api: "Directly, through your Meta app", buffer: "Through Buffer", manual: "By hand, by you", tiktok_api: "By hand, by you" };
const date = (iso: string) => new Date(iso.length === 10 ? `${iso}T12:00` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export function AccountPanel({ a, apps }: { a: A; apps: Apps }) {
  const [connecting, setConnecting] = useState(false), name = PLATFORM[a.platform].name, manual = a.route === "manual" || a.route === "tiktok_api", r = a.rule;
  return (
    <div className="account">
      <p className="line"><b>{name}</b>{a.status === "error" ? <Status tone="bad" icon="warn">Disconnected</Status> : manual ? <Status tone="you" icon="hand">You post by hand</Status> : a.status === "connected" ? <Status tone="good" icon="ok">Connected</Status> : <Status tone="you" icon="dash">Not connected</Status>}{a.handle && <span className="muted">{a.handle}</span>}</p>
      {a.error && <p>{a.error}</p>}
      {a.endsAt && a.status === "connected" && <p className="hint">This permission ends {date(a.endsAt)}. Connect again before then.</p>}
      {!apps || !a.id ? <p className="hint">Connecting needs the posting package, which is not available.</p> : <div className="line">
        {!manual && a.status !== "connected" && <button className="small yes" onClick={() => setConnecting(true)}>{a.status === "error" ? "Connect again" : "Connect"}</button>}
        <button className="link" onClick={() => setConnecting(true)}>{manual ? "Change how it is posted" : a.status === "connected" ? "Change" : "Other ways"}</button></div>}
      {a.monetized ? <p><Status tone="good" icon="ok">Earning</Status></p> : r.now ? <>
        <Meter label="Followers" value={a.followers} goal={r.now.followers} /><Meter label={`Views in ${r.now.days} days`} value={a.views} goal={r.now.views} note="Counted from Panopticon's own posts. The platform decides which views qualify." />
        {r.next && <p className="hint">From {date(r.next.from)}: {num(r.next.followers)} followers and {num(r.next.views)} views. <a href={r.next.source} target="_blank" rel="noreferrer">Source</a></p>}</>
        : <p>{a.followers === null ? "Followers not reported yet" : `${num(a.followers)} followers`}</p>}
      <details><summary>Earning: {r.program}</summary><p className="hint">{r.now?.other && `Or, instead of Shorts views, ${r.now.other}${r.next?.other ? ` (${r.next.other} from ${date(r.next.from)})` : ""}. `}{r.note} <a href={r.now?.source ?? r.source} target="_blank" rel="noreferrer">Check the rules</a></p>
        {a.id && <label className="check"><input type="checkbox" checked={a.monetized} onChange={(e) => void act("PATCH", `/accounts/${a.id}`, { monetized: e.target.checked }, "Saved")} />This account earns money</label>}</details>
      {connecting && apps && <Connect a={a} apps={apps} onClose={() => setConnecting(false)} />}
    </div>
  );
}

function Connect({ a, apps, onClose }: { a: A; apps: NonNullable<Apps>; onClose: () => void }) {
  const name = PLATFORM[a.platform].name, id = { channelId: a.channelId, platform: a.platform };
  const [handle, setHandle] = useState(a.handle ?? ""), [redo, setRedo] = useState(false), [route, setRoute] = useState(a.route ?? "manual");
  const begin = async () => { const r = await act<{ url: string }>("POST", "/connect/begin", { ...id, handle: handle || undefined }); if (r?.url) location.assign(r.url); };
  const signIn = (app: ReactNode, saved: boolean, who: string, ready: ReactNode) => saved && !redo ? <>{ready}<p className="hint">The {who} details are saved. <button className="link" onClick={() => setRedo(true)}>Replace them</button></p></> : app;
  const secrets = (path: string, fields: Field[], intro: string) => <SecretForm intro={intro} fields={fields} onSave={async (v) => { if (await act("POST", `/connect/app/${path}`, v, "Saved")) setRedo(false); }} />;
  return (
    <Dialog title={`${name}: how it is posted`} onClose={onClose}>
      <div className="form">
        <label>Post to {name}<select value={route} onChange={(e) => setRoute(e.target.value as typeof route)}>{a.routes.map((x) => <option key={x} value={x} disabled={x === "buffer" && a.route !== "buffer" && apps.bufferLeft <= 0}>{ROUTE[x]}{x === "buffer" && a.route !== "buffer" ? ` (${Math.max(0, apps.bufferLeft)} places left)` : ""}</option>)}</select></label>
        {a.platform === "tiktok" && <p className="hint">TikTok does not approve private posting tools, so there is no direct way. Buffer's free plan can post for 3 accounts, or you post by hand.</p>}
      </div>
      {route !== a.route ? <div className="actions"><span className="hint">{a.status === "connected" && a.route !== "manual" ? "This removes the current connection." : ""}</span><button className="primary" onClick={() => void act("POST", "/connect/route", { ...id, route }, "Changed")}>Use this way</button></div> : <div className="connect">
        {route === "youtube_api" && signIn(secrets("google", [{ key: "clientId", label: "Client ID" }, { key: "clientSecret", label: "Client secret", secret: true }], "First, the details of your Google project. One project serves every channel. docs/ACCOUNTS.md, part 2, shows how to make it."), apps.google, "Google project",
          <><p>Google asks which channel to use. Pick <b>this</b> channel and allow everything it lists. Then you come back here.</p><div className="actions"><button className="primary" onClick={() => void begin()}>Sign in with Google</button></div></>)}
        {route === "instagram_api" && signIn(secrets("meta", [{ key: "appId", label: "App ID" }, { key: "appSecret", label: "App secret", secret: true }, { key: "configId", label: "Login configuration ID, if you have one", optional: true }], "First, the details of your Meta app. One app serves every channel. docs/ACCOUNTS.md, part 3, shows how to make it."), apps.meta, "Meta app",
          <><form className="form" onSubmit={(e) => { e.preventDefault(); void begin(); }}><p>The app must be in Development mode while you sign in. Allow every Page and Instagram account it lists.</p><label>Instagram username of this channel<input required value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@handle" /></label><div className="actions"><button className="primary">Sign in with Facebook</button></div></form>
            <details><summary>Use a system user token instead</summary><SecretForm intro="A system user token does not end every 90 days." fields={[{ key: "token", label: "Token", secret: true }]} onSave={async (v) => { if (await act("POST", "/connect/instagram-token", { channelId: a.channelId, token: v.token, handle }, "Instagram connected")) onClose(); }} disabled={!handle} /></details></>)}
        {route === "buffer" && signIn(secrets("buffer", [{ key: "apiKey", label: "Buffer key", secret: true }], "First, connect the account inside Buffer. Then make a personal key in Buffer under Settings, API."), apps.buffer, "Buffer", <BufferPick a={a} onDone={onClose} />)}
        {route === "manual" && <><p>When a video is due, Today gives you the file, the caption and the steps.</p><form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act("PATCH", `/accounts/${a.id}`, { handle }, "Saved")) onClose(); }}><label>Username, for your reference<input required value={handle} onChange={(e) => setHandle(e.target.value)} placeholder="@handle" /></label><div className="actions"><button className="primary">Save</button></div></form></>}
      </div>}
    </Dialog>
  );
}

interface Field { key: string; label: string; secret?: boolean; optional?: boolean }
/** Fields empty themselves after sending: nothing secret stays on the page. */
function SecretForm({ intro, fields, onSave, disabled }: { intro: string; fields: Field[]; onSave: (v: Record<string, string>) => Promise<void>; disabled?: boolean }) {
  const [busy, set] = useState(false);
  return (
    <form className="form" autoComplete="off" onSubmit={async (e) => {
      e.preventDefault(); const f = e.currentTarget; set(true);
      await onSave(Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, String(v)]).filter(([, v]) => v))); f.reset(); set(false);
    }}><p>{intro}</p>{fields.map((x) => <label key={x.key}>{x.label}<input name={x.key} type={x.secret ? "password" : "text"} required={!x.optional} autoComplete="off" spellCheck={false} /></label>)}
      <div className="actions"><button className="primary" disabled={busy || disabled}>{busy ? "Checking…" : "Save"}</button></div></form>
  );
}

function BufferPick({ a, onDone }: { a: A; onDone: () => void }) {
  const [list, set] = useState<{ id: string; service: string; name: string }[] | null>(null), [error, setError] = useState(""), [pick, setPick] = useState("");
  useEffect(() => { call<{ id: string; service: string; name: string }[]>("GET", "/connect/buffer").then((l) => set(l.filter((x) => x.service === a.platform)), (e: Error) => setError(e.message)); }, [a.platform]);
  if (error) return <p role="alert">{error}</p>;
  if (!list) return <p className="muted">Asking Buffer…</p>;
  if (!list.length) return <p>Buffer has no {PLATFORM[a.platform].name} account yet. Connect it inside Buffer, then open this again.</p>;
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); if (await act("POST", "/connect/buffer", { channelId: a.channelId, platform: a.platform, bufferChannelId: pick }, "Connected through Buffer")) onDone(); }}><label>Which account belongs to this channel?<select required value={pick} onChange={(e) => setPick(e.target.value)}><option value="" disabled>Choose</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label><div className="actions"><button className="primary">Connect</button></div></form>;
}
