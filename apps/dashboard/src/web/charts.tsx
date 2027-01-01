import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { HStack, StackItem, VStack } from "@astryxdesign/core/Layout";
import { ProgressBar } from "@astryxdesign/core/ProgressBar";
import { Table } from "@astryxdesign/core/Table";
import { Heading, Text } from "@astryxdesign/core/Text";
import type { ChannelPage, DayViews } from "../server/data.ts";
import { PLATFORM, num } from "./lib.ts";
import { PLATFORMS } from "./platforms.ts";
import { Hint, Muted } from "./ui.tsx";

const day = (d: string) => new Date(`${d}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
/** A round axis top with three round steps below it. */
function scale(max: number) {
  if (max <= 0) return { top: 1, ticks: [0] };
  const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(1, [1, 2, 2.5, 5, 10].find((m) => m * p >= raw)! * p);
  const n = Math.ceil(max / step);
  return { top: n * step, ticks: Array.from({ length: n + 1 }, (_, i) => i * step) };
}

export function DailyViews({ days }: { days: DayViews[] }) {
  const [at, setAt] = useState<number | null>(null), [table, setTable] = useState(false);
  const total = (d: DayViews) => PLATFORMS.reduce((s, p) => s + d[p], 0);
  const W = 980, H = 240, L = 44, B = 22, T = 8, band = (W - L) / days.length, bar = Math.min(24, band - 6);
  const { top, ticks } = scale(Math.max(...days.map(total))), y = (v: number) => T + (H - T - B) * (1 - v / top);
  const hover = at === null ? null : days[at]!;
  return (
    <VStack as="figure" gap={3}>
      <HStack as="figcaption" gap={4} vAlign="center">
        <Heading level={2}>Views gained per day</Heading><StackItem size="fill"><Hint>Counted on the day they were measured</Hint></StackItem>
        {PLATFORMS.map((p) => <HStack key={p} gap={1} vAlign="center"><i className={`swatch ${p}`} /><Text type="supporting">{PLATFORM[p].name}</Text></HStack>)}
        <Button size="sm" variant="ghost" label={table ? "Show chart" : "Show table"} onClick={() => setTable(!table)} />
      </HStack>
      {table ? (
        <VStack isScrollable height="calc(var(--spacing-12) * 5.5)" tabIndex={0} aria-label="Views gained per day"><Table density="compact" idKey="day" data={days.toReversed().map((d) => ({ ...d }))} columns={[
          { key: "day", header: "Day", renderCell: (d) => day(d.day) }, ...PLATFORMS.map((p) => ({ key: p, header: PLATFORM[p].name, align: "end" as const, renderCell: (d: DayViews) => <Text hasTabularNumbers>{d[p].toLocaleString("en-US")}</Text> })),
          { key: "total", header: "Total", align: "end", renderCell: (d) => <Text hasTabularNumbers weight="semibold">{total(d).toLocaleString("en-US")}</Text> }]} /></VStack>
      ) : (
        <div className="plot">
          <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Views gained per day, stacked by platform">
            {ticks.map((t) => <g key={t}><line className="grid" x1={L} x2={W} y1={y(t)} y2={y(t)} /><text x={L - 8} y={y(t) + 4} textAnchor="end">{num(t)}</text></g>)}
            {days.map((d, i) => {
              let base = 0;
              const parts = PLATFORMS.filter((p) => d[p] > 0), x = L + band * i + (band - bar) / 2;
              return (
                <g key={d.day} tabIndex={0} role="img" aria-label={`${day(d.day)}: ${total(d)} views`} className={at === i ? "on" : ""} onPointerEnter={() => setAt(i)} onPointerLeave={() => setAt(null)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
                  <rect className="hit" x={L + band * i} y={0} width={band} height={H - B} />
                  {parts.map((p, k) => {
                    const y1 = y(base), y0 = y(base + d[p]); base += d[p];
                    const h = Math.max(0.5, y1 - y0 - (k ? 2 : 0)), r = k === parts.length - 1 ? Math.min(4, h) : 0;
                    return <path key={p} className={`fill ${p}`} d={`M${x} ${y0 + h}V${y0 + r}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}V${y0 + h}z`} />;
                  })}
                  {(days.length - 1 - i) % 7 === 0 && <text x={i === days.length - 1 ? W : L + band * i + band / 2} y={H - 5} textAnchor={i === days.length - 1 ? "end" : "middle"}>{new Date(`${d.day}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</text>}
                </g>
              );
            })}
            <line className="axis" x1={L} x2={W} y1={y(0)} y2={y(0)} />
          </svg>
          {hover && at !== null && (
            <div className="tip" style={{ left: `${((L + band * (at + 0.5)) / W) * 100}%`, transform: `translateX(${at > days.length * 0.7 ? "calc(-100% - 14px)" : "14px"})` }}>
              <Muted>{day(hover.day)}</Muted><Text weight="semibold">{total(hover).toLocaleString("en-US")} views</Text>
              {PLATFORMS.map((p) => <HStack key={p} gap={1.5} vAlign="center"><i className={`key ${p}`} /><Text weight="semibold" hasTabularNumbers>{hover[p].toLocaleString("en-US")}</Text><Muted>{PLATFORM[p].name}</Muted></HStack>)}
            </div>
          )}
        </div>
      )}
    </VStack>
  );
}

export function Spark({ values }: { values: number[] }) {
  const W = 112, H = 24, max = Math.max(...values, 1), pts = values.map((v, i) => [2 + (i * (W - 8)) / (values.length - 1), H - 3 - (v / max) * (H - 7)] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L"), end = pts.at(-1)!;
  return <svg className="spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Daily views over 28 days, best day ${num(max)}`}><title>{`Daily views, last 28 days (today is not complete). Best day: ${num(max)}`}</title><path className="wash" d={`M${line}L${end[0]} ${H - 3}L2 ${H - 3}z`} /><path d={`M${line}`} /></svg>;
}

type Trait = ChannelPage["traits"][number];
const LIMIT = 1;
/** How videos with this choice did against a normal video of the channel (the middle line). */
export function ScoreBar({ row }: { row: Trait["rows"][number] }) {
  if (row.score === null) return <Muted>too early to say</Muted>;
  const s = Math.max(-LIMIT, Math.min(LIMIT, row.score)), w = (Math.abs(s) / LIMIT) * 50;
  const text = `${row.score > 0 ? "+" : ""}${row.score.toFixed(2)} against a normal video, from ${row.scored} scored`;
  return <span className="scorebar" role="img" aria-label={text} title={text}><i className={s >= 0 ? "up" : "down"} style={{ width: `${w}%`, [s >= 0 ? "left" : "right"]: "50%" }} /></span>;
}

/** How far an account is towards a threshold. An unknown value shows a dash, not 0. */
export const Meter = ({ label, value, goal }: { label: string; value: number | null; goal: number }) =>
  <ProgressBar label={label} value={Math.min(goal, value ?? 0)} max={goal} hasValueLabel formatValueLabel={() => `${value === null ? "–" : num(value)} of ${num(goal)}`} />;
