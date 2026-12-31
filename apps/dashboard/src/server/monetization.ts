import type { Platform } from "@pan/core";

/**
 * Entry lines published by the platforms. This is the only place they live.
 * When one changes, add a line with the date it starts; the newest line that has started is used, the next one is announced.
 */
interface Line { from: string; followers: number; views: number; days: number; other?: string; source: string }
export const LINES: Record<Platform, { program: string; note: string; source: string; lines: Line[] }> = {
  youtube: {
    program: "Partner Program, Shorts ads", note: "YouTube reviews the channel first. Mass-produced or repetitive videos cannot earn.", source: "https://support.google.com/youtube/answer/72851",
    lines: [
      { from: "2023-02-01", followers: 1_000, views: 10_000_000, days: 90, other: "4,000 watch hours in a year", source: "https://support.google.com/youtube/answer/72851" },
      { from: "2027-02-01", followers: 1_000, views: 20_000_000, days: 90, other: "8,000 watch hours in a year", source: "https://support.google.com/youtube/answer/12843009" },
    ],
  },
  tiktok: {
    program: "Creator Rewards", note: "Only videos over 1 minute earn. Needs a personal account, age 18+ and a supported country. TikTok may not accept AI-made videos as original, so do not count on this until an account has been paid.",
    source: "https://support.tiktok.com/en/business-and-creator/creator-rewards-program/creator-rewards-program",
    lines: [{ from: "2024-03-01", followers: 10_000, views: 100_000, days: 30, source: "https://support.tiktok.com/en/business-and-creator/creator-rewards-program/creator-rewards-program" }],
  },
  instagram: {
    program: "Gifts, subscriptions and invited bonuses", note: "Instagram publishes no single line for Reels, and its own pages disagree. The Professional dashboard in the app shows what the account can use.",
    source: "https://creators.instagram.com/blog/giving-more-creators-around-the-world-ways-to-earn-money", lines: [],
  },
};
export const LINES_CHECKED = "31 December 2026";

export function rule(platform: Platform, at = new Date()) {
  const { lines, ...r } = LINES[platform], day = at.toISOString().slice(0, 10);
  return { ...r, now: lines.findLast((l) => l.from <= day) ?? null, next: lines.find((l) => l.from > day) ?? null };
}
