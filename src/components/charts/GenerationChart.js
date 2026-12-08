"use client";

import { useMemo, useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { format } from "date-fns";

import { EmptyState } from "@/components/ui";
import { CHROME, axisProps, gridProps, tooltipProps as sharedTooltipProps } from "@/lib/chartTheme";
import { formatBucketLabel, formatEnergy, formatPower } from "@/lib/format";
import ChartTooltip from "@/components/charts/ChartTooltip";

// Kept as constants rather than literals so the hover math below (which has
// to replicate Recharts' own layout to convert a mouse pixel into a time)
// cannot silently drift from the chart's actual margin/YAxis width.
const CHART_MARGIN = { top: 8, right: 8, left: 0, bottom: 0 };
const Y_AXIS_WIDTH = 64;

// Shading for MF (manual function) gaps: the stretches an operator switched the
// inverter off by command. Drawn behind the curve so the curve is unchanged.
const MF_COLOR = "#64748b";
const MF_LABEL = { value: "MF", position: "insideTop", fill: MF_COLOR, fontSize: 11, fontWeight: 700 };

/**
 * Power at time `t`, linearly interpolated between the two bucketed points
 * either side of it.
 *
 * The curve drawn between two sparse points (hourly buckets, say) is already
 * a visual interpolation - `type="monotone"` smooths straight through the
 * gap. Reading a value off that same gap for the hover readout is not
 * inventing precision the chart does not already imply; it is what lets the
 * cursor track the curve continuously - a per-minute readout - between two
 * hour-apart points instead of only snapping to whichever bucket is nearest.
 */
function interpolatePower(data, t) {
  if (!data.length) return null;
  if (t <= data[0].t) return data[0].power;
  const last = data[data.length - 1];
  if (t >= last.t) return last.power;
  for (let i = 0; i < data.length - 1; i++) {
    const a = data[i];
    const b = data[i + 1];
    if (t >= a.t && t <= b.t) {
      if (a.power == null || b.power == null) return null;
      const span = b.t - a.t;
      const fraction = span === 0 ? 0 : (t - a.t) / span;
      return a.power + (b.power - a.power) * fraction;
    }
  }
  return null;
}

/**
 * Axis tick text for an epoch.
 *
 * Steps of a day or more need the date; anything finer is a clock time, and
 * midnight gets the date too so a 24h window shows where the day turns over.
 */
function formatAxisTime(value, stepMs) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  if (stepMs && stepMs >= 24 * 3600_000) return format(date, "dd MMM");
  return format(date, "dd MMM h:mm a");
}

/**
 * Generation over time.
 *
 * Short windows are a power curve (continuous quantity → area); wider windows
 * use daily energy totals (discrete amount per day → bars).
 */
/**
 * Insert a null point inside every long stretch with no readings.
 *
 * Points only exist where the device reported, so a logger that went quiet at
 * 12:30 and came back at 17:30 left two points five hours apart, and the area
 * joined them with a straight slope - a ramp that never happened. A null in
 * between makes the chart (connectNulls={false}) leave that stretch blank.
 *
 * "Long" is relative to the series' own cadence: five times its typical
 * spacing, and never under 15 minutes, so hourly buckets are not broken up.
 */
function breakGaps(points) {
  if (points.length < 3) return points;
  const steps = [];
  for (let i = 1; i < points.length; i++) steps.push(points[i].t - points[i - 1].t);
  const typical = [...steps].sort((a, b) => a - b)[Math.floor(steps.length / 2)];
  const limit = Math.max(typical * 5, 15 * 60_000);

  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (points[i].t - points[i - 1].t > limit) {
      out.push({ t: points[i - 1].t + 1, time: null, label: "", power: null, energy: 0 });
    }
    out.push(points[i]);
  }
  return out;
}

/**
 * True when `t` falls inside a manual-off window: from an acknowledged
 * Shutdown command until the next acknowledged Start.
 */
function inManualOff(windows, t) {
  return windows.some((w) => t >= w.from && t <= w.to);
}

