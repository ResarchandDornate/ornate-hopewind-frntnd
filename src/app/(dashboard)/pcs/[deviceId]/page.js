"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, BatteryCharging, ExternalLink, Gauge, Thermometer, Waves, Zap } from "lucide-react";

import KpiCard from "@/components/KpiCard";
import PcsCommandsPanel from "@/components/pcs/PcsCommandsPanel";
import { PcsStateChip } from "@/components/pcs/PcsChips";
import PcsFaultsPanel from "@/components/pcs/PcsFaultsPanel";
import { PcsDeviceDetails, PcsLivePanels, PcsStatusCard } from "@/components/pcs/PcsPanels";
import { useShell } from "@/components/ShellContext";
import StatusBadge from "@/components/StatusBadge";
import Topbar from "@/components/Topbar";
import { Card, EmptyState, ErrorState, LoadingBlock, PageBody } from "@/components/ui";
import { usePcsUnits } from "@/hooks/usePcs";
import { fetchDevice } from "@/lib/devicesApi";
import { formatLastSeen } from "@/lib/deviceStatus";
import { formatDateTime, formatNumber } from "@/lib/format";
import {
  decodeDerateFlag,
  fmtValue,
  formatPowerFlow,
  isDerating,
  loggerStatusOf,
  pcsConnectionStatus,
  pcsErrorOf,
  pcsUnitLabel,
  powerDirection,
  toNumber,
} from "@/lib/pcsStatus";
import { queryKeys } from "@/lib/queryKeys";

// recharts is the heaviest thing on this page and the charts sit below the
// fold: split into their own chunk, fetched after the live panels render.
const PcsCharts = dynamic(() => import("@/components/pcs/PcsCharts"), {
  ssr: false,
  loading: () => (
    <Card title="Trends">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {[0, 1].map((index) => (
          <div key={index} className="h-[260px] animate-pulse rounded-lg bg-slate-100" />
        ))}
      </div>
    </Card>
  ),
});

/** A clock that ticks every `ms`, so the status and "received … ago" age between polls too. */
function useNow(ms) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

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

  const [chosenPcsId, setChosenPcsId] = useState(() => toNumber(searchParams.get("pcs")));
  const now = useNow(15000);

  // Two calls with different costs. The units call (unscoped, one-row page)
  // is the source of the unit list, so the selector never loses a unit, and it
  // stays live. The series call lives in PcsCharts, scoped to the chosen unit.
  const base = usePcsUnits(deviceId);
  const units = useMemo(() => base.data?.units ?? [], [base.data]);
  const active = units.find((unit) => unit.pcs_id === chosenPcsId) ?? units[0] ?? null;
  const multi = units.length > 1;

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
  // Logger-wide: the backend keeps the status message on PCS 1 only, so PCS 2
  // and up read the link, error and heartbeat from there.
  const loggerStatus = loggerStatusOf(units, active);
  const status = loggerStatus.status;
  const pcsError = pcsErrorOf(status);
  const conn = pcsConnectionStatus(active, { link: status?.pcs_link ?? null, device, now });
  const arrivedAt = active.last_received_at !== undefined ? active.last_received_at : active.last_reading_at;

  const power = powerDirection(v.POW);
  const battery = powerDirection(v.IBAT);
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
            <PcsStateChip ist={v.IST} state={v.STATE ?? status?.pcs_state} />
            {/* Aged from SERVER arrival, not the logger's clock (which can
                run hours off); the logger's timestamp is in the tooltip. */}
            <span
              className="text-xs text-slate-500"
              title={`Received ${formatDateTime(arrivedAt)} · logger clock ${formatDateTime(active.last_reading_at)}`}
            >
              {arrivedAt ? `Last reading received ${formatLastSeen(arrivedAt)}` : "No reading received yet"}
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
            {pcsError ? ` PCS error: ${pcsError}.` : ""}
            {latest ? ` Values below are from the last reading received (logger clock ${formatDateTime(latest.timestamp)}).` : ""}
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
          value={hasBattery ? `${num(v.VBAT, 1)} V · ${battery.abs == null ? "—" : num(battery.abs, 1)} A` : "—"}
          hint={`${battery.word ? `${battery.word} · ` : ""}DC power ${formatPowerFlow(v.DCKW)}`}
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
        <PcsStatusCard unit={active} status={loggerStatus.status} statusAt={loggerStatus.at} />
        <PcsDeviceDetails unit={active} />
      </div>

      <PcsLivePanels reading={latest} />

      <PcsFaultsPanel deviceId={deviceId} pcsId={active.pcs_id} />

      <PcsCharts deviceId={deviceId} pcsId={active.pcs_id} unitLabel={pcsUnitLabel(active)} />

      <PcsCommandsPanel deviceId={deviceId} pcsId={active.pcs_id} />
    </>
  );
}
