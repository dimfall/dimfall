import { curveMonotoneX } from "@visx/curve";
import { Group } from "@visx/group";
import { scaleBand, scaleLinear } from "@visx/scale";
import { AreaClosed, BarRounded, LinePath, Pie } from "@visx/shape";
import { type PointerEvent, useId, useLayoutEffect, useRef, useState } from "react";

/**
 * The charts on Statistics (ADR 0020): drawn with visx, styled with the tokens (the chart colour,
 * hairlines, the type scale), and only `transform` and `opacity` animate. On the first view they
 * draw in, staggered; pointing at a bar or a month shows its value, and the largest one
 * is labelled from the start. Every chart has a table alternative for screen readers
 * (engineering §10); the drawing itself is hidden from them.
 */

/** One bar, slice or point in a chart. */
export interface Datum {
  id: string;
  label: string;
  /** What the axis shows when that is shorter than the label (a day of the month). */
  short?: string;
  value: number;
}

const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });
const numbers = new Intl.NumberFormat();

/** Each item enters one stagger step after the one before, at most twelve steps in. */
const delay = (i: number) => ({
  animationDelay: `calc(var(--duration-stagger) * ${Math.min(i, 12)})`,
});

/** The width of the element, followed as it changes (charts are drawn to fit it). */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      if (e) setWidth(Math.round(e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** The numbers behind a chart, for screen readers. */
export function ChartTable({
  caption,
  rows,
}: {
  caption: string;
  rows: { id: string; label: string; value: string }[];
}) {
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.label}</th>
              <td>{r.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The index of the largest value: the one labelled while nothing is pointed at. */
const peakOf = (data: Datum[]) =>
  data.reduce((best, d, i) => (d.value > (data[best]?.value ?? -1) ? i : best), 0);

/** A label's anchor so it stays inside the chart near the edges. */
const anchor = (x: number, width: number) =>
  x < 28 ? "start" : x > width - 28 ? "end" : ("middle" as const);

/** Show every n-th axis label so they never collide. */
export const labelStep = (count: number, width: number, room: number) =>
  Math.max(1, Math.ceil(count / Math.max(1, Math.floor(width / room))));

/**
 * A soft area under a line, for a value over time (hours per month): hairline gridlines with their
 * values, the line in the chart colour over a fading wash of it.
 */
export function AreaChart({
  data,
  caption,
  format,
  animate,
  height = 200,
}: {
  data: Datum[];
  caption: string;
  format: (v: number) => string;
  animate: boolean;
  height?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const wash = useId();
  const pad = { top: 28, right: 8, bottom: 24, left: 32 };
  const w = Math.max(0, width - pad.left - pad.right);
  const h = height - pad.top - pad.bottom;
  const max = Math.max(1, ...data.map((d) => d.value));
  const x = scaleLinear({ domain: [0, Math.max(1, data.length - 1)], range: [0, w] });
  const y = scaleLinear({ domain: [0, max], range: [h, 0], nice: true });
  const xAt = (i: number) => (data.length === 1 ? w / 2 : x(i));
  const step = labelStep(data.length, w, 44);
  const shown = active ?? peakOf(data);
  const point = data[shown];

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = data.length === 1 ? 0 : Math.round(x.invert(e.clientX - r.left - pad.left));
    setActive(Math.min(data.length - 1, Math.max(0, i)));
  };

  return (
    <div ref={ref} className="relative">
      <ChartTable
        caption={caption}
        rows={data.map((d) => ({ id: d.id, label: d.label, value: format(d.value) }))}
      />
      {width > 0 && (
        <svg
          width={width}
          height={height}
          aria-hidden="true"
          className="block touch-pan-y"
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
        >
          <defs>
            <linearGradient id={wash} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--c-chart)" stopOpacity={0.32} />
              <stop offset="100%" stopColor="var(--c-chart)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <Group left={pad.left} top={pad.top}>
            {y.ticks(3).map((t) => (
              <g key={t}>
                <line x1={0} x2={w} y1={y(t)} y2={y(t)} className="stroke-hairline" />
                <text
                  x={-8}
                  y={y(t)}
                  dy="0.32em"
                  textAnchor="end"
                  className="t-micro fill-ink-muted"
                >
                  {numbers.format(t)}
                </text>
              </g>
            ))}
            <g className={animate ? "chart-rise" : undefined}>
              <AreaClosed
                data={data}
                x={(_, i) => xAt(i)}
                y={(d) => y(d.value)}
                yScale={y}
                curve={curveMonotoneX}
                fill={`url(#${wash})`}
              />
              <LinePath
                data={data}
                x={(_, i) => xAt(i)}
                y={(d) => y(d.value)}
                curve={curveMonotoneX}
                className="stroke-chart"
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </g>
            {data.map(
              (d, i) =>
                i % step === 0 && (
                  <text
                    key={d.id}
                    x={xAt(i)}
                    y={h + 17}
                    textAnchor={anchor(xAt(i), w)}
                    className="t-micro fill-ink-muted"
                  >
                    {d.label}
                  </text>
                ),
            )}
            {point && (
              <g className={animate ? "chart-mark" : undefined}>
                <line
                  x1={xAt(shown)}
                  x2={xAt(shown)}
                  y1={y(point.value)}
                  y2={h}
                  className="stroke-chart"
                  strokeOpacity={0.45}
                  strokeDasharray="2 3"
                />
                <circle
                  cx={xAt(shown)}
                  cy={y(point.value)}
                  r={4.5}
                  className="fill-chart stroke-surface-card"
                  strokeWidth={2}
                />
                <text
                  x={xAt(shown)}
                  y={y(point.value) - 12}
                  textAnchor={anchor(xAt(shown), w)}
                  className="t-label fill-ink"
                >
                  {active === null
                    ? format(point.value)
                    : `${point.label} · ${format(point.value)}`}
                </text>
              </g>
            )}
          </Group>
        </svg>
      )}
    </div>
  );
}

/**
 * Columns with rounded tops on a hairline baseline. The largest is labelled with its value; pointing
 * at another labels that one and dims the rest.
 */
export function BarChart({
  data,
  caption,
  format,
  animate,
  height = 160,
  labelEvery,
}: {
  data: Datum[];
  caption: string;
  format: (v: number) => string;
  animate: boolean;
  height?: number;
  /** Show every n-th label on the axis (hours: every sixth); otherwise as many as fit. */
  labelEvery?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const pad = { top: 24, bottom: 22 };
  const h = height - pad.top - pad.bottom;
  const max = Math.max(1, ...data.map((d) => d.value));
  const x = scaleBand({ domain: data.map((d) => d.id), range: [0, width], padding: 0.28 });
  const y = scaleLinear({ domain: [0, max], range: [h, 0] });
  const bw = x.bandwidth();
  const step = labelEvery ?? labelStep(data.length, width, 36);
  const shown = active ?? peakOf(data);
  const point = data[shown];
  const mid = (i: number) => (x(data[i]?.id ?? "") ?? 0) + bw / 2;

  return (
    <div ref={ref} className="relative">
      <ChartTable
        caption={caption}
        rows={data.map((d) => ({ id: d.id, label: d.label, value: format(d.value) }))}
      />
      {width > 0 && (
        <svg
          width={width}
          height={height}
          aria-hidden="true"
          className="block touch-pan-y"
          onPointerLeave={() => setActive(null)}
        >
          <Group top={pad.top}>
            <line x1={0} x2={width} y1={h + 0.5} y2={h + 0.5} className="stroke-hairline" />
            {data.map((d, i) => {
              const bx = x(d.id) ?? 0;
              const dim = active !== null && active !== i;
              return (
                <g key={d.id}>
                  {d.value > 0 ? (
                    <g
                      className={animate ? "bar-y" : undefined}
                      style={animate ? delay(i) : undefined}
                    >
                      <BarRounded
                        x={bx}
                        y={y(d.value)}
                        width={bw}
                        height={Math.max(2, h - y(d.value))}
                        radius={Math.min(4, bw / 2)}
                        top
                        className={`fill-chart transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${dim ? "opacity-40" : ""}`}
                      />
                    </g>
                  ) : (
                    <rect x={bx} y={h - 2} width={bw} height={2} rx={1} className="fill-track" />
                  )}
                  {/* The whole column is the target, not just the bar. */}
                  <rect
                    x={bx - (x.step() - bw) / 2}
                    y={-pad.top}
                    width={x.step()}
                    height={height}
                    fill="transparent"
                    onPointerEnter={() => setActive(i)}
                    onPointerDown={() => setActive(i)}
                  />
                  {i % step === 0 && (
                    <text
                      x={bx + bw / 2}
                      y={h + 16}
                      textAnchor="middle"
                      className="t-micro pointer-events-none fill-ink-muted"
                    >
                      {d.short ?? d.label}
                    </text>
                  )}
                </g>
              );
            })}
            {point && point.value > 0 && (
              <text
                x={mid(shown)}
                y={y(point.value) - 8}
                textAnchor={anchor(mid(shown), width)}
                className={`t-label pointer-events-none fill-ink ${animate ? "chart-mark" : ""}`}
              >
                {active === null ? format(point.value) : `${point.label} · ${format(point.value)}`}
              </text>
            )}
          </Group>
        </svg>
      )}
    </div>
  );
}

/**
 * A ring of the parts of one whole (series and films by time), with the whole in the middle and a
 * legend beside it. Pointing at a part puts it in the middle.
 */
export function Donut({
  parts,
  caption,
  total,
  format,
  animate,
}: {
  parts: (Datum & { tone: "chart" | "heat-2" })[];
  caption: string;
  total: { label: string; value: string };
  format: (v: number) => string;
  animate: boolean;
}) {
  const [active, setActive] = useState<number | null>(null);
  const size = 168;
  const sum = parts.reduce((s, p) => s + p.value, 0) || 1;
  const fill = { chart: "fill-chart", "heat-2": "fill-heat-2" };
  const swatch = { chart: "bg-chart", "heat-2": "bg-heat-2" };
  const focus = active === null ? null : parts[active];

  return (
    <div className="flex flex-wrap items-center gap-6">
      <ChartTable
        caption={caption}
        rows={parts.map((p) => ({
          id: p.id,
          label: p.label,
          value: `${format(p.value)} (${percent.format(p.value / sum)})`,
        }))}
      />
      <div className="relative flex-none" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          aria-hidden="true"
          className={`block ${animate ? "donut-in" : ""}`}
          onPointerLeave={() => setActive(null)}
        >
          <Group top={size / 2} left={size / 2}>
            <Pie
              data={parts}
              pieValue={(p) => p.value}
              pieSortValues={null}
              outerRadius={size / 2}
              innerRadius={size / 2 - 18}
              padAngle={0.03}
              cornerRadius={4}
            >
              {({ arcs, path }) =>
                arcs.map((a, i) => (
                  <path
                    key={a.data.id}
                    d={path(a) ?? ""}
                    className={`${fill[a.data.tone]} transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] ${active !== null && active !== i ? "opacity-40" : ""}`}
                    onPointerEnter={() => setActive(i)}
                    onPointerDown={() => setActive(i)}
                  />
                ))
              }
            </Pie>
          </Group>
        </svg>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center"
        >
          <span className="t-section-title">{focus ? format(focus.value) : total.value}</span>
          <span className="t-meta text-ink-muted">{focus ? focus.label : total.label}</span>
        </div>
      </div>
      <ul aria-hidden="true" className="flex min-w-0 flex-col gap-3">
        {parts.map((p) => (
          <li key={p.id} className="flex items-center gap-3">
            <span className={`size-3 flex-none rounded-full ${swatch[p.tone]}`} />
            <span className="flex flex-col">
              <span className="t-row-title">{p.label}</span>
              <span className="t-meta text-ink-muted">
                {format(p.value)} · {percent.format(p.value / sum)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A ranked list with a bar each (favourite genres, networks): the bar slides in from the left of its track
 * (translate, so its rounded end keeps its shape), the share beside it, or `text` instead.
 */
export function RankBars({
  items,
  animate,
}: {
  items: { id: string; label: string; share: number; text?: string }[];
  animate: boolean;
}) {
  const top = Math.max(0.01, ...items.map((i) => i.share));
  return (
    <ol className="flex flex-col gap-3">
      {items.map((it, i) => (
        <li
          key={it.id}
          className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center sm:grid-cols-[minmax(0,9rem)_1fr_auto] gap-3"
        >
          <span className="t-secondary truncate">{it.label}</span>
          <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-track">
            <span
              className={`block size-full rounded-full bg-chart ${animate ? "bar-slide" : ""}`}
              style={{
                transform: `translateX(${(Math.max(0.03, it.share / top) - 1) * 100}%)`,
                ...(animate ? delay(i) : {}),
              }}
            />
          </span>
          <span className="t-meta min-w-10 text-right text-ink-muted">
            {it.text ?? percent.format(it.share)}
          </span>
        </li>
      ))}
    </ol>
  );
}
