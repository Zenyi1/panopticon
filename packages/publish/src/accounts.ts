import { newId, now as isoNow, type Account, type AccountRoute, type ChannelConfig, type Platform, type Store } from "@pan/core";
import { updateSecrets } from "./secrets.ts";

/** Buffer's free plan holds three accounts. Raise the setting "publish.bufferSlots" after upgrading. */
const bufferSlots = (store: Store) => Number(store.setting("publish.bufferSlots") ?? 3);
export const bufferSlotsLeft = (store: Store) => bufferSlots(store) - store.list("accounts", { route: "buffer" }).length;

/**
 * YouTube and Instagram accept posts straight from the owner's own app. TikTok does not approve such apps,
 * so Buffer's few free places all go to TikTok; TikTok accounts beyond that are posted by hand.
 */
function defaultRoute(store: Store, p: Platform): AccountRoute {
  if (p === "youtube") return "youtube_api";
  if (p === "instagram") return "instagram_api";
  return bufferSlotsLeft(store) > 0 ? "buffer" : "manual";
}
export function ensureAccounts(store: Store, channel: ChannelConfig): Account[] {
  return channel.platforms.map((platform) => {
    const have = store.get("accounts", { channelId: channel.id, platform });
    if (have) return have;
    store.sql.exec("SAVEPOINT ensure_account"); // two runners may start together
    try {
      const a = store.insert("accounts", { id: newId("acc"), channelId: channel.id, platform, handle: null, route: defaultRoute(store, platform), status: "not_created", meta: {}, followers: null, monetized: false, error: null, updatedAt: isoNow() });
      store.sql.exec("RELEASE ensure_account");
      return a;
    } catch (e) {
      store.sql.exec("ROLLBACK TO ensure_account; RELEASE ensure_account");
      const other = store.get("accounts", { channelId: channel.id, platform });
      if (other) return other;
      throw e;
    }
  });
}
const ROUTES: Record<Platform, AccountRoute[]> = { youtube: ["youtube_api", "buffer", "manual"], instagram: ["instagram_api", "buffer", "manual"], tiktok: ["buffer", "manual"] };
export const routesFor = (p: Platform) => ROUTES[p];

/** The owner's decision, from the dashboard or command line. A new route always has to be connected again. */
export function setRoute(store: Store, channelId: string, platform: Platform, route: AccountRoute): Account {
  const a = store.get("accounts", { channelId, platform });
  if (!a) throw new Error("There is no such account yet.");
  if (!ROUTES[platform].includes(route)) throw new Error(`${platform} cannot be posted through ${route}.`);
  if (a.route === route) return a;
  if (route === "buffer" && bufferSlotsLeft(store) <= 0) throw new Error("All Buffer places are taken. Move another account off Buffer first.");
  updateSecrets((s) => { delete s.tokens[a.id]; });
  store.update("accounts", { id: a.id }, { route, status: route === "manual" ? "connected" : "needs_connection", error: null, updatedAt: isoNow() });
  store.log("owner", `${platform} is now posted through ${route === "manual" ? "you, by hand" : route}`, { channelId });
  return store.get("accounts", { id: a.id })!;
}
