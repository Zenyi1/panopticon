import { useState } from "react";
import type { ChannelPage, DayViews } from "../server/data.ts";
import { PLATFORM, num } from "./lib.ts";
import { PLATFORMS } from "./platforms.ts";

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
  const W = 760, H = 210, L = 44, B = 22, T = 8, band = (W - L) / days.length, bar = Math.min(18, band - 4);
  const { top, ticks } = scale(Math.max(...days.map(total))), y = (v: number) => T + (H - T - B) * (1 - v / top);
  const hover = at === null ? null : days[at]!;
  return (
    <figure className="chart">
      <figcaption>
        <span><b>Views gained per day</b> <span className="muted">counted on the day they were measured</span></span>
        <span className="legend">{PLATFORMS.map((p) => <span key={p}><i className={`sw ${p}`} />{PLATFORM[p].name}</span>)}<button className="link" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button></span>
      </figcaption>
      {table ? (
        <div className="scroll"><table className="data"><thead><tr><th>Day</th>{PLATFORMS.map((p) => <th key={p} className="r">{PLATFORM[p].name}</th>)}<th className="r">Total</th></tr></thead>
          <tbody>{days.toReversed().map((d) => <tr key={d.day}><td>{day(d.day)}</td>{PLATFORMS.map((p) => <td key={p} className="r">{d[p].toLocaleString("en-US")}</td>)}<td className="r">{total(d).toLocaleString("en-US")}</td></tr>)}</tbody></table></div>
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
              <span className="muted">{day(hover.day)}</span><b>{total(hover).toLocaleString("en-US")} views</b>
              {PLATFORMS.map((p) => <span key={p}><i className={`key ${p}`} /><b>{hover[p].toLocaleString("en-US")}</b> {PLATFORM[p].name}</span>)}
            </div>
          )}
        </div>
      )}
    </figure>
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
  if (row.score === null) return <span className="muted">too early to say</span>;
  const s = Math.max(-LIMIT, Math.min(LIMIT, row.score)), w = (Math.abs(s) / LIMIT) * 50;
  const text = `${row.score > 0 ? "+" : ""}${row.score.toFixed(2)} against a normal video, from ${row.scored} scored`;
  return <span className="scorebar" role="img" aria-label={text} title={text}><i className={s >= 0 ? "up" : "down"} style={{ width: `${w}%`, [s >= 0 ? "left" : "right"]: "50%" }} /></span>;
}

export function Meter({ label, value, goal, note }: { label: string; value: number | null; goal: number; note?: string }) {
  return (
    <div className="meter">
      <span>{label}</span><span className="r">{value === null ? <span title="Not reported yet">–</span> : num(value)} <span className="muted">of {num(goal)}</span></span>
      <span className="track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(goal, value ?? 0)} title={note}><i style={{ width: `${Math.min(100, ((value ?? 0) / goal) * 100)}%` }} /></span>
    </div>
  );
}
