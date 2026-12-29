"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BatteryCharging, ExternalLink, Gauge, Thermometer, Waves, Zap } from "lucide-react";

import TrendChart from "@/components/charts/TrendChart";
import KpiCard from "@/components/KpiCard";
import PcsCommandsPanel from "@/components/pcs/PcsCommandsPanel";
import { PcsStateChip } from "@/components/pcs/PcsChips";
import PcsFaultsPanel from "@/components/pcs/PcsFaultsPanel";
import { PcsDeviceDetails, PcsLivePanels, PcsStatusCard } from "@/components/pcs/PcsPanels";
import { useShell } from "@/components/ShellContext";
import StatusBadge from "@/components/StatusBadge";
import Topbar from "@/components/Topbar";
import { Card, EmptyState, ErrorState, LoadingBlock, PageBody, SegmentedControl } from "@/components/ui";
import { usePcsSeries, usePcsUnits } from "@/hooks/usePcs";
import { fetchDevice } from "@/lib/devicesApi";
import { formatLastSeen } from "@/lib/deviceStatus";
import { formatDateTime, formatNumber } from "@/lib/format";
import {
  decodeDerateFlag,
  flattenReading,
  fmtValue,
  isDerating,
  pcsConnectionStatus,
  pcsUnitLabel,
  powerDirection,
  toNumber,
} from "@/lib/pcsStatus";
import { queryKeys } from "@/lib/queryKeys";

const RANGES = [
  { value: "24h", label: "1 Day" },
  { value: "3d", label: "3 Days" },
  { value: "7d", label: "1 Week" },
  { value: "30d", label: "1 Month" },
];

// The PCS logger publishes every STINTERVAL minutes (at least 1), far denser
// than the inverters' 15. Thinning per range keeps every chart near 700
// points: enough to show a ramp, few enough that 15-second polling does not
// pull megabytes. Nothing is deleted - `interval` only picks one reading per
// slot on the server.
const RANGE_QUERY = {
  "24h": { interval: 2, page_size: 1000 },
  "3d": { interval: 5, page_size: 1000 },
  "7d": { interval: 15, page_size: 1000 },
  "30d": { interval: 60, page_size: 1000 },
};

// Series lists are module constants so TrendChart's memo does not re-run on
// every poll. One unit per chart - never two y-axes.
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
    title: "Battery & DC current (A)",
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

const num = (value, digits) => formatNumber(toNumber(value), digits);

/**
 * One datalogger's PCS unit(s), read-only.
 *
 * Wrapped in Suspense because it reads `?pcs=` (the unit preselected from the
 * fleet table) through useSearchParams, which Next requires to sit under a
 * Suspense boundary.
 */
export default function PcsDetailPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading PCS…" className="h-96" />}>
      <PcsDetail />
    </Suspense>
  );
}

