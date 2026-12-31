import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createAdaptorServer } from "@hono/node-server";
import type { Store } from "@pan/core";
import { createApp } from "./app.ts";
import { Data } from "./data.ts";
import { Deps, type Parts } from "./deps.ts";

export interface DashboardOptions extends Partial<Parts> {
  store: Store;
  /** 0 picks a free port. */
  port: number;
  /** False when nothing in this process carries out decisions; the page then says that nothing happens by itself. */
  runner?: boolean;
}

/** Rejects when the port is taken: the daemon uses that as its single-instance lock. */
export async function startDashboard({ store, port, runner = true, ...parts }: DashboardOptions): Promise<{ url: string; close: () => Promise<void> }> {
  let actual = port;
  const app = createApp(new Data(store, new Deps(parts), runner), () => actual);
  const server = createAdaptorServer({ fetch: app.fetch }) as Server;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ port, host: "127.0.0.1", exclusive: true }, () => { server.off("error", reject); resolve(); });
  });
  actual = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${actual}`,
    close: () => new Promise<void>((resolve, reject) => { server.close((e) => (e ? reject(e) : resolve())); server.closeAllConnections(); }),
  };
}
