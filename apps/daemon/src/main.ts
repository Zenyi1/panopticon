/** npm start: dashboard plus the runner, in one process. */
import { Store, loadChannels } from "@pan/core";
import * as brain from "@pan/brain";
import * as publish from "@pan/publish";
import * as studio from "@pan/studio";
import * as animation from "@pan/animation";
import { startDashboard } from "../../dashboard/src/server/index.ts";
import { Runner } from "./runner.ts";

const store = new Store();
loadChannels(); // fail early, with a readable message, if a channel file is wrong
// A fresh install does nothing until the owner presses Resume.
if (store.setting("paused") === undefined) store.setSetting("paused", "1");

// The port doubles as the lock that stops two copies from running.
const { url, close } = await startDashboard({ store, port: Number(process.env.PORT ?? 4400), publish, brain, studio, animation });
const runner = new Runner(store, { studio, publish, brain }, loadChannels);
console.log(`Panopticon is running at ${url}${store.setting("paused") === "1" ? "  (paused: press Resume in the dashboard to start)" : ""}`);

let stopping = false;
const timer = setInterval(() => void runner.tick(), 30_000);
void runner.tick();
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => {
  if (stopping) process.exit(1);
  stopping = true; clearInterval(timer);
  // Unfinished videos resume on the next start.
  void close().finally(() => process.exit(0));
});
