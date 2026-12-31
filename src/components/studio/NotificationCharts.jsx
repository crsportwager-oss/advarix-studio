// Charts for notification analytics, drawn as plain SVG and HTML. Colours follow the series, never the rank;
// every chart has a table view, and values are always written in text colours.
import { AlertTriangle, BarChart3, Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";

// Validated (colour-blind safe, 3:1 on the card) for the dark card surface #0e1220.
export const SERIES = { email: "#338ced", push: "#e76624" };
const CRITICAL = "#dc3c3d";

const shortDate = (iso) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
const n = (v) => Number(v ?? 0).toLocaleString();

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * p * 4 >= v) * p;
  return step * 4;
}

export function Legend({ items }) {
  return (
    <ul className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-label="Legend">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: i.color }} />{i.label}</li>
      ))}
    </ul>
  );
}

/** Notifications sent per day, email and push stacked, with a hover tooltip per day. */
const SENT_SERIES = [{ key: "email", label: "Email", color: SERIES.email }, { key: "push", label: "Push", color: SERIES.push }];

/** Stacked daily bars for two series (email and push unless told otherwise). */
export function DailyBars({ daily, series = SENT_SERIES, label = "Notifications sent per day, email and push" }) {
  const [a, b] = series;
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const H = 220, top = 12, bottom = 26, left = 36;
  const plotW = Math.max(0, width - left - 4);
  const max = niceMax(Math.max(...daily.map((d) => (d[a.key] ?? 0) + (d[b.key] ?? 0)), 0));
  const y = (v) => top + (H - top - bottom) * (1 - v / max);
  const slot = plotW / Math.max(daily.length, 1);
  const barW = Math.max(2, Math.min(28, slot * 0.7));
  const every = Math.ceil(daily.length / Math.max(1, Math.floor(plotW / 64)));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(max * t));

  const bar = (x, y0, y1, color, roundTop) => {
    const h = Math.max(0, y0 - y1);
    if (h <= 0) return null;
    const r = roundTop ? Math.min(4, h, barW / 2) : 0;
    const d = `M${x},${y0} V${y1 + r} ${r ? `Q${x},${y1} ${x + r},${y1}` : ""} H${x + barW - r} ${r ? `Q${x + barW},${y1} ${x + barW},${y1 + r}` : ""} V${y0} Z`;
    return <path d={d} fill={color} />;
  };

  return (
    <div ref={ref} className="relative w-full" onMouseLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={H} role="img" aria-label={label}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={left} x2={width - 4} y1={y(t)} y2={y(t)} stroke="currentColor" className="text-border" strokeWidth={t === 0 ? 1 : 0.5} strokeDasharray={t === 0 ? undefined : "2 4"} />
              <text x={left - 6} y={y(t) + 4} textAnchor="end" className="fill-muted-foreground text-[10px]">{n(t)}</text>
            </g>
          ))}
          {daily.map((d, i) => {
            const x = left + i * slot + (slot - barW) / 2;
            const base = y(0);
            const eTop = y(d[a.key] ?? 0);
            const pTop = y((d[a.key] ?? 0) + (d[b.key] ?? 0));
            const gap = d[a.key] && d[b.key] ? 2 : 0; // a 2px surface gap between the two segments
            return (
              <g key={d.date} opacity={hover === null || hover === i ? 1 : 0.45}>
                {bar(x, base, eTop, a.color, !d[b.key])}
                {bar(x, eTop - gap, pTop, b.color, true)}
                {i % every === 0 && <text x={x + barW / 2} y={H - 8} textAnchor="middle" className="fill-muted-foreground text-[10px]">{shortDate(d.date)}</text>}
                <rect x={left + i * slot} y={top} width={slot} height={H - top - bottom} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={-1} />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && daily[hover] && (
        <div role="tooltip" className="pointer-events-none absolute z-10 min-w-36 rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(0, left + hover * slot + slot / 2 - 72), Math.max(0, width - 150)), top: 0 }}>
          <p className="font-medium">{shortDate(daily[hover].date)}</p>
          {series.map((sr, k) => <p key={sr.key} className={cn("flex items-center gap-1.5", k === 0 && "mt-1")}><span aria-hidden className="h-2 w-2 rounded-sm" style={{ background: sr.color }} />{sr.label} <span className="ml-auto tabular-nums">{n(daily[hover][sr.key])}</span></p>)}
          {daily[hover].failed > 0 && <p className="mt-1 flex items-center gap-1.5 text-muted-foreground"><AlertTriangle className="h-3 w-3" style={{ color: CRITICAL }} aria-hidden />Failed <span className="ml-auto tabular-nums">{n(daily[hover].failed)}</span></p>}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars, one series, with the value written at the end of each bar. */
export function HBars({ rows, max, format = n, label = "Value", extra }) {
  const top = max ?? Math.max(...rows.map((r) => r.value), 1);
  const [hover, setHover] = useState(null);
  return (
    <ul className="space-y-2.5" aria-label={label}>
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-sm sm:grid-cols-[minmax(7rem,10rem)_1fr]" onMouseEnter={() => setHover(r.key)} onMouseLeave={() => setHover(null)}>
          <span className="truncate text-muted-foreground">{r.label}</span>
          {/* On phones the bar gets its own line below the label and value. */}
          <div className="contents sm:flex sm:items-center sm:gap-2">
            <div className="order-last col-span-2 h-3 sm:order-none sm:col-span-1 sm:flex-1">
              <div className={cn("h-full rounded-r-[4px] transition-opacity", hover && hover !== r.key && "opacity-50")} style={{ width: `${Math.max(r.value ? 1 : 0, (r.value / top) * 100)}%`, background: SERIES.email }} title={`${r.label}: ${format(r.value)}`} />
            </div>
            <span className="flex shrink-0 items-center justify-end gap-2">
              <span className="w-16 text-right tabular-nums">{format(r.value)}</span>
              {extra?.(r)}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function FailedNote({ count }) {
  if (!count) return <span className="w-20 shrink-0" />;
  return <span className="flex w-20 shrink-0 items-center gap-1 text-xs text-muted-foreground"><AlertTriangle className="h-3 w-3" style={{ color: CRITICAL }} aria-hidden />{n(count)} failed</span>;
}

export function DataTable({ caption, columns, rows }) {
  const body = useMemo(() => rows, [rows]);
  return (
    <div className="max-h-72 overflow-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
          <tr>{columns.map((c) => <th key={c.key} scope="col" className={cn("px-3 py-2 font-medium", c.numeric ? "text-right" : "text-left")}>{c.label}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-border">
          {body.map((r, i) => (
            <tr key={i}>{columns.map((c) => <td key={c.key} className={cn("px-3 py-1.5", c.numeric && "text-right tabular-nums")}>{c.format ? c.format(r[c.key], r) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One headline number. */
export function Tile({ label, value, sub }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </Card>
  );
}

/** A chart with a switch to show the same numbers as a table. */
export function Section({ title, description, legend, chart, table }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        <Button size="sm" variant="ghost" className="h-8" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? <><BarChart3 className="mr-1 h-3.5 w-3.5" aria-hidden />Show chart</> : <><Table2 className="mr-1 h-3.5 w-3.5" aria-hidden />Show table</>}
        </Button>
      </div>
      {asTable ? table : <>{legend && <div className="mb-3">{legend}</div>}{chart}</>}
    </Card>
  );
}

export { CRITICAL, shortDate, n as formatCount };
