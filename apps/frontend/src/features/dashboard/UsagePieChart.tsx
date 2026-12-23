import { useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";

export interface UsagePoint {
  /** Statement date as the API sends it (ISO date or date-time). */
  date: string;
  usage: number;
}

// Categorical slots in fixed order (validated reference palette). Never cycled:
// past MAX_SLICES the oldest statements fold into one "Earlier" slice.
const SLICE_COLORS = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];
const MAX_SLICES = SLICE_COLORS.length;
const ANIMATION_MS = 900;
const SIZE = 220;
const RADIUS = 100;
const CENTER = SIZE / 2;

interface Slice {
  key: string;
  label: string;
  usage: number;
  share: number;
  color: string;
}

function formatStatementDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return match ? `${match[2]}/${match[3]}/${match[1]}` : value;
}

const usageFormat = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

function buildSlices(points: UsagePoint[]): Slice[] {
  const sorted = points.filter((point) => point.usage > 0).sort((a, b) => b.date.localeCompare(a.date));
  const total = sorted.reduce((sum, point) => sum + point.usage, 0);
  if (!total) return [];
  const shown = sorted.length > MAX_SLICES ? sorted.slice(0, MAX_SLICES - 1) : sorted;
  const folded = sorted.slice(shown.length);
  // Oldest first, so the pie reads clockwise in time from 12 o'clock.
  const slices: Array<Omit<Slice, "color">> = shown.reverse().map((point, index) => ({
    key: `${point.date}-${index}`,
    label: formatStatementDate(point.date),
    usage: point.usage,
    share: point.usage / total
  }));
  if (folded.length) {
    const usage = folded.reduce((sum, point) => sum + point.usage, 0);
    slices.unshift({ key: "earlier", label: `Earlier (${folded.length} statements)`, usage, share: usage / total });
  }
  return slices.map((slice, index) => ({ ...slice, color: SLICE_COLORS[index] }));
}

function arcPath(start: number, end: number, radius: number) {
  // A lone slice is a full circle, which one SVG arc cannot draw.
  if (end - start >= Math.PI * 2 - 1e-6) {
    return `M ${CENTER} ${CENTER - radius} A ${radius} ${radius} 0 1 1 ${CENTER - 0.01} ${CENTER - radius} Z`;
  }
  const point = (angle: number) => [CENTER + radius * Math.sin(angle), CENTER - radius * Math.cos(angle)];
  const [x1, y1] = point(start);
  const [x2, y2] = point(end);
  return `M ${CENTER} ${CENTER} L ${x1} ${y1} A ${radius} ${radius} 0 ${end - start > Math.PI ? 1 : 0} 1 ${x2} ${y2} Z`;
}

/** 0→1 eased progress that restarts whenever `trigger` changes; jumps to 1 for reduced motion. */
function useEntranceProgress(trigger: unknown) {
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setProgress(1);
      return;
    }
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = Math.min((now - started) / ANIMATION_MS, 1);
      setProgress(1 - (1 - t) ** 3);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    setProgress(0);
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [trigger]);
  return progress;
}

const MAX_MONTHS = 24;
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The usage chart always spans the latest 13 months (same month last year through the latest statement), like the cost chart.
const USAGE_MONTHS = 13;
const BAR_COLOR = SLICE_COLORS[0];
const compactFormat = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

interface MonthBar {
  key: string;
  label: string;
  year: number;
  month: number;
  usage: number;
  statements: number;
}

