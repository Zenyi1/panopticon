import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import type { Store } from "@pan/core";
import { Auth } from "./auth.ts";
import { createApp } from "./app.ts";
import { Data } from "./data.ts";
import { returnAddress } from "./connect.ts";
import { Deps, type Parts } from "./deps.ts";
import { hostedFrom } from "./security.ts";

export interface DashboardOptions extends Partial<Parts> {
  store: Store;
  /** 0 picks a free port. */
  port: number;
  /** False when nothing in this process carries out decisions; the page then says that nothing happens by itself. */
  runner?: boolean;
}

/**
 * Local unless PAN_PUBLIC_URL is set; then `url` is the public address, and it refuses to start without a password.
 * Rejects when the port is taken: the daemon uses that as its single-instance lock.
 */
export async function startDashboard({ store, port, runner = true, ...parts }: DashboardOptions): Promise<{ url: string; port: number; close: () => Promise<void> }> {
  let actual = port;
  const hosted = hostedFrom(), auth = hosted && new Auth(store), at = () => actual;
  const app = createApp(new Data(store, new Deps(parts), runner, { hosted: Boolean(hosted), returnTo: hosted && returnAddress(hosted, at)("youtube") }), at, { hosted, auth });
  const server = createAdaptorServer({ fetch: app.fetch }) as Server;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: hosted?.bind ?? "127.0.0.1", exclusive: true }, () => { server.off("error", reject); resolve(); });
  });
  actual = (server.address() as AddressInfo).port;
  return {
    url: hosted?.origin ?? `http://127.0.0.1:${actual}`, port: actual,
    close: () => new Promise<void>((resolve, reject) => { auth?.close(); server.close((e) => (e ? reject(e) : resolve())); server.closeAllConnections(); }),
  };
}