export default function GenerationChart({
  points = [],
  bucket = "hour",
  range = "24h",
  height = 320,
  manualOff = [],
  // Draw the evenly spaced (index-axis) series as one bar per reading instead
  // of an area - the device page's 1 Week tab. Same points, same MF shading.
  histogram = false,
}) {
  // Zero power while the inverter was switched off by command reads "MF"
  // (manual off), not "0 W".
  const powerText = (power, t) =>
    power === 0 && inManualOff(manualOff, t) ? "MF" : formatPower(power);
  const showEnergy = bucket === "day";
  const containerRef = useRef(null);
  // Hover state for the power curve only - a bar chart of daily totals has no
  // "between two points" to interpolate.
  const [hover, setHover] = useState(null);

  const data = useMemo(
    () =>
      points.map((point) => ({
        label: formatBucketLabel(point.time, bucket),
        time: point.time,
        // Epoch for the numeric time axis. A categorical axis can only place a
        // tick on a point that EXISTS, so a window with gaps — or one only
        // partly filled — could never show its full span.
        t: new Date(point.time).getTime(),
        power: point.power_w == null ? null : Number(point.power_w),
        energy: Number(point.energy_kwh ?? 0),
      })),
    [points, bucket]
  );

  // Minute resolution over a day is ~1400 points; the curve and the tooltip
  // both need to behave differently from a 24-point hourly series.
  const dense = bucket === "minute" || data.length > 300;

  /**
   * The axis covers the WHOLE selected window, with a tick on every boundary.
   *
   * This is a numeric time scale, not a categorical one. On a category axis a
   * tick can only sit on a point that exists, so "Last 24h" showed 12:00-16:00
   * — the five hours that happened to have data — and there was no way to ask
   * for the missing nineteen. Worse, categories are spaced by INDEX, so a
   * half-hour outage occupied the same width as a half-minute one and the
   * curve quietly lied about when things happened.
   *
   * Spanning the full window means an empty stretch reads as empty, which is
   * the honest picture while history is still filling up.
   */
  const timeAxis = useMemo(() => {
    if (bucket === "day" || !data.length) return null;

    const match = /^(\d+)([hd])$/.exec(range || "");
    const hours = match
      ? Number(match[1]) * (match[2] === "d" ? 24 : 1)
      : 24;

    const HOUR = 3600_000;
    // Anchored to the latest point actually reported, not the literal clock:
    // an hourly bucket for the current, still-in-progress hour often has not
    // landed yet, and a domain ending at Date.now() left a dead gap between
    // the end of the curve and the right edge of the chart while it waited.
    const end = Math.min(Date.now(), data[data.length - 1].t);
    let start = end - hours * HOUR;
    const daytimeView = hours === 24;
    if (daytimeView) {
      const morningStart = new Date(end);
      morningStart.setHours(5, 30, 0, 0);
      start = morningStart.getTime();
    }

    // Step chosen so a window never collapses to one label or sprawls past a
    // readable count.
    const stepMs =
      hours <= 1 ? 10 * 60_000
      : hours <= 3 ? 15 * 60_000
      : hours <= 36 ? HOUR
      : hours <= 24 * 3 ? 6 * HOUR
      : 24 * HOUR;

    // Align to LOCAL clock boundaries, not to the epoch grid. Rounding the
    // epoch (Math.ceil(start / stepMs) * stepMs) only lands on :00 in zones
    // offset by whole hours — in IST (UTC+5:30) every tick came out on :30.
    const cursor = new Date(start);
    cursor.setSeconds(0, 0);
    if (daytimeView) {
      // Keep the first visible time anchored at 5:30 AM, then label each hour.
    } else if (stepMs >= 24 * HOUR) {
      cursor.setHours(0, 0, 0, 0);
      while (cursor.getTime() < start) cursor.setDate(cursor.getDate() + 1);
    } else {
      const stepMinutes = stepMs / 60_000;
      // setMinutes(60) rolls into the next hour on its own.
      cursor.setMinutes(Math.ceil(cursor.getMinutes() / stepMinutes) * stepMinutes);
      while (cursor.getTime() < start) cursor.setTime(cursor.getTime() + stepMs);
    }

    const ticks = [];
    while (cursor.getTime() <= end) {
      ticks.push(cursor.getTime());
      // Stepping the DATE for day-sized steps keeps midnight at midnight if a
      // zone ever shifts; adding 24h of milliseconds would not.
      if (stepMs >= 24 * HOUR) cursor.setDate(cursor.getDate() + 1);
      else cursor.setTime(cursor.getTime() + stepMs);
    }

    return { domain: [start, end], ticks, stepMs, daytimeView };
  }, [data, range, showEnergy]);

  // A one-day generation chart is a daylight view: discard the previous
  // evening's points so the night does not occupy the x-axis or connect into
  // the morning trace. The 5:30 AM boundary itself is still shown.
  const visibleData = useMemo(() => {
    const kept = timeAxis?.daytimeView
      ? data.filter((point) => point.t >= timeAxis.domain[0])
      : data;
    return breakGaps(kept);
  }, [data, timeAxis]);
  // Every view except the 1-day daylight one uses the same axis as the other
  // device charts: readings evenly spaced and labelled with their HH:mm, so
  // night and outages are squeezed out and the curves line up with each other.
  const indexAxis = !showEnergy && !timeAxis?.daytimeView;
  const indexData = useMemo(
    () => data.map((point) => ({ ...point, label: formatBucketLabel(point.time, "minute") })),
    [data]
  );

  // MF gaps on the time axis (1 Day): each command window, clipped to the
  // visible window. Shaded even where no reading landed inside it.
  const mfTimeAreas = useMemo(() => {
    if (!timeAxis || !manualOff.length) return [];
    const [lo, hi] = timeAxis.domain;
    return manualOff
      .map((w) => ({ x1: Math.max(w.from, lo), x2: Math.min(w.to, hi) }))
      .filter((area) => area.x1 < area.x2);
  }, [manualOff, timeAxis]);

  // MF gaps on the evenly spaced axis: runs of consecutive readings that fall
  // inside a command window, addressed by their (date + minute, so unique) labels.
  const mfIndexAreas = useMemo(() => {
    if (!manualOff.length) return [];
    const areas = [];
    let run = null;
    for (const point of indexData) {
      if (inManualOff(manualOff, point.t)) {
        if (run) run.x2 = point.label;
        else run = { x1: point.label, x2: point.label };
      } else if (run) {
        areas.push(run);
        run = null;
      }
    }
    if (run) areas.push(run);
    return areas;
  }, [manualOff, indexData]);

  if (!data.length) {
    return (
      <EmptyState
        title="No data in this range yet"
        hint="Readings appear here once devices start publishing to the broker."
        className="flex h-[320px] w-full"
      />
    );
  }

  const axisStyle = { fontSize: 11, fill: CHROME.muted };

  // A local variant of the shared tooltip: same tokens, tighter radius and a
  // lighter shadow to suit the smaller chart this component renders.
  const tooltipProps = {
    contentStyle: {
      borderRadius: 12,
      border: `1px solid ${CHROME.tooltipBorder}`,
      background: CHROME.tooltipBg,
      color: CHROME.ink,
      fontSize: 12,
      boxShadow: CHROME.tooltipShadow,
    },
    labelStyle: { color: CHROME.ink, fontWeight: 600 },
    // See chartTheme.tooltipProps: recharts defaults item rows to black when
    // the entry carries no colour, regardless of contentStyle.
    itemStyle: { color: CHROME.ink },
  };

  // Converts a mouse/touch pixel into a timestamp using the SAME plot-area
  // bounds Recharts computed for the chart (CHART_MARGIN + Y_AXIS_WIDTH), then
  // reads the interpolated power at that instant off the already-drawn curve.
  const handleHover = (event) => {
    if (showEnergy || indexAxis || !timeAxis || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const point = event.touches?.[0] ?? event;
    const x = point.clientX - rect.left;
    const plotWidth = rect.width - Y_AXIS_WIDTH - CHART_MARGIN.right;
    if (plotWidth <= 0) return;
    const fraction = Math.min(1, Math.max(0, (x - Y_AXIS_WIDTH) / plotWidth));
    const t = timeAxis.domain[0] + fraction * (timeAxis.domain[1] - timeAxis.domain[0]);
    const reported = visibleData.filter((point) => point.power != null);
    if (range === "3d" && reported.length) {
      const nearest = reported.reduce((best, point) =>
        Math.abs(point.t - t) < Math.abs(best.t - t) ? point : best
      );
      const nearestFraction = (nearest.t - timeAxis.domain[0]) /
        (timeAxis.domain[1] - timeAxis.domain[0]);
      const nearestX = Y_AXIS_WIDTH + nearestFraction * plotWidth;
      setHover({ x: nearestX, width: rect.width, t: nearest.t, power: nearest.power });
      return;
    }
    setHover({ x, width: rect.width, t, power: interpolatePower(visibleData, t) });
  };

  const clearHover = () => setHover(null);

  // MF shading for the evenly spaced axis, shared by the area and bar views.
  const mfIndexMarks = mfIndexAreas.map((area) =>
    area.x1 === area.x2 ? (
      // A single reading inside the window has no width to shade.
      <ReferenceLine
        key={`mf-${area.x1}`}
        x={area.x1}
        stroke={MF_COLOR}
        strokeDasharray="4 3"
        label={MF_LABEL}
      />
    ) : (
      <ReferenceArea
        key={`mf-${area.x1}`}
        x1={area.x1}
        x2={area.x2}
        fill={MF_COLOR}
        fillOpacity={0.15}
        stroke={MF_COLOR}
        strokeOpacity={0.4}
        strokeDasharray="4 3"
        label={MF_LABEL}
      />
    )
  );

  return (
    <div
      ref={containerRef}
      className="relative"
      onMouseMove={handleHover}
      onMouseLeave={clearHover}
      onTouchMove={handleHover}
      onTouchEnd={clearHover}
    >
      <ResponsiveContainer width="100%" height={height}>
        {indexAxis && histogram ? (
          <BarChart
            data={indexData}
            margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
            barCategoryGap={1}
          >
            <CartesianGrid strokeDasharray="0" {...gridProps} />
            <XAxis dataKey="label" {...axisProps} minTickGap={32} />
            <YAxis {...axisProps} width={64} tickFormatter={(value) => formatPower(value)} />
            <Tooltip
              {...sharedTooltipProps}
              content={<ChartTooltip accent="#f97316" />}
              formatter={(value, _name, item) => [powerText(value, item?.payload?.t), "Power"]}
            />
            {mfIndexMarks}
            {/* A missing reading (null power) simply has no bar. */}
            <Bar dataKey="power" name="Power" fill="#f97316" isAnimationActive={false} />
          </BarChart>
        ) : indexAxis ? (
          <AreaChart data={indexData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="powerFillIndex" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f97316" stopOpacity={0.3} />
                <stop offset="100%" stopColor="#f97316" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="0" {...gridProps} />
            <XAxis dataKey="label" {...axisProps} minTickGap={32} />
            <YAxis {...axisProps} width={64} tickFormatter={(value) => formatPower(value)} />
            <Tooltip
              {...sharedTooltipProps}
              content={<ChartTooltip accent="#f97316" />}
              formatter={(value, _name, item) => [powerText(value, item?.payload?.t), "Power"]}
            />
            {mfIndexMarks}
            <Area
              type="monotone"
              dataKey="power"
              name="Power"
              stroke="#f97316"
              strokeWidth={2}
              fill="url(#powerFillIndex)"
              connectNulls={false}
              isAnimationActive={false}
            />
          </AreaChart>
        ) : showEnergy ? (
          <BarChart data={data} margin={CHART_MARGIN}>
            <CartesianGrid strokeDasharray="3 3" stroke={CHROME.grid} vertical={false} />
            <XAxis dataKey="label" tick={axisStyle} tickLine={false} axisLine={false} minTickGap={16} />
            <YAxis
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              width={Y_AXIS_WIDTH}
              tickFormatter={(value) => formatEnergy(value, 0)}
            />
            <Tooltip
              {...tooltipProps}
              content={<ChartTooltip accent="#f97316" />}
              formatter={(value) => [formatEnergy(value), "Energy"]}
            />
            <Bar dataKey="energy" fill="#f97316" radius={[4, 4, 0, 0]} maxBarSize={38} />
          </BarChart>
        ) : (
          <AreaChart data={visibleData} margin={CHART_MARGIN}>
            <defs>
              <linearGradient id="powerFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f97316" stopOpacity={0.35} />
                <stop offset="100%" stopColor="#f97316" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={CHROME.grid} vertical={false} />
            <XAxis
              dataKey="t"
              type="number"
              scale="time"
              domain={timeAxis?.domain ?? ["dataMin", "dataMax"]}
              ticks={timeAxis?.ticks}
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              tickFormatter={(value) => formatAxisTime(value, timeAxis?.stepMs)}
              // Small gap so every boundary shows where it fits, and only a
              // genuinely cramped card thins them — each surviving label is
              // still on a boundary either way.
              minTickGap={8}
            />
            <YAxis
              tick={axisStyle}
              tickLine={false}
              axisLine={false}
              width={Y_AXIS_WIDTH}
              tickFormatter={(value) => formatPower(value)}
            />
            {/* No <Tooltip> here: the custom crosshair below tracks the curve
                continuously between points, which Recharts' own tooltip
                (nearest-point snapping only) cannot do. */}
            {mfTimeAreas.map((area) => (
              <ReferenceArea
                key={`mf-${area.x1}`}
                x1={area.x1}
                x2={area.x2}
                fill={MF_COLOR}
                fillOpacity={0.15}
                stroke={MF_COLOR}
                strokeOpacity={0.4}
                strokeDasharray="4 3"
                label={MF_LABEL}
              />
            ))}
            <Area
              // Minute data is dense and real: `monotone` would spend effort
              // smoothing away the very transients — a cloud passing, a unit
              // tripping — that this resolution exists to show. Coarse buckets
              // are sparse enough that the curve still reads better smoothed.
              type={dense ? "linear" : "monotone"}
              dataKey="power"
              stroke="#f97316"
              strokeWidth={dense ? 1.5 : 2}
              fill="url(#powerFill)"
              // A sparse bucket (hourly, or worse - a short range with only
              // one or two readings) draws no visible line at all: two points
              // make a barely-there segment and one makes nothing but a
              // zero-length stroke. Marking every real point keeps them
              // visible regardless of how few there are. Skipped once the
              // series is dense - a dot per minute would just be noise.
              dot={dense ? false : { r: 3, fill: "#f97316", strokeWidth: 0 }}
              activeDot={false}
              // A stretch with no readings is a gap in the data, not a straight
              // line across it.
              connectNulls={false}
              // Re-animating ~1400 points on every 60s refetch is visible jank.
              isAnimationActive={!dense}
            />
          </AreaChart>
        )}
      </ResponsiveContainer>

      {!showEnergy && !indexAxis && hover && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute top-0 bottom-0"
            style={{ left: hover.x, width: 1, background: CHROME.axis }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute top-2 whitespace-nowrap rounded-[10px] px-3 py-2"
            style={{
              left: hover.x + 12 > hover.width - 120 ? undefined : hover.x + 12,
              right: hover.x + 12 > hover.width - 120 ? hover.width - hover.x + 12 : undefined,
              border: `1px solid ${CHROME.tooltipBorder}`,
              background: CHROME.tooltipBg,
              boxShadow: CHROME.tooltipShadow,
            }}
          >
            <div className="text-[10px] font-medium" style={{ color: CHROME.muted }}>
              {format(new Date(hover.t), "HH:mm")}
            </div>
            {/* Same size and weight as the shared ChartTooltip value, so the
                readout does not change scale as you move between charts. */}
            <div
              className="text-base font-bold tabular-nums"
              style={{ color: "#f97316" }}
            >
              {powerText(hover.power, hover.t)}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