/** Usage summed per statement month, every month from first to last shown (gaps stay empty), latest MAX_MONTHS only. */
function buildMonths(points: UsagePoint[], keepNonPositive = false, maxMonths = MAX_MONTHS, fixedSpan = false, endBack = 0): MonthBar[] {
  const byMonth = new Map<string, { usage: number; statements: number }>();
  for (const point of points) {
    const match = /^(\d{4})-(\d{2})/.exec(point.date);
    if (!match || !Number.isFinite(point.usage) || (!keepNonPositive && point.usage <= 0)) continue;
    const entry = byMonth.get(`${match[1]}-${match[2]}`) ?? { usage: 0, statements: 0 };
    entry.usage += point.usage;
    entry.statements += 1;
    byMonth.set(`${match[1]}-${match[2]}`, entry);
  }
  const keys = [...byMonth.keys()].sort();
  if (!keys.length) return [];
  const [lastYear, lastMonth] = keys[keys.length - 1].split("-").map(Number);
  const [firstYear, firstMonth] = keys[0].split("-").map(Number);
  const span = fixedSpan ? maxMonths : Math.min((lastYear - firstYear) * 12 + (lastMonth - firstMonth) + 1, maxMonths);
  return Array.from({ length: span }, (_, index) => {
    const offset = lastYear * 12 + (lastMonth - 1) - endBack - (span - 1 - index);
    const year = Math.floor(offset / 12);
    const month = offset % 12;
    const key = `${year}-${String(month + 1).padStart(2, "0")}`;
    const entry = byMonth.get(key);
    return { key, label: `${MONTH_NAMES[month]} ${year}`, year, month, usage: entry?.usage ?? 0, statements: entry?.statements ?? 0 };
  });
}

/** Months from the first to the last statement month (0 when there is none). */
function monthSpan(points: UsagePoint[], keepNonPositive: boolean) {
  const keys = points
    .filter((point) => Number.isFinite(point.usage) && (keepNonPositive || point.usage > 0))
    .flatMap((point) => { const match = /^(\d{4})-(\d{2})/.exec(point.date); return match ? [Number(match[1]) * 12 + Number(match[2]) - 1] : []; });
  return keys.length ? Math.max(...keys) - Math.min(...keys) + 1 : 0;
}

/** How far the previous / next buttons move the window, in months (one month overlaps for context). */
const PAGE_MONTHS = 12;

/** Steps a chart's 13-month window back through the older months and forward again. */
function useMonthWindow(points: UsagePoint[], keepNonPositive: boolean, windowMonths: number) {
  const maxBack = Math.max(0, monthSpan(points, keepNonPositive) - windowMonths);
  const [requested, setRequested] = useState(0);
  const back = Math.min(requested, maxBack);
  return {
    back,
    canPrevious: back < maxBack,
    canNext: back > 0,
    previous: () => setRequested(Math.min(back + PAGE_MONTHS, maxBack)),
    next: () => setRequested(Math.max(back - PAGE_MONTHS, 0))
  };
}

/** Previous / next buttons shown only when there are older or newer months to see. */
function MonthNav({ window }: { window: ReturnType<typeof useMonthWindow> }) {
  if (!window.canPrevious && !window.canNext) return null;
  return (
    <span className="usage-chart-nav">
      <button type="button" aria-label="Previous months" title="Previous months" disabled={!window.canPrevious} onClick={window.previous}>‹</button>
      <button type="button" aria-label="Next months" title="Next months" disabled={!window.canNext} onClick={window.next}>›</button>
    </span>
  );
}

const PREVIOUS_YEAR_COLOR = "#dc2626";

/** The same months one year earlier, lined up by position with the chart's months. */
function usePreviousYear(points: UsagePoint[], keepNonPositive: boolean, windowMonths: number, back: number) {
  return useMemo(() => buildMonths(points, keepNonPositive, windowMonths, true, back + 12), [points, keepNonPositive, windowMonths, back]);
}

/**
 * Smooth curve through the points (x increasing). Each control point stays between the
 * heights of its segment's two ends, so the curve rises and falls like hills and never
 * overshoots a peak or dips below a valley.
 */
