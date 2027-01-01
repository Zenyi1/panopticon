import { useState } from "react";
import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { Code } from "@astryxdesign/core/Code";
import { Collapsible, CollapsibleGroup } from "@astryxdesign/core/Collapsible";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { Text } from "@astryxdesign/core/Text";
import type { Accounts as AccountsData } from "../../server/data.ts";
import { copy, many, useData } from "../lib.ts";
import { Empty, Filter, Hint, Loading, Muted, Page, Search } from "../ui.tsx";
import { AccountPanel, type A } from "./account.tsx";
import { Marks } from "./channels.tsx";

const settled = (a: A) => a.status === "connected";

export function Accounts({ returned }: { returned: boolean }) {
  const { data, error } = useData<AccountsData>("/accounts", 30_000), { data: result } = useData<{ ok: boolean; message: string } | null>(returned ? "/connect/result" : null, 600_000);
  const [q, setQ] = useState(""), [only, setOnly] = useState(""), [open, setOpen] = useState<string[] | null>(null);
  if (!data) return <Loading error={error} />;
  const active = data.channels.filter((c) => c.active);
  const rows = active.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()) && (!only || c.accounts.some((a) => !settled(a))));
  const all = active.flatMap((c) => c.accounts), shown = open ?? (active.length <= 4 ? active.map((c) => c.id) : []);
  return (
    <Page title="Accounts" after={<>{active.length > 4 && <Search label="Find a channel" value={q} onChange={setQ} />}<Filter label="Show" all="All channels" value={only} onChange={setOnly} options={[{ value: "todo", label: "Setup not finished" }]} /></>}
      actions={<Muted>{all.filter(settled).length} of {all.length} ready. Earning rules checked {data.checked}.</Muted>}>
      <VStack gap={4}>
        {result && <Banner status={result.ok ? "success" : "error"} title={result.message} />}
        <Hint>You create each account yourself, because the platforms do not allow automatic sign-up. The full steps are in <Code>docs/ACCOUNTS.md</Code>. Keys are kept in a private file on {data.apps?.returnTo ? "the server" : "this computer"} and are never shown here.</Hint>
        {data.apps?.returnTo && <VStack gap={1}>
          <HStack gap={2} vAlign="center"><Text weight="semibold">Return address</Text><Code>{data.apps?.returnTo}</Code><Button size="sm" variant="ghost" label="Copy" onClick={() => void copy(data.apps!.returnTo!, "Return address")} /></HStack>
          <Hint>Paste it exactly like this in Google under Authorised redirect URIs (client type: Web application), and in Meta under Valid OAuth Redirect URIs. Sign-in does not work without it.</Hint>
        </VStack>}
        {rows.length ? <CollapsibleGroup type="multiple" hasDividers chevronPosition="start" value={shown} onChange={(v) => setOpen([v].flat())}>{rows.map((c) => (
          <Collapsible key={c.id} value={c.id} trigger={<HStack gap={4} vAlign="center"><Text weight="semibold" style={{ width: "calc(var(--spacing-12) * 5)" }}>{c.name}</Text><Marks list={c.accounts} /><StackItem size="fill"><Muted>{c.accounts.every(settled) ? "Ready" : `${many(c.accounts.filter((a) => !settled(a)).length, "account")} to set up`}</Muted></StackItem></HStack>}>
            {shown.includes(c.id) && <Grid columns={3} gap={8} style={{ paddingBlock: "var(--spacing-2) var(--spacing-5)" }}>{c.accounts.map((a) => <AccountPanel key={a.platform} a={a} apps={data.apps} />)}</Grid>}
          </Collapsible>))}</CollapsibleGroup>
          : <Empty>{data.channels.length ? "No channel matches." : "No channels yet."}</Empty>}
      </VStack>
    </Page>
  );
}
