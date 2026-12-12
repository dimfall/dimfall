import { scaleBand, scaleLinear } from "@visx/scale";
import { useEffect, useRef, useState } from "react";
import { labelStep, useWidth } from "./charts.tsx";

/**
 * The Advanced charts (brief: stats-advanced): SVG drawn at the real width, colours only from the
 * chart tokens (one series: the accent; categories: `series-1..5` in fixed order; magnitude:
 * `seq-0..5`). Colour is never the only cue: every multi-series chart has a legend, the details
 * line names the series, and each chart has a table for screen readers. No animation beyond what
 * the page does (an opacity fade on data change).
 */

/** Fill colours for chart series, in order. */
export const SERIES_FILL = [
  "fill-series-1",
  "fill-series-2",
  "fill-series-3",
  "fill-series-4",
  "fill-series-5",
];
/** Background tints matching `SERIES_FILL`. */
export const SERIES_BG = [
  "bg-series-1",
  "bg-series-2",
  "bg-series-3",
  "bg-series-4",
  "bg-series-5",
];
const SEQ_FILL = [
  "fill-seq-0",
  "fill-seq-1",
  "fill-seq-2",
  "fill-seq-3",
  "fill-seq-4",
  "fill-seq-5",
];
const SEQ_BG = ["bg-seq-0", "bg-seq-1", "bg-seq-2", "bg-seq-3", "bg-seq-4", "bg-seq-5"];

/** Hides decorative SVG parts from assistive tech (spread, so the markup lint does not mistake them for focusable). */
const HIDDEN = { "aria-hidden": true } as const;

const numbers = new Intl.NumberFormat();
const HOURS = Array.from({ length: 24 }, (_, i) => i);

