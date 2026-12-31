import type { Store } from "./db.ts";
/** Global switch "paused" or per-channel "paused:<id>". Paused means no producing, posting or automatic replies. */
export const isPaused = (store: Store, channelId?: string) =>
  store.setting("paused") === "1" || (channelId !== undefined && store.setting(`paused:${channelId}`) === "1");
