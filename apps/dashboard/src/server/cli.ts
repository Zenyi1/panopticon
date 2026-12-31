/** Dashboard without the runner, for looking around or developing: decisions are saved, but nothing is made or posted. */
import { Store } from "@pan/core";
import { startDashboard } from "./index.ts";

const { url, close } = await startDashboard({ store: new Store(), port: Number(process.env.PORT ?? 4401), runner: false });
console.log(`Dashboard at ${url} (the runner is not part of this process)`);
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => void close().finally(() => process.exit(0)));
