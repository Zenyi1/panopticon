import { Fragment, useState } from "react";
import type { Accounts as AccountsData } from "../../server/data.ts";
import { many, useData } from "../lib.ts";
import { Icon, Loading } from "../ui.tsx";
import { AccountPanel, type A } from "./account.tsx";
import { Marks } from "./channels.tsx";

const settled = (a: A) => a.status === "connected";

export function Accounts({ returned }: { returned: boolean }) {
  const { data, error } = useData<AccountsData>("/accounts", 30_000), { data: result } = useData<{ ok: boolean; message: string } | null>(returned ? "/connect/result" : null, 600_000);
  const [q, setQ] = useState(""), [only, setOnly] = useState("all"), [open, setOpen] = useState<Set<string> | null>(null);
  if (!data) return <Loading error={error} />;
  const active = data.channels.filter((c) => c.active);
  const rows = active.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()) && (only === "all" || c.accounts.some((a) => !settled(a))));
  const isOpen = (id: string) => (open ? open.has(id) : active.length <= 4);
  const toggle = (id: string) => setOpen(new Set(active.map((c) => c.id).filter((x) => (x === id ? !isOpen(x) : isOpen(x)))));
  const all = active.flatMap((c) => c.accounts);
  return (
    <>
      {result && <p className={`notice ${result.ok ? "good" : "bad"}`} role="status"><Icon name={result.ok ? "ok" : "warn"} />{result.message}</p>}
      <div className="pagehead"><h1>Accounts</h1>{active.length > 4 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a channel" aria-label="Find a channel" />}
        <select value={only} aria-label="Show" onChange={(e) => setOnly(e.target.value)}><option value="all">All channels</option><option value="todo">Setup not finished</option></select>
        <span className="muted push">{all.filter(settled).length} of {all.length} ready. Earning rules checked {data.checked}.</span></div>
      <p className="hint">You create each account yourself, because the platforms do not allow automatic sign-up. The full steps are in <code>docs/ACCOUNTS.md</code>. Keys are kept in a private file on this computer and are never shown here.</p>
      <table className="data list accounts"><tbody>{rows.map((c) => <Fragment key={c.id}>
        <tr><td><button className="sort strong" aria-expanded={isOpen(c.id)} onClick={() => toggle(c.id)}>{isOpen(c.id) ? "▾" : "▸"} {c.name}</button></td><td><Marks list={c.accounts} /></td><td className="muted">{c.accounts.every(settled) ? "Ready" : `${many(c.accounts.filter((a) => !settled(a)).length, "account")} to set up`}</td></tr>
        {isOpen(c.id) && <tr className="detail"><td colSpan={3}><div className="three">{c.accounts.map((a) => <AccountPanel key={a.platform} a={a} apps={data.apps} />)}</div></td></tr>}</Fragment>)}</tbody></table>
      {!rows.length && <p className="empty">{data.channels.length ? "No channel matches." : "No channels yet."}</p>}
    </>
  );
}
