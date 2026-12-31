import type { Adapter } from "../adapter.ts";

export const manual: Adapter = { route: "manual", publish: async () => ({ kind: "manual", reason: "This account is posted by hand." }) };
/**
 * TikTok's own posting API. Its guidelines name tools that upload to accounts you or your team manage as not acceptable,
 * and unaudited apps can only post privately. So this route never uploads: it says why and hands the file over.
 */
export const tiktokApi: Adapter = {
  route: "tiktok_api",
  publish: async () => ({ kind: "manual", reason: "TikTok does not approve private tools that post to your own accounts, so this app cannot post there directly. Switch the account to Buffer, or post by hand." }),
};