function smoothPath(points: Array<[number, number]>) {
  if (!points.length) return "";
  let path = `M ${points[0][0]} ${points[0][1]}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index];
    const [x1, y1] = points[index + 1];
    const before = points[index - 1] ?? points[index];
    const after = points[index + 2] ?? points[index + 1];
    const low = Math.min(y0, y1);
    const high = Math.max(y0, y1);
    const clamp = (value: number) => Math.min(Math.max(value, low), high);
    path += ` C ${x0 + (x1 - before[0]) / 6} ${clamp(y0 + (y1 - before[1]) / 6)}, ${x1 - (after[0] - x0) / 6} ${clamp(y1 - (after[1] - y0) / 6)}, ${x1} ${y1}`;
  }
  return path;
}

interface LegendItem { label: string; color: string; shape: "line" | "bar" }

/** Chart footer: the month buttons on the left, the legend on the right. */
function ChartFooter({ window, legend }: { window: ReturnType<typeof useMonthWindow>; legend: LegendItem[] }) {
  return (
    <div className="usage-chart-footer">
      <MonthNav window={window} />
      {legend.length ? (
        <span className="usage-chart-legend">
          {legend.map((item) => <span key={item.label}><i className={`usage-chart-swatch ${item.shape}`} style={{ background: item.color }} aria-hidden="true" />{item.label}</span>)}
        </span>
      ) : null}
    </div>
  );
}

/** Clean axis maximum and tick step (1, 2 or 5 × 10ⁿ) for 4–5 ticks. */
function niceScale(max: number) {
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? rough;
  return { step, top: Math.ceil(max / step) * step };
}

const BAR_WIDTH = 520;
const BAR_HEIGHT = 240;
const PLOT = { left: 48, right: 8, top: 12, bottom: 34 };

/** Animated column chart of total usage per statement month. Single series, so no legend box. */
export function UsageBarChart({ points, title = "Total Usage by Month" }: { points: UsagePoint[]; title?: string }) {
  const monthWindow = useMonthWindow(points, false, USAGE_MONTHS);
  const months = useMemo(() => buildMonths(points, false, USAGE_MONTHS, true, monthWindow.back), [points, monthWindow.back]);
  const previous = usePreviousYear(points, false, USAGE_MONTHS, monthWindow.back);
  const progress = useEntranceProgress(months);
  const [hovered, setHovered] = useState<string | null>(null);
  // Which series the pointer is on: this year's bar or the previous year's bar.
  const [series, setSeries] = useState<"current" | "previous">("current");
  const [tooltip, setTooltip] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  if (!months.length) return null;

  const { step, top } = niceScale(Math.max(...months.map((month) => month.usage), ...previous.map((month) => month.usage)));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step);
  const tickFormat = top >= 10_000 ? compactFormat : usageFormat;
  const plotWidth = BAR_WIDTH - PLOT.left - PLOT.right;
  const plotHeight = BAR_HEIGHT - PLOT.top - PLOT.bottom;
  const band = plotWidth / months.length;
  // Previous year's usage is drawn as a second, red bar beside each month's bar.
  const hasPrevious = previous.some((month) => month.statements > 0);
  const barWidth = hasPrevious ? Math.max(Math.min((band - 4) / 2, 14), 2) : Math.max(Math.min(band - 2, 28), 2);
  const y = (value: number) => PLOT.top + plotHeight - (value / top) * plotHeight;
  const labelEvery = Math.ceil(months.length / USAGE_MONTHS);
  const hoveredIndex = months.findIndex((month) => month.key === hovered);
  const active = hoveredIndex >= 0 && series === "current" ? months[hoveredIndex] : null;
  const previousActive = hoveredIndex >= 0 && series === "previous" ? previous[hoveredIndex] : undefined;
  const pointer = (key: string, which: "current" | "previous") => (event: ReactMouseEvent<SVGElement>) => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (box) setTooltip({ x: event.clientX - box.left, y: event.clientY - box.top });
    setHovered(key);
    setSeries(which);
  };
  // The chart ends at the latest month with a statement, so that is the last usage.
  const last = months[months.length - 1];
  const range = `${MONTH_NAMES[months[0].month]} ${months[0].year} – ${MONTH_NAMES[last.month]} ${last.year}`;
  const total = months.reduce((sum, month) => sum + month.usage, 0);

  return (
    <figure className="usage-chart usage-bar usage-line-card" aria-label={`${title}, ${range}`}>
      <figcaption className="usage-line-header">
        <span className="usage-line-title">{title}<span className="usage-line-range">{range}</span></span>
        <span className="usage-line-stats">
          <span><small>{monthWindow.back ? last.label : "Latest"}</small>{last.statements ? usageFormat.format(last.usage) : "–"}</span>
          <span><small>{USAGE_MONTHS}-mo total</small>{usageFormat.format(total)}</span>
        </span>
      </figcaption>
      <div ref={wrapRef} className="usage-pie-plot usage-bar-plot" onMouseLeave={() => { setHovered(null); setTooltip(null); }}>
        <svg viewBox={`0 0 ${BAR_WIDTH} ${BAR_HEIGHT}`} width="100%" role="img"
          aria-label={`${title}: ${months.map((month) => `${month.label} ${usageFormat.format(month.usage)}`).join(", ")}`}>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="usage-bar-grid" x1={PLOT.left} x2={BAR_WIDTH - PLOT.right} y1={y(tick)} y2={y(tick)} />
              <text className="usage-bar-axis" x={PLOT.left - 6} y={y(tick)} dy="0.32em" textAnchor="end">{tickFormat.format(tick)}</text>
            </g>
          ))}
          {months.map((month, index) => {
            const center = PLOT.left + index * band + band / 2;
            const base = PLOT.top + plotHeight;
            // Column with a rounded data end (top) and a square baseline.
            const column = (left: number, usage: number) => {
              const height = (usage / top) * plotHeight * progress;
              if (height <= 0) return null;
              const radius = Math.min(4, barWidth / 2, height);
              return `M ${left} ${base} V ${base - height + radius} Q ${left} ${base - height} ${left + radius} ${base - height} H ${left + barWidth - radius} Q ${left + barWidth} ${base - height} ${left + barWidth} ${base - height + radius} V ${base} Z`;
            };
            const current = column(hasPrevious ? center - barWidth - 0.5 : center - barWidth / 2, month.usage);
            const before = hasPrevious && previous[index]?.statements ? column(center + 0.5, previous[index].usage) : null;
            return (
              <g key={month.key}>
                {/* Full-height hit target behind the bars: this year's data. */}
                <rect x={PLOT.left + index * band} y={PLOT.top} width={band} height={plotHeight} fill="transparent" onMouseMove={pointer(month.key, "current")} />
                {current ? <path className="usage-bar-mark" fill={BAR_COLOR} opacity={hovered && !(hovered === month.key && series === "current") ? 0.55 : 1} d={current} onMouseMove={pointer(month.key, "current")} /> : null}
                {before ? <path className="usage-bar-mark" fill={PREVIOUS_YEAR_COLOR} opacity={hovered && !(hovered === month.key && series === "previous") ? 0.55 : 1} d={before} onMouseMove={pointer(month.key, "previous")} /> : null}
                {index % labelEvery === 0 || index === months.length - 1 ? (
                  <text className="usage-bar-axis" x={PLOT.left + index * band + band / 2} y={BAR_HEIGHT - PLOT.bottom + 14} textAnchor="middle">
                    {MONTH_NAMES[month.month]}
                    {month.month === 0 || index === 0 ? <tspan x={PLOT.left + index * band + band / 2} dy="1.2em">{month.year}</tspan> : null}
                  </text>
                ) : null}
              </g>
            );
          })}
          <line className="usage-bar-baseline" x1={PLOT.left} x2={BAR_WIDTH - PLOT.right} y1={PLOT.top + plotHeight} y2={PLOT.top + plotHeight} />
        </svg>
        {active && tooltip ? (
          <div className="usage-pie-tooltip" style={tooltipPosition(tooltip, wrapRef.current)} role="status">
            <strong>{active.label}</strong>
            <span>Total usage: {active.statements ? usageFormat.format(active.usage) : "No statement"}</span>
            {active.statements > 1 ? <span>{active.statements} statements</span> : null}
          </div>
        ) : null}
        {previousActive && tooltip ? (
          <div className="usage-pie-tooltip" style={tooltipPosition(tooltip, wrapRef.current)} role="status">
            <strong className="usage-previous-tip">{previousActive.label}</strong>
            <span>Previous year usage: {previousActive.statements ? usageFormat.format(previousActive.usage) : "No statement"}</span>
            {previousActive.statements > 1 ? <span>{previousActive.statements} statements</span> : null}
          </div>
        ) : null}
      </div>
      <ChartFooter window={monthWindow} legend={hasPrevious ? [{ label: "Usage", color: BAR_COLOR, shape: "bar" }, { label: "Previous year", color: PREVIOUS_YEAR_COLOR, shape: "bar" }] : []} />
    </figure>
  );
}

const currencyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const compactCurrencyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 1 });
const wholeCurrencyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const LINE_MONTHS = 13;
const LINE_WIDTH = 480;
const LINE_HEIGHT = 168;
const LINE_PLOT = { left: 46, right: 12, top: 10, bottom: 30 };

/** Compact animated line of total invoice cost for the 13 months (same month last year through) ending at the latest statement. Months with no statement break the line. */
export function InvoiceCostLineChart({ points, title = "Total Invoice Cost" }: { points: UsagePoint[]; title?: string }) {
  const monthWindow = useMonthWindow(points, true, LINE_MONTHS);
  const months = useMemo(() => buildMonths(points, true, LINE_MONTHS, true, monthWindow.back), [points, monthWindow.back]);
  const previous = usePreviousYear(points, true, LINE_MONTHS, monthWindow.back);
  const progress = useEntranceProgress(months);
  const [hovered, setHovered] = useState<string | null>(null);
  // Which series the pointer is on: this year's line or the previous year's bars.
  const [series, setSeries] = useState<"current" | "previous">("current");
  const [tooltip, setTooltip] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  // useId returns ":r0:"-style ids; strip the colons so url(#id) always resolves.
  const baseId = `cost-line-${useId().replace(/:/g, "")}`;
  const clipId = `${baseId}-clip`;
  const fillId = `${baseId}-fill`;
  const previousFillId = `${baseId}-previous-fill`;

  const billed = months.filter((month) => month.statements > 0);
  if (!billed.length && !monthWindow.back) return null;
  // A stretch of months with no statements still shows the buttons, so older or newer months stay reachable.
  if (!billed.length) {
    return (
      <figure className="usage-chart usage-line-card" aria-label={title}>
        <figcaption className="usage-line-header">
          <span className="usage-line-title">{title}<span className="usage-line-range">{MONTH_NAMES[months[0].month]} {months[0].year} – {MONTH_NAMES[months[months.length - 1].month]} {months[months.length - 1].year}</span></span>
        </figcaption>
        <p className="muted">No statements in these months.</p>
        <MonthNav window={monthWindow} />
      </figure>
    );
  }

  // Axis always includes 0; it extends below 0 only when a month is a net credit. ~3 ticks keep it quiet.
  const previousBilled = previous.filter((month) => month.statements > 0);
  const maxValue = Math.max(0, ...billed.map((month) => month.usage), ...previousBilled.map((month) => month.usage));
  const minValue = Math.min(0, ...billed.map((month) => month.usage), ...previousBilled.map((month) => month.usage));
  const rough = Math.max(maxValue - minValue, 1) / 2;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= rough) ?? rough;
  const top = Math.ceil(maxValue / step) * step || step;
  const bottom = Math.floor(minValue / step) * step;
  const ticks = Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, index) => bottom + index * step);
  const tickFormat = Math.max(Math.abs(top), Math.abs(bottom)) >= 10_000 ? compactCurrencyFormat : wholeCurrencyFormat;
  const plotWidth = LINE_WIDTH - LINE_PLOT.left - LINE_PLOT.right;
  const plotHeight = LINE_HEIGHT - LINE_PLOT.top - LINE_PLOT.bottom;
  const band = plotWidth / months.length;
  const x = (index: number) => LINE_PLOT.left + index * band + band / 2;
  const y = (value: number) => LINE_PLOT.top + ((top - value) / (top - bottom)) * plotHeight;
  const zeroY = y(0);

  // One line + soft area per run of consecutive billed months.
  const runs: number[][] = [];
  months.forEach((month, index) => {
    if (!month.statements) return;
    if (index > 0 && months[index - 1].statements > 0) runs[runs.length - 1].push(index);
    else runs.push([index]);
  });
  const linePath = runs.map((run) => run.map((index, at) => `${at ? "L" : "M"} ${x(index)} ${y(months[index].usage)}`).join(" ")).join(" ");
  const areaPath = runs.filter((run) => run.length > 1).map((run) =>
    `M ${x(run[0])} ${zeroY} ${run.map((index) => `L ${x(index)} ${y(months[index].usage)}`).join(" ")} L ${x(run[run.length - 1])} ${zeroY} Z`
  ).join(" ");

  const activeIndex = months.findIndex((month) => month.key === hovered);
  const active = activeIndex >= 0 && series === "current" ? months[activeIndex] : null;
  const previousActive = activeIndex >= 0 && series === "previous" ? previous[activeIndex] : undefined;
  const pointer = (key: string, which: "current" | "previous") => (event: ReactMouseEvent<SVGElement>) => {
    const box = wrapRef.current?.getBoundingClientRect();
    if (box) setTooltip({ x: event.clientX - box.left, y: event.clientY - box.top });
    setHovered(key);
    setSeries(which);
  };
  // Previous year: runs of consecutive months with a statement, drawn as smooth hills.
  const previousRuns: number[][] = [];
  previous.forEach((month, index) => {
    if (!month.statements) return;
    if (index > 0 && previous[index - 1].statements > 0) previousRuns[previousRuns.length - 1].push(index);
    else previousRuns.push([index]);
  });
  const previousLine = previousRuns.map((run) => smoothPath(run.map((index) => [x(index), y(previous[index].usage)]))).join(" ");
  const previousArea = previousRuns.filter((run) => run.length > 1).map((run) =>
    `${smoothPath(run.map((index) => [x(index), y(previous[index].usage)]))} L ${x(run[run.length - 1])} ${zeroY} L ${x(run[0])} ${zeroY} Z`
  ).join(" ");
  const latest = billed[billed.length - 1];
  const total = billed.reduce((sum, month) => sum + month.usage, 0);
  const first = months[0];
  const last = months[months.length - 1];
  const range = `${MONTH_NAMES[first.month]} ${first.year} – ${MONTH_NAMES[last.month]} ${last.year}`;

  return (
    <figure className="usage-chart usage-line-card" aria-label={`${title}, ${range}`}>
      <figcaption className="usage-line-header">
        <span className="usage-line-title">{title}<span className="usage-line-range">{range}</span></span>
        <span className="usage-line-stats">
          <span><small>{monthWindow.back ? latest.label : "Latest"}</small>{currencyFormat.format(latest.usage)}</span>
          <span><small>13-mo total</small>{wholeCurrencyFormat.format(total)}</span>
        </span>
      </figcaption>
      <div ref={wrapRef} className="usage-pie-plot usage-bar-plot" onMouseLeave={() => { setHovered(null); setTooltip(null); }}>
        <svg viewBox={`0 0 ${LINE_WIDTH} ${LINE_HEIGHT}`} width="100%" role="img"
          aria-label={`${title}, ${range}: ${billed.map((month) => `${month.label} ${currencyFormat.format(month.usage)}`).join(", ")}`}>
          <defs>
            {/* Draws the line in from left to right. */}
            <clipPath id={clipId}>
              <rect x={0} y={0} width={LINE_PLOT.left + plotWidth * progress + 6} height={LINE_HEIGHT} />
            </clipPath>
            <linearGradient id={previousFillId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={PREVIOUS_YEAR_COLOR} stopOpacity={0.16} />
              <stop offset="100%" stopColor={PREVIOUS_YEAR_COLOR} stopOpacity={0} />
            </linearGradient>
            <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={BAR_COLOR} stopOpacity={0.18} />
              <stop offset="100%" stopColor={BAR_COLOR} stopOpacity={0} />
            </linearGradient>
          </defs>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className={tick === 0 ? "usage-bar-baseline" : "usage-line-grid"} x1={LINE_PLOT.left} x2={LINE_WIDTH - LINE_PLOT.right} y1={y(tick)} y2={y(tick)} />
              <text className="usage-line-axis" x={LINE_PLOT.left - 8} y={y(tick)} dy="0.32em" textAnchor="end">{tickFormat.format(tick)}</text>
            </g>
          ))}
          {/* Full-height hit targets behind the drawing: anywhere else in a month shows this year's data. */}
          {months.map((month, index) => (
            <rect key={`hit-${month.key}`} x={LINE_PLOT.left + index * band} y={LINE_PLOT.top} width={band} height={plotHeight} fill="transparent" onMouseMove={pointer(month.key, "current")} />
          ))}
          {active?.statements ? <line className="usage-line-crosshair" x1={x(activeIndex)} x2={x(activeIndex)} y1={LINE_PLOT.top} y2={LINE_PLOT.top + plotHeight} /> : null}
          <g clipPath={`url(#${clipId})`}>
            {areaPath ? <path d={areaPath} fill={`url(#${fillId})`} /> : null}
            {/* Previous year's cost for the same months: a smooth red line with a soft fill under it. */}
            {previousArea ? <path d={previousArea} fill={`url(#${previousFillId})`} pointerEvents="none" /> : null}
            {previousLine ? <path className="usage-previous-line" d={previousLine} stroke={PREVIOUS_YEAR_COLOR} /> : null}
            {previous.map((month, index) => month.statements ? (
              <circle
                key={month.key} cx={x(index)} cy={y(month.usage)}
                r={hovered === months[index].key && series === "previous" ? 4.5 : 2.5} fill={PREVIOUS_YEAR_COLOR} pointerEvents="none"
              />
            ) : null)}
            <path className="usage-line-path" d={linePath} stroke={BAR_COLOR} />
            {months.map((month, index) => month.statements ? (
              <circle
                key={month.key}
                className="usage-line-marker"
                cx={x(index)} cy={y(month.usage)}
                r={hovered === month.key && series === "current" ? 5 : month.key === latest.key ? 4 : 3}
                fill={BAR_COLOR}
              />
            ) : null)}
            {/* The whole red line is a hover target: it shows the previous year's data for the nearest month on the line. */}
            {previousLine ? <path d={previousLine} fill="none" stroke="transparent" strokeWidth={14} pointerEvents="stroke" onMouseMove={(event) => {
              const box = wrapRef.current?.getBoundingClientRect();
              if (!box) return;
              const svgX = ((event.clientX - box.left) / box.width) * LINE_WIDTH;
              const at = Math.min(Math.max(Math.floor((svgX - LINE_PLOT.left) / band), 0), months.length - 1);
              const nearest = previous.map((month, index) => ({ index, month })).filter((item) => item.month.statements > 0)
                .sort((left, right) => Math.abs(left.index - at) - Math.abs(right.index - at))[0];
              if (nearest) pointer(months[nearest.index].key, "previous")(event);
            }} /> : null}
            {/* Invisible targets on the red line's points: the previous year's data. */}
            {previous.map((month, index) => month.statements ? (
              <circle key={`previous-point-${month.key}`} cx={x(index)} cy={y(month.usage)} r={9} fill="transparent" onMouseMove={pointer(months[index].key, "previous")} />
            ) : null)}
            {/* Generous invisible targets on the line's points: this year's data. */}
            {months.map((month, index) => month.statements ? (
              <circle key={`point-${month.key}`} cx={x(index)} cy={y(month.usage)} r={9} fill="transparent" onMouseMove={pointer(month.key, "current")} />
            ) : null)}
          </g>
          {months.map((month, index) => (
            <g key={month.key}>
              <text className={`usage-line-axis${hovered === month.key ? " active" : ""}`} x={x(index)} y={LINE_HEIGHT - LINE_PLOT.bottom + 14} textAnchor="middle">
                {MONTH_NAMES[month.month]}
                {month.month === 0 || index === 0 ? <tspan x={x(index)} dy="1.15em" className="usage-line-year">{month.year}</tspan> : null}
              </text>
            </g>
          ))}
        </svg>
        {active && tooltip ? (
          <div className="usage-pie-tooltip" style={tooltipPosition(tooltip, wrapRef.current)} role="status">
            <strong>{active.label}</strong>
            <span>Total invoice cost: {active.statements ? currencyFormat.format(active.usage) : "No statement"}</span>
            {active.statements > 1 ? <span>{active.statements} statements</span> : null}
          </div>
        ) : null}
        {previousActive && tooltip ? (
          <div className="usage-pie-tooltip" style={tooltipPosition(tooltip, wrapRef.current)} role="status">
            <strong className="usage-previous-tip">{previousActive.label}</strong>
            <span>Previous year invoice cost: {previousActive.statements ? currencyFormat.format(previousActive.usage) : "No statement"}</span>
            {previousActive.statements > 1 ? <span>{previousActive.statements} statements</span> : null}
          </div>
        ) : null}
      </div>
      <ChartFooter window={monthWindow} legend={previousBilled.length ? [{ label: "This year", color: BAR_COLOR, shape: "line" }, { label: "Previous year", color: PREVIOUS_YEAR_COLOR, shape: "line" }] : []} />
    </figure>
  );
}