function PcsDetail() {
  const params = useParams();
  const deviceId = params.deviceId ? String(params.deviceId) : null;
  const searchParams = useSearchParams();
  const { connected, lastMessageAt, openNav } = useShell();

  const [range, setRange] = useState("24h");
  const [chosenPcsId, setChosenPcsId] = useState(() => toNumber(searchParams.get("pcs")));
  const rangeQuery = RANGE_QUERY[range];

  // Two calls with different costs. The units call (unscoped, one-row page)
  // is the source of the unit list, so the selector never loses a unit, and it
  // stays live. The series call is always scoped to the chosen unit - on a
  // multi-PCS logger an unscoped series would download every unit's rows only
  // to throw all but one away - and refreshes only for the 24 h range.
  const base = usePcsUnits(deviceId);
  const units = useMemo(() => base.data?.units ?? [], [base.data]);
  const active = units.find((unit) => unit.pcs_id === chosenPcsId) ?? units[0] ?? null;
  const multi = units.length > 1;

  const seriesSource = usePcsSeries(
    deviceId,
    { range, ...rangeQuery, pcs_id: active?.pcs_id },
    { enabled: active?.pcs_id != null }
  );

  const series = useMemo(() => {
    const rows = seriesSource.data?.series ?? [];
    return rows
      // Belt and braces: drop other units' rows even if the backend ignored
      // pcs_id, or two units would zigzag on one line.
      .filter((row) => active == null || row.pcs_id == null || row.pcs_id === active.pcs_id)
      .map(flattenReading);
  }, [seriesSource.data, active]);

  const deviceQuery = useQuery({
    queryKey: queryKeys.devices.detail(deviceId),
    queryFn: () => fetchDevice(deviceId),
    enabled: Boolean(deviceId),
    refetchInterval: 60000,
  });
  const device = deviceQuery.data ?? null;
  const deviceName = device?.name || device?.serial_number || `Device ${deviceId}`;

  const frame = (children) => (
    <>
      <Topbar
        section="PCS"
        title={deviceName}
        connected={connected}
        lastMessageAt={lastMessageAt}
        onMenuClick={openNav}
      />
      <PageBody>
        <Link
          href="/pcs"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft size={16} />
          Back to PCS
        </Link>
        {children}
      </PageBody>
    </>
  );

  if (base.isLoading) return frame(<LoadingBlock label="Loading PCS…" />);
  if (base.isError) {
    return frame(
      <Card>
        <ErrorState error={base.error} onRetry={base.refetch} />
      </Card>
    );
  }
  if (!active) {
    return frame(
      <Card>
        <EmptyState
          icon={BatteryCharging}
          title="No PCS data from this logger yet"
          hint="This page fills in once the logger publishes on its pcs/1/… topics (schema ornate-pcs-1)."
        />
      </Card>
    );
  }

  const latest = active.latest ?? null;
  const v = latest?.values ?? {};
  const conn = pcsConnectionStatus({ ...active, pcs_link: active.status?.pcs_link ?? null });

  const power = powerDirection(v.POW);
  const derating = isDerating(v.DERATEFLAG);
  const igbtHint =
    toNumber(v.DERATEFLAG) == null
      ? "Derating not reported"
      : derating
        ? `Derating for ${decodeDerateFlag(v.DERATEFLAG).toLowerCase()} · factor ${fmtValue(v.DERATE, "", 3)}`
        : "No derating";
  const hasBattery = toNumber(v.VBAT) != null || toNumber(v.IBAT) != null;
  const hasEnergy = toNumber(v.KWHACCHGD) != null || toNumber(v.KWHACDISD) != null;

  return frame(
    <>
      <section className="glass rounded-xl px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="hud-label">Battery PCS · read-only</p>
            <h2 className="mt-1 truncate text-lg font-semibold text-slate-900">
              {deviceName} <span className="text-slate-400">·</span> {pcsUnitLabel(active)}
            </h2>
            <p className="readout mt-0.5 text-xs text-slate-500">
              Logger {device?.serial_number || "—"} · ASN {active.asn || "—"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {multi && (
              <select
                aria-label="PCS unit"
                value={active.pcs_id}
                onChange={(event) => setChosenPcsId(Number(event.target.value))}
                className="rounded-lg border border-(--border-solid) bg-(--surface-solid) px-2 py-1 text-xs text-slate-700"
              >
                {units.map((unit) => (
                  <option key={unit.pcs_id} value={unit.pcs_id}>
                    {pcsUnitLabel(unit)}
                    {unit.asn ? ` · ${unit.asn}` : ""}
                  </option>
                ))}
              </select>
            )}
            <StatusBadge status={conn.status} title={conn.reason} />
            <PcsStateChip ist={v.IST} state={v.STATE ?? active.status?.pcs_state} />
            <span className="text-xs text-slate-500" title={formatDateTime(active.last_reading_at)}>
              Last reading {formatLastSeen(active.last_reading_at)}
            </span>
            <Link
              href={`/devices/${deviceId}`}
              className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-orange-600"
            >
              Logger <ExternalLink size={12} />
            </Link>
          </div>
        </div>
        {conn.status !== "live" && (
          // Say WHY in words: "No Data" with the logger online sends the
          // engineer to the PCS cable, "Offline" to the logger's power.
          <p className={`mt-3 text-xs font-semibold ${conn.status === "stale" ? "text-amber-700" : "text-red-700"}`}>
            {conn.reason}
            {conn.status === "stale" ? " — check the Ethernet / RS485 link from the logger to the PCS." : "."}
            {latest ? " Values below are from the last reading received." : ""}
          </p>
        )}
      </section>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <KpiCard
          label="Active power"
          icon={Zap}
          accent="orange"
          value={power.abs == null ? "—" : formatNumber(power.abs, 2)}
          unit={power.abs == null ? undefined : "kW"}
          hint={power.word ? `${power.word} · + discharge, − charge` : "No reading"}
        />
        <KpiCard
          label="Reactive power"
          icon={Waves}
          accent="blue"
          value={num(v.RPOW, 2)}
          unit={toNumber(v.RPOW) == null ? undefined : "kvar"}
          hint={`Apparent ${fmtValue(v.APOW, "kVA")} · PF ${fmtValue(v.PF, "", 3)}`}
        />
        <KpiCard
          label="Battery"
          icon={BatteryCharging}
          accent="indigo"
          value={hasBattery ? `${num(v.VBAT, 1)} V · ${num(v.IBAT, 1)} A` : "—"}
          hint={`DC power ${fmtValue(v.DCKW, "kW")}`}
        />
        <KpiCard
          label="IGBT temperature"
          icon={Thermometer}
          accent={derating ? "red" : "slate"}
          value={num(v.TIGBT, 1)}
          unit={toNumber(v.TIGBT) == null ? undefined : "°C"}
          hint={igbtHint}
        />
        <KpiCard
          label="Today's AC energy"
          icon={Gauge}
          accent="green"
          value={hasEnergy ? `${num(v.KWHACCHGD, 1)} / ${num(v.KWHACDISD, 1)}` : "—"}
          unit={hasEnergy ? "kWh" : undefined}
          hint="Charge / discharge, the PCS's own counters"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        <PcsStatusCard unit={active} />
        <PcsDeviceDetails unit={active} />
      </div>

      <PcsLivePanels reading={latest} />

      <PcsFaultsPanel deviceId={deviceId} pcsId={active.pcs_id} />

      <Card
        title="Trends"
        subtitle={`${pcsUnitLabel(active)} · one reading per ${rangeQuery.interval} min · ${series.length} point(s)`}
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

      <PcsCommandsPanel deviceId={deviceId} pcsId={active.pcs_id} />
    </>
  );
}