/** A legend: a swatch and a name each. */
export function Legend({ items }: { items: { id: string; label: string; swatch: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 t-meta text-ink-muted">
      {items.map((i) => (
        <li key={i.id} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2.5 flex-none rounded-[3px] ${i.swatch}`} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

/** The line under a chart that says what is pointed at or focused. */
function Detail({ children }: { children: React.ReactNode }) {
  return (
    <p className="min-h-5 t-meta text-ink" data-testid="chart-detail">
      {children}
    </p>
  );
}

/** Columns for each month: the period and, beside it, the comparison. */
export function CompareBars({
  months,
  names,
  format,
  caption,
  height = 190,
  maxLabels,
}: {
  months: { id: string; label: string; short?: string; values: number[] }[];
  /** One name per series: the first is the period, the second the comparison. */
  names: string[];
  format: (v: number) => string;
  caption: string;
  height?: number;
  /** At most this many labels on the axis (days: about eight). */
  maxLabels?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const pad = { top: 18, bottom: 22, left: 32 };
  const w = Math.max(0, width - pad.left);
  const h = height - pad.top - pad.bottom;
  const groups = names.length;
  const max = Math.max(1, ...months.flatMap((d) => d.values));
  const x = scaleBand({ domain: months.map((d) => d.id), range: [0, w], padding: 0.2 });
  const y = scaleLinear({ domain: [0, max], range: [h, 0], nice: true });
  const inner = x.bandwidth() / groups;
  // Each series is labelled directly at its own peak (never a label on an empty bar).
  const peaks = Array.from({ length: groups }, (_, g) =>
    months.reduce(
      (best, d, i) => ((d.values[g] ?? 0) > (months[best]?.values[g] ?? 0) ? i : best),
      0,
    ),
  );
  const step = Math.max(
    labelStep(months.length, w, 36),
    maxLabels ? Math.ceil(months.length / maxLabels) : 1,
  );
  const detail = (i: number) => {
    const d = months[i];
    if (!d) return "";
    return `${d.label}: ${names.map((n, g) => `${n} ${format(d.values[g] ?? 0)}`).join(" · ")}`;
  };

  return (
    <div ref={ref} className="relative flex flex-col gap-1">
      <Detail>{active === null ? "" : detail(active)}</Detail>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <td />
              {names.map((n) => (
                <th key={n} scope="col">
                  {n}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((d) => (
              <tr key={d.id}>
                <th scope="row">{d.label}</th>
                {names.map((n, g) => (
                  <td key={n}>{format(d.values[g] ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {width > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: an svg cannot be a fieldset
        <svg
          width={width}
          height={height}
          role="group"
          aria-label={caption}
          className="block touch-pan-y"
          onPointerLeave={() => setActive(null)}
        >
          {y.ticks(3).map((t) => (
            <g key={t} {...HIDDEN}>
              <line
                x1={pad.left}
                x2={width}
                y1={pad.top + y(t)}
                y2={pad.top + y(t)}
                className="stroke-hairline"
              />
              <text
                x={pad.left - 8}
                y={pad.top + y(t)}
                dy="0.32em"
                textAnchor="end"
                className="t-micro fill-ink-muted"
              >
                {numbers.format(t)}
              </text>
            </g>
          ))}
          {months.map((d, i) => {
            const bx = pad.left + (x(d.id) ?? 0);
            const dim = active !== null && active !== i;
            return (
              <g key={d.id}>
                <g {...HIDDEN}>
                  {d.values.map((v, g) => (
                    <rect
                      key={names[g]}
                      x={bx + g * inner}
                      y={pad.top + y(v)}
                      width={Math.max(2, inner - 1)}
                      height={Math.max(v > 0 ? 2 : 0, h - y(v))}
                      rx={Math.min(3, inner / 2)}
                      className={`${SERIES_FILL[g]} transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${dim ? "opacity-40" : ""}`}
                    />
                  ))}
                  {d.values.map((v, g) =>
                    peaks[g] === i && v > 0 ? (
                      <text
                        key={`l${names[g]}`}
                        x={bx + g * inner + inner / 2}
                        y={pad.top + y(v) - 3}
                        textAnchor="middle"
                        className="t-micro pointer-events-none fill-ink"
                      >
                        {numbers.format(v)}
                      </text>
                    ) : null,
                  )}
                </g>
                {/* The whole month is the target, for a pointer and for the keyboard. */}
                {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: a month is read out as one picture by keyboard */}
                <rect
                  x={bx - (x.step() - x.bandwidth()) / 2}
                  y={0}
                  width={x.step()}
                  height={height - pad.bottom}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={detail(i)}
                  className="outline-hidden focus-visible:stroke-accent"
                  strokeWidth={2}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                />
                {i % step === 0 && (
                  <text
                    {...HIDDEN}
                    x={bx + x.bandwidth() / 2}
                    y={height - 6}
                    textAnchor="middle"
                    className="t-micro pointer-events-none fill-ink-muted"
                  >
                    {d.short ?? d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Viewings per month stacked by source. */
export function StackedBars({
  months,
  series,
  caption,
  format,
  height = 170,
}: {
  months: { id: string; label: string; counts: number[] }[];
  series: { id: string; label: string; neutral?: boolean }[];
  caption: string;
  format: (v: number) => string;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const pad = { top: 8, bottom: 22, left: 32 };
  const w = Math.max(0, width - pad.left);
  const h = height - pad.top - pad.bottom;
  const totals = months.map((d) => d.counts.reduce((s, n) => s + n, 0));
  const max = Math.max(1, ...totals);
  const x = scaleBand({ domain: months.map((d) => d.id), range: [0, w], padding: 0.3 });
  const y = scaleLinear({ domain: [0, max], range: [h, 0], nice: true });
  const step = labelStep(months.length, w, 36);
  const detail = (i: number) => {
    const d = months[i];
    if (!d) return "";
    const parts = series
      .map((s, k) => ({ s, n: d.counts[k] ?? 0 }))
      .filter((p) => p.n > 0)
      .map((p) => `${p.s.label} ${format(p.n)}`);
    return `${d.label}: ${format(totals[i] ?? 0)}${parts.length ? ` (${parts.join(" · ")})` : ""}`;
  };

  return (
    <div ref={ref} className="relative flex flex-col gap-1">
      <Detail>{active === null ? "" : detail(active)}</Detail>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <td />
              {series.map((s) => (
                <th key={s.id} scope="col">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((d) => (
              <tr key={d.id}>
                <th scope="row">{d.label}</th>
                {series.map((s, k) => (
                  <td key={s.id}>{format(d.counts[k] ?? 0)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {width > 0 && (
        // biome-ignore lint/a11y/useSemanticElements: an svg cannot be a fieldset
        <svg
          width={width}
          height={height}
          role="group"
          aria-label={caption}
          className="block touch-pan-y"
          onPointerLeave={() => setActive(null)}
        >
          {y.ticks(3).map((t) => (
            <g key={t} {...HIDDEN}>
              <line
                x1={pad.left}
                x2={width}
                y1={pad.top + y(t)}
                y2={pad.top + y(t)}
                className="stroke-hairline"
              />
              <text
                x={pad.left - 8}
                y={pad.top + y(t)}
                dy="0.32em"
                textAnchor="end"
                className="t-micro fill-ink-muted"
              >
                {numbers.format(t)}
              </text>
            </g>
          ))}
          {months.map((d, i) => {
            const bx = pad.left + (x(d.id) ?? 0);
            const dim = active !== null && active !== i;
            let acc = 0;
            return (
              <g key={d.id}>
                <g {...HIDDEN}>
                  {d.counts.map((n, k) => {
                    const top = pad.top + y(acc + n);
                    const hh = y(acc) - y(acc + n);
                    acc += n;
                    return n > 0 ? (
                      <rect
                        key={series[k]?.id ?? k}
                        x={bx}
                        y={top}
                        width={x.bandwidth()}
                        height={Math.max(1, hh - 1)}
                        className={`${series[k]?.neutral ? "fill-div-mid" : (SERIES_FILL[k] ?? SERIES_FILL[4])} transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${dim ? "opacity-40" : ""}`}
                      />
                    ) : null;
                  })}
                </g>
                {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: a month is read out as one picture by keyboard */}
                <rect
                  x={bx - (x.step() - x.bandwidth()) / 2}
                  y={0}
                  width={x.step()}
                  height={height - pad.bottom}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={detail(i)}
                  className="outline-hidden focus-visible:stroke-accent"
                  strokeWidth={2}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                />
                {i % step === 0 && (
                  <text
                    {...HIDDEN}
                    x={bx + x.bandwidth() / 2}
                    y={height - 6}
                    textAnchor="middle"
                    className="t-micro pointer-events-none fill-ink-muted"
                  >
                    {d.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/**
 * Day of the week by hour: viewings started, six steps of the amber ramp, Monday first. `cells`
 * is by weekday from Sunday, as the server sends it. The phone shows 06:00 to midnight, where
 * nearly everything happens, and scrolls to the rest.
 */
export function HourHeat({
  cells,
  dayLabels,
  caption,
  detail,
  less,
  more,
}: {
  /** Weekday 0 (Sunday) to 6, then hour 0 to 23. */
  cells: number[][];
  /** Labels for Sunday to Saturday. */
  dayLabels: string[];
  caption: string;
  detail: (day: string, hour: number, count: number) => string;
  less: string;
  more: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  // The hour each row's single tab stop points at; arrows move it, up and down change row.
  const [hourAt, setHourAt] = useState<number[]>(() => Array(7).fill(20));
  const [focused, setFocused] = useState<number | null>(null);
  const order = [1, 2, 3, 4, 5, 6, 0];
  const max = Math.max(1, ...cells.flat());
  const level = (n: number) => (n === 0 ? 0 : Math.min(5, Math.max(1, Math.ceil((n / max) * 5))));
  const cell = 19;
  const gap = 2;
  // The day names stay put beside the grid while the hours scroll on a phone.
  const DAYW = 34;
  const W = 24 * (cell + gap);
  const H = 7 * (cell + gap) + 18;
  const scroller = useRef<HTMLDivElement>(null);
  const rows = useRef<(SVGRectElement | null)[]>([]);
  // Where it overflows, start at 06:00: nearly everything happens after it.
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = 6 * (cell + gap);
  }, []);
  const labelOf = (d: number, hr: number) => detail(dayLabels[d] ?? "", hr, cells[d]?.[hr] ?? 0);
  const move = (row: number, key: string): boolean => {
    const hr = hourAt[row] ?? 0;
    let next = hr;
    if (key === "ArrowRight") next = Math.min(23, hr + 1);
    else if (key === "ArrowLeft") next = Math.max(0, hr - 1);
    else if (key === "Home") next = 0;
    else if (key === "End") next = 23;
    else if (key === "ArrowDown" || key === "ArrowUp") {
      const to = Math.min(6, Math.max(0, row + (key === "ArrowDown" ? 1 : -1)));
      if (to === row) return true;
      setHourAt((a) => a.map((v, i) => (i === to ? hr : v)));
      rows.current[to]?.focus();
      setActive(labelOf(order[to] ?? 0, hr));
      return true;
    } else return false;
    setHourAt((a) => a.map((v, i) => (i === row ? next : v)));
    setActive(labelOf(order[row] ?? 0, next));
    return true;
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="min-h-5 t-meta text-ink" data-testid="chart-detail" aria-live="polite">
        {active ?? ""}
      </p>
      <div className="sr-only">
        <table>
          <caption>{caption}</caption>
          <thead>
            <tr>
              <td />
              {HOURS.map((hr) => (
                <th key={`h${hr}`} scope="col">
                  {hr}:00
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((d) => (
              <tr key={d}>
                <th scope="row">{dayLabels[d]}</th>
                {HOURS.map((hr) => (
                  <td key={`c${hr}`}>{cells[d]?.[hr] ?? 0}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex">
        <svg width={DAYW} height={H} aria-hidden="true" className="block flex-none">
          {order.map((d, row) => (
            <text
              key={d}
              x={0}
              y={row * (cell + gap) + cell - 5}
              className="t-micro fill-ink-muted"
            >
              {dayLabels[d]}
            </text>
          ))}
        </svg>
        <div ref={scroller} className="min-w-0 flex-1 overflow-x-auto rounded-md">
          {/* biome-ignore lint/a11y/useSemanticElements: an svg cannot be a fieldset */}
          <svg
            width={W}
            height={H}
            viewBox={`0 0 ${W} ${H}`}
            role="group"
            aria-label={caption}
            className="block"
            style={{ minWidth: W }}
            onPointerLeave={() => setActive(null)}
          >
            {order.map((d, row) => (
              <g key={d}>
                <g {...HIDDEN}>
                  {HOURS.map((hr) => {
                    const n = cells[d]?.[hr] ?? 0;
                    const label = labelOf(d, hr);
                    return (
                      <rect
                        key={`c${hr}`}
                        x={hr * (cell + gap)}
                        y={row * (cell + gap)}
                        width={cell}
                        height={cell}
                        rx={3}
                        className={SEQ_FILL[level(n)]}
                        onPointerEnter={() => setActive(label)}
                        onPointerDown={() => setActive(label)}
                      />
                    );
                  })}
                </g>
                {/* One tab stop per row; the arrows move along it. */}
                {/* biome-ignore lint/a11y/noInteractiveElementToNoninteractiveRole: a row is read out as one picture by keyboard */}
                <rect
                  ref={(el) => {
                    rows.current[row] = el;
                  }}
                  x={0}
                  y={row * (cell + gap)}
                  width={24 * (cell + gap)}
                  height={cell}
                  fill="transparent"
                  tabIndex={0}
                  role="img"
                  aria-label={labelOf(d, hourAt[row] ?? 0)}
                  className="outline-hidden"
                  onFocus={() => {
                    setFocused(row);
                    setActive(labelOf(d, hourAt[row] ?? 0));
                  }}
                  onBlur={() => setFocused((f) => (f === row ? null : f))}
                  onKeyDown={(e) => {
                    if (move(row, e.key)) e.preventDefault();
                  }}
                />
                {focused === row && (
                  <rect
                    {...HIDDEN}
                    x={(hourAt[row] ?? 0) * (cell + gap) - 1}
                    y={row * (cell + gap) - 1}
                    width={cell + 2}
                    height={cell + 2}
                    rx={4}
                    fill="none"
                    strokeWidth={2}
                    className="pointer-events-none stroke-accent"
                  />
                )}
              </g>
            ))}
            {HOURS.filter((hr) => hr % 3 === 0).map((hr) => (
              <text
                key={hr}
                {...HIDDEN}
                x={hr * (cell + gap) + cell / 2}
                y={H - 3}
                textAnchor="middle"
                className="t-micro fill-ink-muted"
              >
                {hr}
              </text>
            ))}
          </svg>
        </div>
      </div>
      <div aria-hidden="true" className="flex items-center gap-1 t-micro text-ink-muted">
        <span className="mr-1">{less}</span>
        {SEQ_BG.map((c) => (
          <span key={c} className={`h-3 w-5 first:rounded-l-[3px] last:rounded-r-[3px] ${c}`} />
        ))}
        <span className="ml-1">{more}</span>
      </div>
    </div>
  );
}

/** One bar from the middle: amber to the right (you rated higher), blue to the left (lower). */
export function DivergingBar({ diff, max }: { diff: number; max: number }) {
  const share = Math.min(1, Math.abs(diff) / Math.max(0.5, max)) * 50;
  const up = diff >= 0;
  return (
    <span aria-hidden="true" className="relative block h-3 w-full rounded-full bg-track">
      <span className="absolute inset-y-0 left-1/2 w-px bg-div-mid" />
      <span
        className={`absolute inset-y-0 rounded-full ${up ? "bg-div-up" : "bg-div-down"}`}
        style={up ? { left: "50%", width: `${share}%` } : { right: "50%", width: `${share}%` }}
      />
    </span>
  );
}

/** The outcome of started series as one stacked bar. */
export function OutcomeBar({
  parts,
  label,
}: {
  parts: { id: string; value: number }[];
  label: string;
}) {
  return (
    <div role="img" aria-label={label} className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
      {parts.map((p, i) =>
        p.value > 0 ? <span key={p.id} className={SERIES_BG[i]} style={{ flex: p.value }} /> : null,
      )}
    </div>
  );
}