/** Animated pie of total usage per statement date, with a legend that doubles as the data table. */
export function UsagePieChart({ points, title = "Total Usage by Statement Date" }: { points: UsagePoint[]; title?: string }) {
  const slices = useMemo(() => buildSlices(points), [points]);
  const total = useMemo(() => slices.reduce((sum, slice) => sum + slice.usage, 0), [slices]);
  // Sweep the slices in whenever the data changes.
  const progress = useEntranceProgress(slices);
  const [hovered, setHovered] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{ x: number; y: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  if (!slices.length) return null;

  let angle = 0;
  const sweep = Math.PI * 2 * progress;
  const arcs = slices.map((slice) => {
    const start = angle;
    angle += slice.share * sweep;
    return { slice, start, end: angle };
  });
  const active = slices.find((slice) => slice.key === hovered) ?? null;

  return (
    <figure className="usage-pie" aria-label={title}>
      <figcaption className="usage-pie-title">{title}</figcaption>
      <div className="usage-pie-body">
        <div
          ref={wrapRef}
          className="usage-pie-plot"
          onMouseLeave={() => { setHovered(null); setTooltip(null); }}
        >
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} width={SIZE} height={SIZE} role="img" aria-label={`${title}: ${slices.map((slice) => `${slice.label} ${usageFormat.format(slice.usage)}`).join(", ")}`}>
            {arcs.map(({ slice, start, end }) => end > start ? (
              <path
                key={slice.key}
                d={arcPath(start, end, hovered === slice.key ? RADIUS + 6 : RADIUS)}
                fill={slice.color}
                className="usage-pie-slice"
                opacity={hovered && hovered !== slice.key ? 0.55 : 1}
                onMouseMove={(event) => {
                  const box = wrapRef.current?.getBoundingClientRect();
                  if (box) setTooltip({ x: event.clientX - box.left, y: event.clientY - box.top });
                  setHovered(slice.key);
                }}
              />
            ) : null)}
          </svg>
          {active && tooltip ? (
            <div className="usage-pie-tooltip" style={tooltipPosition(tooltip, wrapRef.current)} role="status">
              <strong>{active.label}</strong>
              <span>Total usage: {usageFormat.format(active.usage)}</span>
              <span>{percentFormat.format(active.share)} of {usageFormat.format(total)}</span>
            </div>
          ) : null}
        </div>
        <table className="usage-pie-legend">
          <thead>
            <tr><th scope="col">Statement Date</th><th scope="col">Total Usage</th><th scope="col">Share</th></tr>
          </thead>
          <tbody>
            {slices.map((slice) => (
              <tr
                key={slice.key}
                className={hovered === slice.key ? "active" : undefined}
                onMouseEnter={() => setHovered(slice.key)}
                onMouseLeave={() => setHovered(null)}
              >
                <th scope="row"><span className="usage-pie-swatch" style={{ background: slice.color }} aria-hidden="true" />{slice.label}</th>
                <td>{usageFormat.format(slice.usage)}</td>
                <td>{percentFormat.format(slice.share)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">Total</th><td>{usageFormat.format(total)}</td><td>100%</td></tr>
          </tfoot>
        </table>
      </div>
    </figure>
  );
}

/** Places the tooltip beside the pointer, flipping left/up near the plot's right/bottom edge. */
function tooltipPosition(point: { x: number; y: number }, plot: HTMLElement | null) {
  const width = plot?.clientWidth ?? 0;
  const height = plot?.clientHeight ?? 0;
  return {
    left: point.x > width - 180 ? undefined : point.x + 14,
    right: point.x > width - 180 ? width - point.x + 14 : undefined,
    top: point.y > height - 80 ? point.y - 74 : point.y + 14
  };
}
