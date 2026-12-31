import type { ChannelConfig } from "@pan/core";

const DAY = 86_400_000;
/** The parts of an instant as seen on a clock in `tz`. */
function local(at: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at).map((x) => [x.type, Number(x.value)])) as Record<string, number>;
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!);
}
/** Instant at which a clock in `tz` shows the given wall time (expressed as if UTC). Handles daylight saving. */
export function wallToInstant(wall: number, tz: string): number {
  let t = wall;
  for (let i = 0; i < 2; i++) t = wall - (local(t, tz) - t);
  return t;
}
/** Every posting slot after `from`, up to `days` ahead, in order. */
export function upcomingSlots(channel: ChannelConfig, from: Date, days: number): Date[] {
  const { timezone, slots, days: weekdays } = channel.schedule;
  const start = from.getTime(), end = start + days * DAY;
  const today = Math.floor(local(Math.floor(start / 1000) * 1000, timezone) / DAY) * DAY;
  const out: number[] = [];
  for (let d = 0; d <= days + 1; d++) {
    const midnight = today + d * DAY;
    if (!weekdays.includes(new Date(midnight).getUTCDay())) continue;
    for (const s of slots) {
      const [h, m] = s.split(":").map(Number) as [number, number];
      const t = wallToInstant(midnight + (h * 60 + m) * 60_000, timezone);
      if (t > start && t <= end) out.push(t);
    }
  }
  return [...new Set(out)].sort((a, b) => a - b).map((t) => new Date(t));
}
