"use client";

import { memo, useMemo, useState } from "react";

import TrendChart from "@/components/charts/TrendChart";
import { Card, ErrorState, LoadingBlock, SegmentedControl } from "@/components/ui";
import { usePcsSeries } from "@/hooks/usePcs";
import { flattenReading } from "@/lib/pcsStatus";

// Loaded lazily (next/dynamic, ssr: false) by /pcs/[deviceId]: recharts and the
// series request only start once this section mounts, so the live panels -
// what an engineer opens the page for - paint without waiting for the chart
// library.

const RANGES = [
  { value: "24h", label: "1 Day" },
  { value: "3d", label: "3 Days" },
  { value: "7d", label: "1 Week" },
  { value: "30d", label: "1 Month" },
];

// The PCS logger publishes every STINTERVAL minutes (at least 1), far denser
// than the inverters' 15. Thinning per range keeps every chart near 700
// points: enough to show a ramp, few enough that polling does not pull
// megabytes. Nothing is deleted - `interval` only picks one reading per slot
// on the server.
const RANGE_QUERY = {
  "24h": { interval: 2, page_size: 1000 },
  "3d": { interval: 5, page_size: 1000 },
  "7d": { interval: 15, page_size: 1000 },
  "30d": { interval: 60, page_size: 1000 },
};

// Series lists are module constants so TrendChart's memo does not re-run on
// every poll. One unit per chart - never two y-axes. Signed charts say which
// way is which in the title: the protocol signs power and battery / DC current
// + discharge, - charge.
const CHARTS = [
  {
    title: "Active power (kW) · + discharge, − charge",
    unit: "kW",
    digits: 1,
    series: [
      { key: "POW", label: "Total" },
      { key: "POWR", label: "R" },
      { key: "POWY", label: "Y" },
      { key: "POWB", label: "B" },
    ],
  },
  {
    title: "DC power (kW) · + discharge, − charge",
    unit: "kW",
    digits: 1,
    series: [{ key: "DCKW", label: "DC power" }],
  },
  {
    title: "Line voltage (V)",
    unit: "V",
    digits: 1,
    series: [
      { key: "VRY", label: "RY" },
      { key: "VYB", label: "YB" },
      { key: "VBR", label: "BR" },
    ],
  },
  {
    title: "Phase current (A)",
    unit: "A",
    digits: 1,
    series: [
      { key: "IR", label: "R" },
      { key: "IY", label: "Y" },
      { key: "IB", label: "B" },
    ],
  },
  {
    title: "Battery & DC bus voltage (V)",
    unit: "V",
    digits: 1,
    series: [
      { key: "VBAT", label: "Battery" },
      { key: "VBUS", label: "Bus" },
      { key: "VBUSP", label: "Bus +" },
      { key: "VBUSN", label: "Bus −" },
    ],
  },
  {
    title: "Battery & DC current (A) · + discharge, − charge",
    unit: "A",
    digits: 1,
    series: [
      { key: "IBAT", label: "Battery" },
      { key: "IDC", label: "Total DC" },
    ],
  },
  {
    title: "Temperatures (°C)",
    unit: "°C",
    digits: 1,
    series: [
      { key: "TIGBT", label: "IGBT" },
      { key: "TAMB", label: "Ambient" },
      { key: "TIND", label: "Inductor" },
    ],
  },
  {
    title: "Grid frequency (Hz)",
    unit: "Hz",
    digits: 2,
    series: [{ key: "FRQ", label: "Frequency" }],
  },
  {
    title: "Insulation resistance (kΩ)",
    unit: "kΩ",
    digits: 0,
    series: [
      { key: "INSRX", label: "Rx" },
      { key: "INSRY", label: "Ry" },
    ],
  },
];

/**
 * Trend charts of one PCS unit. The series request is always scoped to the
 * unit - on a multi-PCS logger an unscoped series would download every unit's
 * rows only to throw all but one away - and refreshes only for the 24 h range
 * (see usePcsSeries).
 */
function PcsCharts({ deviceId, pcsId, unitLabel }) {
  const [range, setRange] = useState("24h");
  const rangeQuery = RANGE_QUERY[range];

  const seriesSource = usePcsSeries(
    deviceId,
    { range, ...rangeQuery, pcs_id: pcsId },
    { enabled: pcsId != null }
  );

  // Keyed on the response and the unit's id - not the unit object, which is a
  // fresh object on every 15 s units poll - so a poll without a new series
  // rebuilds nothing and TrendChart's own memo holds.
  const series = useMemo(() => {
    const rows = seriesSource.data?.series ?? [];
    return rows
      // Belt and braces: drop other units' rows even if the backend ignored
      // pcs_id, or two units would zigzag on one line.
      .filter((row) => pcsId == null || row.pcs_id == null || row.pcs_id === pcsId)
      .map(flattenReading);
  }, [seriesSource.data, pcsId]);

  return (
    <Card
      title="Trends"
      subtitle={`${unitLabel} · one reading per ${rangeQuery.interval} min · ${series.length} point(s) · logger clock`}
      actions={<SegmentedControl options={RANGES} value={range} onChange={setRange} size="sm" />}
    >
      {seriesSource.isLoading ? (
        <LoadingBlock label="Loading history…" />
      ) : seriesSource.isError ? (
        <ErrorState error={seriesSource.error} onRetry={seriesSource.refetch} />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {CHARTS.map((chart) => (
            <div key={chart.title}>
              <p className="hud-label mb-2">{chart.title}</p>
              <TrendChart
                readings={series}
                series={chart.series}
                unit={chart.unit}
                digits={chart.digits}
                emptyHint="No PCS readings with these values in this range."
              />
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// memo: the detail page re-renders on every units poll and clock tick, and
// none of that changes these props - so the nine charts are left alone.
export default memo(PcsCharts);
